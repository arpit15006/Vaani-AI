import { timingSafeEqual } from "node:crypto"
import { getDb } from "@/lib/db/mongo"
import { runBackgroundAgent } from "@/lib/server/background"
import { sendAllDueEmails } from "@/lib/server/actions"
import { apnsConfig, createVoipSender } from "@/lib/server/apns"
import { runCallPass } from "@/lib/server/calls"
import { jsonError } from "@/lib/server/http"
import { syncCalls } from "@/lib/server/outbound"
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
 * Cheap, deterministic work first (scheduled emails, reminders, briefing,
 * calls), then model work (routines, inbox triage, meeting prep) until the
 * time budget runs out. Emails and calls don't need web push, so they run
 * even without VAPID keys.
 */
export async function GET(req: Request) {
  if (!authorized(req)) return jsonError(401, "Unauthorized.")
  const db = await getDb()
  const deadline = Date.now() + 45_000
  // Emails whose undo window ended with nobody around to send them. A failure here never stops the calls.
  const emails = await sendAllDueEmails(db, { deadline }).catch((err) => {
    console.error("[vaani] scheduled email sweep failed:", err instanceof Error ? err.message : err)
    return null
  })
  const push = pushConfigured()
  const reminders = push ? await runProactivePass(db, webPushSender) : null
  // Backup for the per-minute /api/cron/calls scheduler. The iPhone rings without web push.
  const apns = apnsConfig()
  const calls = await runCallPass(db, { send: push ? webPushSender : undefined, voip: apns ? createVoipSender(apns) : undefined, deadline })
  await syncCalls(db, { deadline }).catch((err) => console.error("[vaani] outbound sync failed:", err instanceof Error ? err.message : err))
  if (!push) return Response.json({ error: "VAPID keys are not configured.", emails, calls }, { status: 503 })
  const routines = await runDueRoutines(db, { send: webPushSender, deadline })
  const background = await runBackgroundAgent(db, { send: webPushSender, deadline })
  return Response.json({ emails, reminders, calls, routines, background })
}
