import { hitLimit } from "@/lib/db/rate-limit"
import { briefingForCaller, CallError } from "@/lib/server/calls"
import { requireCaller } from "@/lib/server/caller"
import { jsonError, safeTimeZone } from "@/lib/server/http"

export const maxDuration = 60

/**
 * GET /api/call/briefing?date=YYYY-MM-DD&tz=Area/City[&test=1]: the briefing to
 * play. Normally prepared before the call; made on the spot if not (or for a test).
 */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const url = new URL(req.url)
  const test = url.searchParams.get("test") === "1"
  if (test && !(await hitLimit(ctx.db, "call-test", ctx.session._id, 20, 24 * 60 * 60_000)).ok) return jsonError(429, "That's a lot of test calls today. Try again tomorrow.")
  try {
    const briefing = await briefingForCaller(ctx.db, ctx.session, {
      timeZone: safeTimeZone(url.searchParams.get("tz") ?? ctx.session.timeZone),
      date: url.searchParams.get("date") ?? undefined,
      test,
    })
    return Response.json(briefing, { headers: { "Cache-Control": "no-store" } })
  } catch (err) {
    if (err instanceof CallError) return jsonError(err.status, err.message)
    console.error("[vaani] briefing failed:", err instanceof Error ? err.message : err)
    return jsonError(503, "Your briefing couldn't be prepared right now. Try again in a moment.")
  }
}
