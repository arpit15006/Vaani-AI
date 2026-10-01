import { after } from "next/server"
import { drainScheduledEmails } from "@/lib/server/actions"
import { CallAgentError, callAgentTurn, confirmOnCall, type CallTurn } from "@/lib/server/call-agent"
import { requireCaller } from "@/lib/server/caller"
import { jsonError, safeTimeZone } from "@/lib/server/http"

export const maxDuration = 60

/**
 * POST /api/call/agent: the live conversation on the phone call.
 * - {text, history, id?, timeZone?, pending?}: streams the answer as NDJSON
 *   events (say / working / confirm / done), one per line.
 * - {confirm: {ids, approve}}: the spoken yes or no to changes she read back;
 *   answers {say, proposals}.
 */
export async function POST(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const body = (await req.json().catch(() => null)) as {
    text?: unknown
    history?: unknown
    id?: unknown
    timeZone?: unknown
    pending?: { ids?: unknown; summary?: unknown }
    confirm?: { ids?: unknown; approve?: unknown }
    mode?: unknown
  } | null
  if (!body) return jsonError(400, "Invalid request body.")

  if (body.confirm) {
    const ids = Array.isArray(body.confirm.ids) ? body.confirm.ids.filter((x): x is string => typeof x === "string").slice(0, 10) : []
    if (!ids.length) return jsonError(400, "Which change?")
    const out = await confirmOnCall(ctx.db, ctx.session, ids, body.confirm.approve === true)
    // An approved email waits out the undo window, then this sends it.
    after(() => drainScheduledEmails(ctx.db, ctx.session._id).catch((err) => console.error("[vaani] scheduled send failed:", err?.message)))
    return Response.json(out)
  }

  if (typeof body.text !== "string") return jsonError(400, "What did they say?")
  const history: CallTurn[] = Array.isArray(body.history)
    ? body.history
        .filter((t): t is CallTurn => typeof t === "object" && t !== null && (t.role === "user" || t.role === "assistant") && typeof t.text === "string")
        .slice(-20)
    : []
  const pendingIds = Array.isArray(body.pending?.ids) ? body.pending.ids.filter((x): x is string => typeof x === "string").slice(0, 10) : []
  const turn = callAgentTurn(ctx.db, ctx.session, {
    text: body.text,
    history,
    callId: typeof body.id === "string" ? body.id.slice(0, 20) : undefined,
    timeZone: safeTimeZone(body.timeZone ?? ctx.session.timeZone),
    pending: pendingIds.length ? { ids: pendingIds, summary: typeof body.pending?.summary === "string" ? body.pending.summary.slice(0, 300) : "a change" } : undefined,
    // The morning call (default), talking in the app, or the text chat.
    mode: body.mode === "talk" || body.mode === "chat" ? body.mode : "call",
    signal: req.signal,
  })
  // The first event decides the status: a refusal (rate limit, empty text) is a plain JSON error.
  let first: IteratorResult<unknown>
  try {
    first = await turn.next()
  } catch (err) {
    if (err instanceof CallAgentError) return jsonError(err.status, err.message)
    console.error("[vaani] call agent failed:", err instanceof Error ? err.message : err)
    return jsonError(503, "I couldn't do that right now.")
  }
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: unknown) => controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`))
      try {
        if (!first.done) send(first.value)
        for await (const e of turn) send(e)
      } catch (err) {
        console.error("[vaani] call agent stream failed:", err instanceof Error ? err.message : err)
        send({ type: "say", text: "Sorry, I lost my train of thought. Could you say that again?" })
        send({ type: "done", text: "", via: "none" })
      }
      controller.close()
    },
  })
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } })
}
