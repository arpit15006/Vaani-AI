import { hitLimit } from "@/lib/db/rate-limit"
import { briefingForCaller, CallError } from "@/lib/server/calls"
import { jsonError, safeTimeZone } from "@/lib/server/http"
import { pushConfigured, sendToSession } from "@/lib/server/push"
import { requireSession } from "@/lib/server/require-session"

export const maxDuration = 60

/**
 * POST /api/call/test {timeZone}: prepares a fresh briefing and rings this
 * browser with it, like the real morning call. Without notifications the page
 * opens the call screen itself (rung: false).
 */
export async function POST(req: Request) {
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  if (!(await hitLimit(ctx.db, "call-test", ctx.session._id, 20, 24 * 60 * 60_000)).ok) return jsonError(429, "That's a lot of test calls today. Try again tomorrow.")
  const body = (await req.json().catch(() => ({}))) as { timeZone?: unknown }
  try {
    await briefingForCaller(ctx.db, ctx.session, { timeZone: safeTimeZone(body.timeZone ?? ctx.session.timeZone), test: true })
  } catch (err) {
    // A refusal with its own status (today's limit, still being prepared) says so; anything else is a 503.
    if (err instanceof CallError) return jsonError(err.status, err.message)
    console.error("[vaani] test call briefing failed:", err instanceof Error ? err.message : err)
    return jsonError(503, "Your briefing couldn't be prepared right now. Try again in a moment.")
  }
  const rung = pushConfigured() ? (await sendToSession(ctx.db, ctx.session._id, { title: "Vaani is calling", body: "Test call · your briefing", url: "/call?id=test", tag: "vaani-call", kind: "call" })) > 0 : false
  return Response.json({ rung })
}
