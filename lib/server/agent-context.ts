import type { Db } from "mongodb"
import { isToolUIPart } from "ai"
import type { ToolDeps } from "@/lib/agent/tools"
import type { VaaniUIMessage } from "@/lib/agent/types"
import { actionOutcomes, recordAction, scheduleEmail } from "@/lib/db/actions"
import { addMemory, deleteMemory, listMemories, memoryNote, memoryOwner } from "@/lib/db/memories"
import { cachedContacts, listAliases } from "@/lib/db/people"
import { buildDirectory, findPeople, type Person } from "@/lib/people/directory"
import { createRoutine, deleteRoutine, listRoutines } from "@/lib/db/routines"
import { hitLimit } from "@/lib/db/rate-limit"
import type { SessionDoc } from "@/lib/db/schema"
import { saveWorkspace } from "@/lib/db/sessions"
import { cached, cacheKey } from "@/lib/db/tool-cache"
import { webSearch } from "@/lib/search"
import { LANGS, type LangCode } from "@/lib/voice/languages"
import { getWeather } from "@/lib/weather"
import { DemoWorkspace } from "@/lib/workspace/demo"
import type { Contact } from "@/lib/workspace/types"
import { defaultCountryCode } from "@/lib/voice/phone"
import { checkReach, listContacts as listPhoneContacts, matchPhones, publicCall, startCall } from "./outbound"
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
  // The Google account changes and proposals are tied to, so a switched account can't act on them.
  const account = session.google?.sub
  const workspace = buildWorkspace(session, timeZone)
  let version = session.workspaceVersion ?? 0

  // Everyone the user can email. Built at most once per request, and only when needed
  // (a find_contact call or a spoken message); Google contacts come from a 6-hour cache.
  let rawContacts: Promise<Contact[]> | null = null
  const contacts = () => (rawContacts ??= session.google ? cachedContacts(db, memoryOwner(session).owner, () => workspace.listContacts()) : workspace.listContacts())
  let directory: Promise<Person[]> | null = null
  const people = () =>
    (directory ??= (async () => {
      const who = memoryOwner(session)
      const [all, memories, aliases] = await Promise.all([contacts(), listMemories(db, who.owner), listAliases(db, who.owner)])
      return buildDirectory({ contacts: all, memories: memories.map((m) => m.text), aliases, ownerEmail: workspace.owner().email })
    })())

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
      return recordAction(db, { sessionId, mode, ...(account && { account }), ...a })
    },
    scheduleEmail: (email) => scheduleEmail(db, { sessionId, mode, ...(account && { account }), email }),
    people: {
      find: async (name) => findPeople(await people(), name),
      // Numbers come from the contacts saved for calls and from Google contacts; the demo has none.
      phones: async (name) => matchPhones(name, await listPhoneContacts(db, session), session.google ? await contacts() : [], defaultCountryCode(timeZone)),
    },
    // Only a connected account can have calls made for it; the tool explains otherwise.
    ...(session.google && {
      outbound: {
        start: async (input) => {
          const call = publicCall(await startCall(db, session, input, { workspace, timeZone }))
          return { id: call.id, status: call.status, via: call.via as "phone" | "link", emailed: call.emailed, whatsappUrl: call.whatsappUrl, note: call.note, script: call.script }
        },
        check: (input) => checkReach(db, session, input, { workspace, timeZone }),
      },
    }),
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
    account,
    workspace,
    deps,
    /** The user's people directory (contacts, people emailed, memories, learned spellings). */
    people,
    /** The sandbox version this context last saw or wrote (for optimistic saves). */
    version: () => version,
  }
}

export type AgentContext = ReturnType<typeof agentContext>

/** Per-request facts for the model: memories and the preferred language. */
export async function contextNotes(db: Db, session: SessionDoc, language?: LangCode): Promise<string[]> {
  const memories = await listMemories(db, memoryOwner(session).owner)
  const lang = language && language !== "auto" ? LANGS[language] : null
  return [
    memoryNote(memories),
    lang
      ? `Preferred language: ${lang.label}. Reply in ${lang.label}${lang.code === "hi" ? " (Roman-script Hinglish if they write in Roman script)" : lang.code === "en" ? "" : ` using its own script`} unless the user writes in another language.`
      : "",
  ].filter(Boolean)
}

type Outcome = { actionId?: string; scheduled?: { actionId: string }; userReversed?: string; deliveryFailed?: string }

/**
 * Makes the history tell the truth about what happened after a tool ran: a
 * change the user later reversed gets a `userReversed` note, and an email that
 * failed to send (sending happens after the turn) gets `deliveryFailed`. The
 * model reads it where it belongs, in the history, instead of as an extra
 * instruction next to the new message (which made it answer the old
 * cancellation instead of the new request).
 */
export async function annotateReversals(db: Db, sessionId: string, messages: VaaniUIMessage[]): Promise<VaaniUIMessage[]> {
  const ids = new Set<string>()
  for (const m of messages)
    for (const p of m.parts) {
      if (!isToolUIPart(p) || p.state !== "output-available") continue
      const o = p.output as Outcome
      const id = o?.actionId ?? o?.scheduled?.actionId
      if (id && !o.userReversed && !o.deliveryFailed) ids.add(id)
    }
  if (ids.size === 0) return messages
  const outcomes = await actionOutcomes(db, sessionId, [...ids])
  const notes = new Map<string, Partial<Outcome>>()
  for (const [id, { status, error }] of Object.entries(outcomes)) {
    if (status === "cancelled") notes.set(id, { userReversed: "The user cancelled this email before it was sent." })
    else if (status === "undone") notes.set(id, { userReversed: "The user undid this change; it is reversed." })
    // Sending happens after the turn, so without this the model believes a failed email went out.
    else if (status === "failed") notes.set(id, { deliveryFailed: `This email was NOT sent: ${error ?? "sending failed"}.` })
  }
  if (notes.size === 0) return messages
  return messages.map((m) => ({
    ...m,
    parts: m.parts.map((p) => {
      if (!isToolUIPart(p) || p.state !== "output-available") return p
      const o = p.output as Outcome
      const id = o?.actionId ?? o?.scheduled?.actionId
      return id && notes.has(id) ? ({ ...p, output: { ...(p.output as object), ...notes.get(id) } } as typeof p) : p
    }),
  }))
}
