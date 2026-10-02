import { hitLimit } from "@/lib/db/rate-limit"
import { apnsConfig, createVoipSender } from "@/lib/server/apns"
import { briefingForCaller, CallError, ringPhones } from "@/lib/server/calls"
import { requireCaller } from "@/lib/server/caller"
import { jsonError, safeTimeZone } from "@/lib/server/http"

export const maxDuration = 60

/**
 * POST /api/call/ring {timeZone}: "Test call" in Call mode. Prepares a fresh
 * briefing, then rings this iPhone through Apple's push service, exactly like
 * the morning call.
 */
export async function POST(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  if (!ctx.deviceId) return jsonError(400, "Test calls ring the iPhone app.")
  const apns = apnsConfig()
  if (!apns) return jsonError(503, "Calls aren't set up on the server yet (APNs key missing). Use Alarm mode for now.")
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
  const rung = await ringPhones(ctx.db, ctx.session._id, { id: "test" }, createVoipSender(apns), ctx.deviceId)
  if (!rung) return jsonError(409, "This iPhone isn't registered for calls yet. Open Vaani once, then try again.")
  return Response.json({ rung })
}
