import { createUIMessageStreamResponse, validateUIMessages } from "ai"
import { z } from "zod"
import { HistoryError, mergeIncoming } from "@/lib/agent/history"
import { getModel, MODEL_LABELS, PRIMARY_MODEL } from "@/lib/agent/model"
import { runVaani } from "@/lib/agent/run"
import { createTools, type ToolDeps } from "@/lib/agent/tools"
import type { VaaniUIMessage } from "@/lib/agent/types"
import { ChatOwnershipError, getChat, saveChat } from "@/lib/db/chats"
import { getDb } from "@/lib/db/mongo"
import { hitLimit } from "@/lib/db/rate-limit"
import { recordRun } from "@/lib/db/runs"
import { saveWorkspace, touchSession } from "@/lib/db/sessions"
import { clientIp, isCrossSite, jsonError, readSessionId, safeTimeZone } from "@/lib/server/http"
import { googleConfigured } from "@/lib/google/oauth"
import { buildWorkspace } from "@/lib/server/workspace"
import { DemoWorkspace } from "@/lib/workspace/demo"
import { recentReversals, recordAction, scheduleEmail } from "@/lib/db/actions"
import { drainScheduledEmails } from "@/lib/server/actions"
import { addMemory, deleteMemory, listMemories, memoryNote, memoryOwner } from "@/lib/db/memories"
import { after } from "next/server"
import { modeOf } from "@/lib/server/session-payload"
import { webSearch } from "@/lib/search"
import { getWeather } from "@/lib/weather"
import { cached, cacheKey } from "@/lib/db/tool-cache"

export const maxDuration = 60

const MAX_BODY_BYTES = 64_000
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
// Groq's free tier allows ~1,000 model calls a day for the whole app; a turn is 1-3 calls.
const DAILY_TURN_LIMIT = Number(process.env.DAILY_TURN_LIMIT) || 300
// Tavily's free plan is 1,000 searches a month; past this, search falls back to Wikipedia.
const DAILY_TAVILY_LIMIT = Number(process.env.DAILY_TAVILY_LIMIT) || 30

const bodySchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  message: z.unknown(),
  timezone: z.string().max(64).optional(),
})

export async function POST(req: Request) {
  if (isCrossSite(req)) return jsonError(403, "Cross-site request blocked.")
  if (MODEL_LABELS.length === 0) return jsonError(503, "Vaani isn't configured yet: add GROQ_API_KEY (or another model key).")
  if (process.env.NODE_ENV === "production" && !process.env.TOOL_APPROVAL_SECRET) {
    return jsonError(503, "Vaani isn't configured yet: TOOL_APPROVAL_SECRET is missing.")
  }

  const raw = await req.text()
  if (raw.length > MAX_BODY_BYTES) return jsonError(413, "Message too large.")
  let body: z.infer<typeof bodySchema>
  try {
    body = bodySchema.parse(JSON.parse(raw))
  } catch {
    return jsonError(400, "Invalid request body.")
  }

  const sessionId = await readSessionId()
  if (!sessionId) return jsonError(401, "No session. Reload the page.")

  let db
  try {
    db = await getDb()
  } catch (err) {
    console.error("[vaani] database unavailable:", err instanceof Error ? err.message : err)
    return jsonError(503, "Vaani's database is unavailable. Please try again shortly.")
  }

  const timeZone = safeTimeZone(body.timezone)
  const session = await touchSession(db, sessionId, timeZone)
  if (!session) return jsonError(401, "Your demo session expired. Reload the page to start a new one.")

  // Cost guardrails, enforced atomically in MongoDB so they hold across instances.
  const limits = await Promise.all([
    hitLimit(db, "chat-ip", clientIp(req), 20, MINUTE),
    hitLimit(db, "chat-session", sessionId, 150, DAY),
    hitLimit(db, "chat-global", "all", DAILY_TURN_LIMIT, DAY),
  ])
  const [perIp, perSession, global] = limits
  if (!perIp.ok) return jsonError(429, "You're sending messages too fast. Take a breath and try again.", { "Retry-After": String(perIp.retryAfterS) })
  if (!perSession.ok) return jsonError(429, "You've reached today's demo limit. Come back tomorrow!")
  if (!global.ok) return jsonError(429, "Vaani has used up today's free AI budget. Please come back tomorrow.")

  const mode = modeOf(session)
  const google = session.google
  if (google && !googleConfigured()) return jsonError(503, "Google isn't configured on this server. Disconnect Google to use the demo.")
  const workspace = buildWorkspace(session, timeZone)
  let version = session.workspaceVersion ?? 0
  // Shared caches: the same question from many visitors costs one upstream call per window.
  const toolDeps = {
    search: (query: string, opts: Parameters<typeof webSearch>[1]) =>
      cached(db, cacheKey("search", { query, ...opts }), 60 * MINUTE, () =>
        webSearch(query, opts, {
          tavilyKey: process.env.TAVILY_API_KEY,
          allowTavily: async () => (await hitLimit(db, "tavily", "all", DAILY_TAVILY_LIMIT, DAY)).ok,
        }),
      ),
    weather: (city: string, days: number) => cached(db, cacheKey("weather", { city, days }), 30 * MINUTE, () => getWeather(city, days)),
    // Every change is logged so it can be undone; emails wait out a short undo window.
    recordAction: async (a: Parameters<NonNullable<ToolDeps["recordAction"]>>[0]) => {
      // Persist the sandbox the moment it changes, so Undo works even while Vaani is still talking.
      if (workspace instanceof DemoWorkspace) {
        const v = await saveWorkspace(db, sessionId, workspace.snapshot(), new Date(), version)
        if (v === null) console.warn("[vaani] sandbox changed mid-turn (undo?); not overwriting")
        else version = v
      }
      return recordAction(db, { sessionId, mode, ...a })
    },
    scheduleEmail: (email: { to: string; subject: string; body: string }) => scheduleEmail(db, { sessionId, mode, email }),
    memory: {
      add: async (text: string) => {
        const m = await addMemory(db, memoryOwner(session), text)
        return { id: m._id, text: m.text }
      },
      remove: (id: string) => deleteMemory(db, memoryOwner(session).owner, id),
    },
  }
  // After the response: send any email whose undo window has passed. Idempotent with the client's commit.
  after(() => drainScheduledEmails(db, sessionId).catch((err) => console.error("[vaani] scheduled send failed:", err?.message)))

  const who = memoryOwner(session)
  const [reversals, memories] = await Promise.all([recentReversals(db, sessionId, new Date(Date.now() - 30 * MINUTE)), listMemories(db, who.owner)])
  const notes = [memoryNote(memories)].filter(Boolean).concat(reversals.map((a) =>
    a.tool === "send_email" ? `User cancelled the email "${a.email?.subject}"; it was not sent.` : `User undid ${a.tool.replace("_", " ")} "${(a.after ?? a.before)?.title}".`,
  ))
  const tools = createTools(workspace, toolDeps)

  let messages: VaaniUIMessage[]
  try {
    const [incoming] = await validateUIMessages<VaaniUIMessage>({ messages: [body.message], tools })
    const chat = await getChat(db, sessionId, body.id)
    if (chat && (chat.mode ?? "demo") !== mode) return jsonError(409, "You switched workspaces. Start a new chat.")
    messages = await validateUIMessages<VaaniUIMessage>({ messages: mergeIncoming(chat?.messages ?? [], incoming), tools })
  } catch (err) {
    if (err instanceof ChatOwnershipError) return jsonError(404, "Chat not found.")
    if (err instanceof HistoryError) return jsonError(409, err.message)
    console.error("[vaani] rejected message:", err instanceof Error ? err.message.slice(0, 500) : err)
    return jsonError(400, "Invalid message.")
  }

  let model
  try {
    model = getModel({ privateData: Boolean(google) })
  } catch {
    return jsonError(503, "No model that's safe for your Google data is configured. Disconnect Google to use the demo.")
  }
  const stream = await runVaani({
    messages,
    workspace,
    timeZone,
    model,
    modelId: PRIMARY_MODEL,
    servedBy: model.servedBy,
    hops: model.hops,
    approvalSecret: process.env.TOOL_APPROVAL_SECRET,
    toolDeps,
    contextNotes: notes,
    onEnd: async (end) => {
      await Promise.all([
        saveChat(db, sessionId, body.id, end.messages, new Date(), mode),
        // Skipped if an Undo landed during the turn (see saveWorkspace).
        end.workspace && saveWorkspace(db, sessionId, end.workspace, new Date(), version),
        recordRun(db, {
          sessionId,
          chatId: body.id,
          model: end.metadata.model ?? PRIMARY_MODEL,
          durationMs: end.metadata.durationMs ?? 0,
          inputTokens: end.metadata.inputTokens ?? null,
          outputTokens: end.metadata.outputTokens ?? null,
          tools: end.tools,
          outcome: end.outcome,
        }),
      ])
    },
  })
  return createUIMessageStreamResponse({ stream })
}
