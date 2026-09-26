import type { Db } from "mongodb"
import type { ToolDeps } from "@/lib/agent/tools"
import { recentReversals, recordAction, scheduleEmail } from "@/lib/db/actions"
import { addMemory, deleteMemory, listMemories, memoryNote, memoryOwner } from "@/lib/db/memories"
import { createRoutine, deleteRoutine, listRoutines } from "@/lib/db/routines"
import { hitLimit } from "@/lib/db/rate-limit"
import type { SessionDoc } from "@/lib/db/schema"
import { saveWorkspace } from "@/lib/db/sessions"
import { cached, cacheKey } from "@/lib/db/tool-cache"
import { webSearch } from "@/lib/search"
import { LANGS, type LangCode } from "@/lib/voice/languages"
import { getWeather } from "@/lib/weather"
import { DemoWorkspace } from "@/lib/workspace/demo"
import { modeOf } from "./session-payload"
import { buildWorkspace } from "./workspace"

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
// Tavily's free plan is 1,000 searches a month; past this, search falls back to Wikipedia.
const DAILY_TAVILY_LIMIT = Number(process.env.DAILY_TAVILY_LIMIT) || 30

/**
 * Everything the agent's tools need for one session, wherever the agent runs:
 * the chat route, a routine, inbox triage, or an MCP client.
 */
export function agentContext(db: Db, session: SessionDoc, timeZone = session.timeZone) {
  const sessionId = session._id
  const mode = modeOf(session)
  const workspace = buildWorkspace(session, timeZone)
  let version = session.workspaceVersion ?? 0

  const deps: ToolDeps = {
    timeZone,
    // Shared caches: the same question from many visitors costs one upstream call per window.
    search: (query, opts) =>
      cached(db, cacheKey("search", { query, ...opts }), 60 * MINUTE, () =>
        webSearch(query, opts, {
          tavilyKey: process.env.TAVILY_API_KEY,
          allowTavily: async () => (await hitLimit(db, "tavily", "all", DAILY_TAVILY_LIMIT, DAY)).ok,
        }),
      ),
    weather: (city, days) => cached(db, cacheKey("weather", { city, days }), 30 * MINUTE, () => getWeather(city, days)),
    // Every change is logged so it can be undone; emails wait out a short undo window.
    recordAction: async (a) => {
      // Persist the sandbox the moment it changes, so Undo works even while Vaani is still talking.
      if (workspace instanceof DemoWorkspace) {
        const v = await saveWorkspace(db, sessionId, workspace.snapshot(), new Date(), version)
        if (v === null) console.warn("[vaani] sandbox changed mid-turn (undo?); not overwriting")
        else version = v
      }
      return recordAction(db, { sessionId, mode, ...a })
    },
    scheduleEmail: (email) => scheduleEmail(db, { sessionId, mode, email }),
    memory: {
      add: async (text) => {
        const m = await addMemory(db, memoryOwner(session), text)
        return { id: m._id, text: m.text }
      },
      remove: (id) => deleteMemory(db, memoryOwner(session).owner, id),
    },
    routines: {
      create: async (r) => {
        const doc = await createRoutine(db, { sessionId, timeZone, expiresAt: session.expiresAt, ...r })
        return { id: doc._id, nextRunAt: doc.nextRunAt }
      },
      list: async () => (await listRoutines(db, sessionId)).map((r) => ({ id: r._id, title: r.title, instruction: r.instruction, schedule: r.schedule, enabled: r.enabled })),
      remove: (id) => deleteRoutine(db, sessionId, id),
    },
  }

  return {
    sessionId,
    mode,
    workspace,
    deps,
    /** The sandbox version this context last saw or wrote (for optimistic saves). */
    version: () => version,
  }
}

export type AgentContext = ReturnType<typeof agentContext>

/** Per-request facts for the model: memories, preferred language, and recent undos. */
export async function contextNotes(db: Db, session: SessionDoc, language?: LangCode): Promise<string[]> {
  const [reversals, memories] = await Promise.all([
    recentReversals(db, session._id, new Date(Date.now() - 30 * MINUTE)),
    listMemories(db, memoryOwner(session).owner),
  ])
  const lang = language && language !== "auto" ? LANGS[language] : null
  return [
    memoryNote(memories),
    lang
      ? `Preferred language: ${lang.label}. Reply in ${lang.label}${lang.code === "hi" ? " (Roman-script Hinglish if they write in Roman script)" : lang.code === "en" ? "" : ` using its own script`} unless the user writes in another language.`
      : "",
  ]
    .filter(Boolean)
    .concat(
      reversals.map((a) =>
        // Phrased as finished history: weaker models read "undid create event" as a request to delete it.
        a.tool === "send_email"
          ? `Already handled: the user cancelled the email "${a.email?.subject}", so it was not sent. No action needed.`
          : `Already handled: the user pressed Undo on the earlier ${a.tool.replace("_", " ")} for "${(a.after ?? a.before)?.title}", and it is already reversed. No action needed; don't change it again unless asked.`,
      ),
    )
}
