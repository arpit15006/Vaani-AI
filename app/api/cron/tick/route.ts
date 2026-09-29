import { timingSafeEqual } from "node:crypto"
import { getDb } from "@/lib/db/mongo"
import { runBackgroundAgent } from "@/lib/server/background"
import { apnsConfig, createVoipSender } from "@/lib/server/apns"
import { runCallPass } from "@/lib/server/calls"
import { jsonError } from "@/lib/server/http"
import { pushConfigured, runProactivePass, webPushSender } from "@/lib/server/push"
import { runDueRoutines } from "@/lib/server/routines"

export const maxDuration = 60

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET
  const given = req.headers.get("authorization") ?? ""
  const expected = `Bearer ${secret}`
  return Boolean(secret) && given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected))
}

/**
 * GET /api/cron/tick: the proactive worker. A GitHub Actions cron calls it
 * every 15 minutes (Vercel's free cron only runs daily) with the CRON_SECRET.
 * Cheap, deterministic work first (reminders, briefing), then model work
 * (routines, inbox triage, meeting prep) until the time budget runs out.
 */
export async function GET(req: Request) {
  if (!authorized(req)) return jsonError(401, "Unauthorized.")
  if (!pushConfigured()) return jsonError(503, "VAPID keys are not configured.")
  const db = await getDb()
  const deadline = Date.now() + 45_000
  const reminders = await runProactivePass(db, webPushSender)
  // Backup for the per-minute /api/cron/calls scheduler.
  const apns = apnsConfig()
  const calls = await runCallPass(db, { send: webPushSender, voip: apns ? createVoipSender(apns) : undefined, deadline })
  const routines = await runDueRoutines(db, { send: webPushSender, deadline })
  const background = await runBackgroundAgent(db, { send: webPushSender, deadline })
  return Response.json({ reminders, calls, routines, background })
}
