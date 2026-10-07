import { timingSafeEqual } from "node:crypto"
import { getDb } from "@/lib/db/mongo"
import { runBackgroundAgent } from "@/lib/server/background"
import { sendAllDueEmails } from "@/lib/server/actions"
import { apnsConfig, createVoipSender } from "@/lib/server/apns"
import { runCallPass } from "@/lib/server/calls"
import { jsonError } from "@/lib/server/http"
import { syncCalls } from "@/lib/server/outbound"
import { pushConfigured, runProactivePass, webPushSender } from "@/lib/server/push"
import { checkReplies } from "@/lib/server/replies"
import { runBillScans, runPromises } from "@/lib/server/promises"
import { runCheckins } from "@/lib/server/checkins"
import { runBirthdays } from "@/lib/server/birthdays"
import { runWrapUps } from "@/lib/server/wrapup"
import { runFocus } from "@/lib/server/focus"
import { runTripReminders, runTripScans } from "@/lib/server/trips"
import { runMoneySummaries } from "@/lib/server/money"
import { runWeekNudges } from "@/lib/server/week"
import { runTouch } from "@/lib/server/touch"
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
  let db
  try {
    db = await getDb()
  } catch (err) {
    console.error("[vaani] tick: database unavailable:", err instanceof Error ? err.message : err)
    return jsonError(503, "Database unavailable.")
  }
  const deadline = Date.now() + 45_000
  // Each stage on its own: one failing (a database blip, a provider down) never skips the ones after it.
  const stage = async <T>(name: string, run: () => Promise<T>): Promise<T | null> => {
    try {
      return await run()
    } catch (err) {
      console.error(`[vaani] tick: ${name} failed:`, err instanceof Error ? err.message : err)
      return null
    }
  }
  // Emails whose undo window ended with nobody around to send them.
  const emails = await stage("scheduled emails", () => sendAllDueEmails(db, { deadline }))
  const push = pushConfigured()
  const reminders = push ? await stage("reminders", () => runProactivePass(db, webPushSender, new Date(), { deadline })) : null
  // Backup for the per-minute /api/cron/calls scheduler. The iPhone rings without web push.
  const apns = apnsConfig()
  const calls = await stage("calls", () => runCallPass(db, { send: push ? webPushSender : undefined, voip: apns ? createVoipSender(apns) : undefined, deadline }))
  await stage("outbound sync", () => syncCalls(db, { deadline }))
  // People writing back to emails Vaani sent (the iPhone fetches the notices, so this runs without web push too).
  const replies = await stage("replies", () => checkReplies(db, { deadline }))
  // Promises due today or overdue: reminders, and nudges ready for the user's OK.
  // Bills and deadlines in the inbox become reminders (by code), then what's due is said.
  const bills = await stage("bills", () => runBillScans(db, { deadline }))
  const promises = await stage("promises", () => runPromises(db, { deadline }))
  // Meetings with others that just ended: "How did it go? Any follow-ups?"
  const checkins = await stage("check-ins", () => runCheckins(db, { deadline }))
  const birthdays = await stage("birthdays", () => runBirthdays(db, { deadline }))
  const wrapups = await stage("wrap-ups", () => runWrapUps(db, { deadline }))
  // Protected time: today's and tomorrow's blocks put in, and moved off new meetings.
  const focus = await stage("focus", () => runFocus(db, { deadline }))
  // Tickets in email: kept as trips (calendar entry for the user's OK), and a reminder before each leaves.
  const trips = await stage("trips", async () => ({ ...(await runTripScans(db, { deadline })), reminded: await runTripReminders(db) }))
  // The week's spending, Sunday evening, for users who turned it on.
  const money = await stage("money", () => runMoneySummaries(db, { deadline }))
  const week = await stage("week nudge", () => runWeekNudges(db))
  const touch = await stage("keep in touch", () => runTouch(db, { deadline }))
  if (!push) return Response.json({ error: "VAPID keys are not configured.", emails, calls }, { status: 503 })
  const routines = await stage("routines", () => runDueRoutines(db, { send: webPushSender, deadline }))
  const background = await stage("background agent", () => runBackgroundAgent(db, { send: webPushSender, deadline }))
  return Response.json({ emails, reminders, calls, replies, bills, promises, checkins, birthdays, wrapups, focus, trips, money, week, touch, routines, background })
}
