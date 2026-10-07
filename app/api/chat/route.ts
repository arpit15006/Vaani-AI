import { randomUUID } from "node:crypto"
import { checkinNote, keepCheckinAnswer } from "@/lib/server/checkins"
import { createUIMessageStreamResponse, validateUIMessages } from "ai"
import type { Db } from "mongodb"
import { directoryAliases, directoryNames } from "@/lib/people/directory"
import { learnSpellings } from "@/lib/server/people"
import { z } from "zod"
import { answeredApprovals, HistoryError, mergeIncoming } from "@/lib/agent/history"
import { getModel, LIGHT_MODEL, MODEL_LABELS, PRIMARY_MODEL } from "@/lib/agent/model"
import { routeTurn, routerEnabled } from "@/lib/agent/router"
import { runVaani } from "@/lib/agent/run"
import { createTools } from "@/lib/agent/tools"
import type { VaaniUIMessage } from "@/lib/agent/types"
import { ChatOwnershipError, claimApprovals, claimTurn, getChat, releaseTurn, saveTurn, titleFrom } from "@/lib/db/chats"
import { getDb } from "@/lib/db/mongo"
import { hitLimit } from "@/lib/db/rate-limit"
import { recordRun } from "@/lib/db/runs"
import { saveWorkspace, touchSession } from "@/lib/db/sessions"
import { clientIp, isCrossSite, isValidTimeZoneOrNull, jsonError, readSessionId } from "@/lib/server/http"
import { googleConfigured } from "@/lib/google/oauth"
import { agentContext, annotateReversals, contextNotes } from "@/lib/server/agent-context"
import { drainScheduledEmails } from "@/lib/server/actions"
import { after } from "next/server"
import { modeOf } from "@/lib/server/session-payload"
import { quickAnswer } from "@/lib/offline/answer"
import { sharedQuota } from "@/lib/server/quotas"

export const maxDuration = 60

const MAX_BODY_BYTES = 64_000
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

const bodySchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  message: z.unknown(),
  timezone: z.string().max(64).optional(),
  language: z.enum(["auto", "en", "hi", "ta", "te", "bn", "mr"]).optional(),
  /** Answering an after-meeting check-in: the meeting's id. */
  checkin: z.string().max(200).optional(),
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

  try {
    return await turn(req, db, sessionId, body)
  } catch (err) {
    // A database or provider failure mid-way: a plain error the client can show, never a bare 500.
    console.error("[vaani] chat turn failed:", err instanceof Error ? err.name : typeof err, err instanceof Error ? err.message.slice(0, 200) : "")
    return jsonError(503, "Vaani couldn't answer right now. Please try again in a moment.")
  }
}

async function turn(req: Request, db: Db, sessionId: string, body: z.infer<typeof bodySchema>) {
  // No (or a bad) time zone from the browser: keep the session's, never overwrite it with UTC.
  const sentTimeZone = isValidTimeZoneOrNull(body.timezone) ?? undefined
  const session = await touchSession(db, sessionId, sentTimeZone)
  if (!session) return jsonError(401, "Your demo session expired. Reload the page to start a new one.")
  const timeZone = sentTimeZone ?? session.timeZone

  // Cost guardrails, enforced atomically in MongoDB so they hold across instances.
  const limits = await Promise.all([
    hitLimit(db, "chat-ip", clientIp(req), 20, MINUTE),
    hitLimit(db, "chat-session", sessionId, 150, DAY),
    // Groq's free tier allows ~1,000 model calls a day; the demo and connected accounts each have their own share.
    sharedQuota(db, "chat", session),
  ])
  const [perIp, perSession, global] = limits
  if (!perIp.ok) return jsonError(429, "You're sending messages too fast. Take a breath and try again.", { "Retry-After": String(perIp.retryAfterS) })
  if (!perSession.ok) return jsonError(429, "You've reached today's demo limit. Come back tomorrow!")

  const mode = modeOf(session)
  const google = session.google
  if (google && !googleConfigured()) return jsonError(503, "Google isn't configured on this server. Disconnect Google to use the demo.")
  const ctx = agentContext(db, session, timeZone)
  const { workspace, deps: toolDeps } = ctx
  // After the response: send any email whose undo window has passed. Idempotent with the client's commit.
  after(() => drainScheduledEmails(db, sessionId).catch((err) => console.error("[vaani] scheduled send failed:", err?.message)))
  const tools = createTools(workspace, toolDeps)

  let incoming: VaaniUIMessage
  try {
    ;[incoming] = await validateUIMessages<VaaniUIMessage>({ messages: [body.message], tools })
    const chat = await getChat(db, sessionId, body.id)
    if (chat && (chat.mode ?? "demo") !== mode) return jsonError(409, "You switched workspaces. Start a new chat.")
  } catch (err) {
    if (err instanceof ChatOwnershipError) return jsonError(404, "Chat not found.")
    console.error("[vaani] rejected message:", err instanceof Error ? err.name : typeof err)
    return jsonError(400, "Invalid message.")
  }

  // One turn at a time per chat: this one waits for the one before it (stopped or finishing) to save,
  // then reads the history it left. Only this turn's save counts from here on.
  const turnId = randomUUID()
  await claimTurn(db, { sessionId, chatId: body.id, turnId, mode, title: incoming.role === "user" ? titleFrom([incoming]) : "New chat" })
  const release = () => releaseTurn(db, sessionId, body.id, turnId).catch(() => {})

  try {
    let messages: VaaniUIMessage[]
    let answered: string[] = []
    try {
      const chat = await getChat(db, sessionId, body.id)
      const merged = mergeIncoming(chat?.messages ?? [], incoming)
      if (incoming.role === "assistant") answered = answeredApprovals(chat?.messages ?? [], merged)
      messages = await validateUIMessages<VaaniUIMessage>({ messages: merged, tools })
    } catch (err) {
      await release()
      if (err instanceof ChatOwnershipError) return jsonError(404, "Chat not found.")
      if (err instanceof HistoryError) return jsonError(409, err.message)
      console.error("[vaani] rejected message:", err instanceof Error ? err.name : typeof err)
      return jsonError(400, "Invalid message.")
    }

    // Today's model budget is spent: simple look-ups are still answered offline, without a model.
    let quick
    if (!global.ok) {
      const last = messages.at(-1)
      const text = last?.role === "user" ? last.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ") : ""
      quick = text ? await quickAnswer({ text, workspace, timeZone }).catch(() => null) : null
      if (!quick) {
        await release()
        return jsonError(429, "Vaani has used up today's free AI budget. Please come back tomorrow.")
      }
    }

    // Zero-token router: simple look-ups go to the small model, everything else to the big one.
    const route = routerEnabled() ? routeTurn(messages) : undefined
    const lastUser = messages.findLast((m) => m.role === "user")
    const lastText = lastUser?.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ") ?? ""
    // A spoken message: the user's people and learned mishearings sharpen the voice hints.
    const spoken = lastUser?.metadata?.voice === true ? lastText : null
    // Independent reads, together: each is a round trip to the database before the first word.
    const [notes, annotated, directory, checkin] = await Promise.all([
      contextNotes(db, session, body.language, lastText),
      // Undone changes, cancelled emails and failed sends are marked in the history itself.
      annotateReversals(db, sessionId, messages),
      spoken ? ctx.people().catch(() => null) : null,
      // How a meeting went: its details go with the answer, so follow-ups reach the right people.
      body.checkin && !answered.length ? checkinNote(workspace, body.checkin).catch(() => null) : null,
      // Their answer is kept as a note about that meeting ("what did we decide?" later).
      body.checkin && !answered.length && lastText ? keepCheckinAnswer(db, session, workspace, body.checkin, lastText).catch(() => null) : null,
    ])
    if (checkin) notes.push(checkin)
    messages = annotated
    let model
    try {
      model = getModel({ privateData: Boolean(google), route: route?.route })
    } catch {
      await release()
      return jsonError(503, "No model that's safe for your Google data is configured. Disconnect Google to use the demo.")
    }
    if (answered.length) {
      // An approval answered twice (double tap, retry) would run the tool twice: only the first request continues.
      if (!(await claimApprovals(db, sessionId, body.id, messages.at(-1)!.id, answered, messages, new Date(), turnId))) {
        await release()
        return jsonError(409, "That approval was already answered.")
      }
    } else {
      // The question is kept the moment it arrives: a reload or a crash mid-turn never loses it.
      await saveTurn(db, { sessionId, chatId: body.id, turnId, messages, done: false })
    }
    const stream = await runVaani({
      messages,
      workspace,
      timeZone,
      model,
      modelId: route?.route === "light" ? LIGHT_MODEL : PRIMARY_MODEL,
      route,
      servedBy: model.servedBy,
      hops: model.hops,
      approvalSecret: process.env.TOOL_APPROVAL_SECRET,
      toolDeps,
      contextNotes: notes,
      people: directory ? { names: directoryNames(directory), aliases: directoryAliases(directory) } : undefined,
      quickAnswers: true,
      ...(checkin && { alsoOffer: ["track_promise", "propose_changes"], prefetch: false }),
      quick: quick ?? undefined,
      // Stop (or leaving the page) ends the model run; what was said so far is saved.
      abortSignal: req.signal,
      onEnd: async (end) => {
        // Approved an email to the person a misheard name pointed at: learn that spelling.
        if (spoken && directory) await learnSpellings(db, session, spoken, directory, end.messages).catch(() => 0)
        const [kept] = await Promise.all([
          // A newer turn of this chat took over meanwhile: its history wins, this late one is dropped.
          saveTurn(db, { sessionId, chatId: body.id, turnId, messages: end.messages, done: true }),
          // Skipped if an Undo landed during the turn (see saveWorkspace).
          end.workspace && saveWorkspace(db, sessionId, end.workspace, new Date(), ctx.version()),
          recordRun(db, {
            sessionId,
            chatId: body.id,
            model: end.metadata.model ?? PRIMARY_MODEL,
            durationMs: end.metadata.durationMs ?? 0,
            inputTokens: end.metadata.inputTokens ?? null,
            outputTokens: end.metadata.outputTokens ?? null,
            tools: end.tools,
            outcome: end.outcome,
            route: end.metadata.trace?.route?.route,
            surface: "web",
            modelCalls: end.metadata.trace?.steps?.length ?? 0,
            ...(end.metadata.trace?.prefetched && { prefetched: end.metadata.trace.prefetched }),
            ...(end.failure && { failure: end.failure.reason, errorDetail: end.failure.detail }),
          }),
        ])
        if (!kept) console.warn("[vaani] a newer turn took over this chat; the older turn's save was dropped")
      },
    })
    return createUIMessageStreamResponse({ stream })
  } catch (err) {
    // Failed before the turn could run (a database blip): let the next message have the chat at once.
    await release()
    throw err
  }
}
