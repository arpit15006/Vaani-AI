import { timingSafeEqual } from "node:crypto"
import { getDb } from "@/lib/db/mongo"
import { runCallPass } from "@/lib/server/calls"
import { apnsConfig, createVoipSender } from "@/lib/server/apns"
import { jsonError } from "@/lib/server/http"
import { syncCalls } from "@/lib/server/outbound"
import { checkReplies } from "@/lib/server/replies"
import { runTripReminders } from "@/lib/server/trips"
import { runReminders } from "@/lib/server/reminders"
import { sendDeferred } from "@/lib/server/notices"
import { pushConfigured, webPushSender } from "@/lib/server/push"

export const maxDuration = 60

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET
  const given = req.headers.get("authorization") ?? ""
  const expected = `Bearer ${secret}`
  return Boolean(secret) && given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected))
}

/**
 * GET /api/cron/calls: the morning-call scheduler. A free cron-job.org job
 * calls it every minute (GitHub Actions' 15-minute tick is the backup): it
 * prepares briefings 15 to 5 minutes ahead, rings browsers on time and sends
 * one missed-call nudge. Cheap when nothing is due.
 */
export async function GET(req: Request) {
  if (!authorized(req)) return jsonError(401, "Unauthorized.")
  let db
  try {
    db = await getDb()
  } catch (err) {
    console.error("[vaani] call scheduler: database unavailable:", err instanceof Error ? err.message : err)
    return jsonError(503, "Database unavailable.")
  }
  const started = Date.now()
  const apns = apnsConfig()
  const stats = await runCallPass(db, { send: pushConfigured() ? webPushSender : undefined, voip: apns ? createVoipSender(apns) : undefined, deadline: Date.now() + 40_000 }).catch((err) => {
    console.error("[vaani] call pass failed:", err instanceof Error ? err.message : err)
    return null
  })
  // Calls she's making for users: finished ones become outcomes and call-backs (the webhook is the fast path; this is the backup).
  const outbound = await syncCalls(db, { deadline: Date.now() + 50_000 }).catch((err) => {
    console.error("[vaani] outbound sync failed:", err instanceof Error ? err.message : err)
    return null
  })
  // Replies to what Vaani sent: each session is looked at once every ten minutes at most, whichever cron runs.
  const replies = Date.now() < started + 50_000 ? await checkReplies(db, { deadline: started + 55_000 }).catch((err) => {
    console.error("[vaani] reply check failed:", err instanceof Error ? err.message : err)
    return null
  }) : null
  // Trip reminders are time-sensitive: every minute, not every fifteen.
  const trips = await runTripReminders(db).catch(() => 0)
  // Repeating reminders, to the minute, for browsers (the iPhone schedules its own).
  const reminders = await runReminders(db).catch(() => 0)
  // Updates held for quiet hours, once they're over.
  const deferred = await sendDeferred(db).catch(() => 0)
  return Response.json({ ...(stats ?? { error: "call pass failed" }), outbound, replies, trips, reminders, deferred }, { status: stats ? 200 : 500 })
}
