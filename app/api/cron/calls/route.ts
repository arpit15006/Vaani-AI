import { timingSafeEqual } from "node:crypto"
import { getDb } from "@/lib/db/mongo"
import { runCallPass } from "@/lib/server/calls"
import { apnsConfig, createVoipSender } from "@/lib/server/apns"
import { jsonError } from "@/lib/server/http"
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
  const db = await getDb()
  const apns = apnsConfig()
  const stats = await runCallPass(db, { send: pushConfigured() ? webPushSender : undefined, voip: apns ? createVoipSender(apns) : undefined, deadline: Date.now() + 50_000 })
  return Response.json(stats)
}
