import { createHash } from "node:crypto"
import type { Agent } from "node:https"
import type { Db } from "mongodb"
import webpush from "web-push"
import { dueForReminder } from "@/lib/briefing"
import { collections } from "@/lib/db/mongo"
import type { PushSubDoc, SessionDoc } from "@/lib/db/schema"
import { SESSION_TTL_MS } from "@/lib/db/sessions"
import { addMinutes, minutesBetween, nowLocal } from "@/lib/time"
import { briefingFor } from "./briefing"
import { buildWorkspace } from "./workspace"

export interface PushPayload {
  title: string
  body: string
  url?: string
  tag?: string
  /** "call": shown as an incoming call (Answer/Decline, long vibration, stays until handled). */
  kind?: "call"
}

export type Sender = (subscription: PushSubDoc["subscription"], payload: PushPayload) => Promise<"ok" | "gone">

export function pushConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY)
}

/**
 * Web Push via the browser vendors' push services (free), signed with our VAPID
 * keys. The payload is end-to-end encrypted to the browser (RFC 8291).
 */
export function createWebPushSender(opts: { agent?: Agent } = {}): Sender {
  return async (subscription, payload) => {
    try {
      await webpush.sendNotification(subscription, JSON.stringify(payload), {
        TTL: 60 * 60,
        urgency: "high",
        // A push service that hangs must not hold up everyone else's ring.
        timeout: 10_000,
        agent: opts.agent,
        vapidDetails: {
          subject: process.env.VAPID_SUBJECT || "https://vaani-ai-pi.vercel.app",
          publicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!,
          privateKey: process.env.VAPID_PRIVATE_KEY!,
        },
      })
      return "ok"
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode
      if (status === 404 || status === 410) return "gone" // the browser unsubscribed
      throw err
    }
  }
}

export const webPushSender = createWebPushSender()

export const subId = (endpoint: string) => createHash("sha256").update(endpoint).digest("base64url")

export async function saveSubscription(
  db: Db,
  session: SessionDoc,
  subscription: PushSubDoc["subscription"],
  opts: { timeZone: string; lang: "en" | "hi"; city?: string | null },
  now = new Date(),
) {
  const _id = subId(subscription.endpoint)
  await collections(db).pushSubs.updateOne(
    { _id },
    { $set: { sessionId: session._id, subscription, timeZone: opts.timeZone, lang: opts.lang, city: opts.city ?? null, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) }, $setOnInsert: { createdAt: now } },
    { upsert: true },
  )
  return _id
}

export async function deleteSubscription(db: Db, sessionId: string, endpoint: string) {
  await collections(db).pushSubs.deleteOne({ _id: subId(endpoint), sessionId })
}

/** True the first time a key is seen: the unique index makes each notification exactly-once. */
async function firstTime(db: Db, key: string, now: Date): Promise<boolean> {
  try {
    await collections(db).pushLog.insertOne({ _id: key, expiresAt: new Date(now.getTime() + 2 * 24 * 60 * 60_000) })
    return true
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return false
    throw err
  }
}

// With a 15-minute cron, a 25-minute window lands each reminder 10-25 minutes
// before the event; the push_log dedupe makes overlapping runs harmless.
export const REMINDER_WINDOW_MIN = 25
const BRIEFING_FROM = "08:00"
const BRIEFING_UNTIL = "08:45"

/**
 * One pass of the proactive worker (called by cron): upcoming-event reminders
 * and the 8 am briefing for every subscribed browser.
 */
export async function runProactivePass(db: Db, send: Sender, now = new Date(), opts: { deadline?: number } = {}) {
  const stats = { subscriptions: 0, reminders: 0, briefings: 0, removed: 0, errors: 0 }
  const c = collections(db)
  // The longest-waiting first, so when the deadline cuts a pass short, the next pass starts with the rest.
  for (const sub of await c.pushSubs.find({ expiresAt: { $gt: now } }).sort({ processedAt: 1 }).limit(500).toArray()) {
    if (opts.deadline && Date.now() > opts.deadline) break
    stats.subscriptions++
    await c.pushSubs.updateOne({ _id: sub._id }, { $set: { processedAt: now } })
    const session = await c.sessions.findOne({ _id: sub.sessionId, expiresAt: { $gt: now } })
    if (!session) {
      await c.pushSubs.deleteOne({ _id: sub._id })
      stats.removed++
      continue
    }
    const local = nowLocal(sub.timeZone, now)
    try {
      const ws = buildWorkspace(session, sub.timeZone)
      const events = await ws.listEvents({ from: local, to: addMinutes(local, REMINDER_WINDOW_MIN + 1) })
      for (const e of dueForReminder(events, local, REMINDER_WINDOW_MIN, addMinutes)) {
        if (!(await firstTime(db, `${sub._id}:${e.id}:${e.start}`, now))) continue
        const mins = minutesBetween(local, e.start)
        const body =
          sub.lang === "hi"
            ? `${mins} minute mein, ${e.start.slice(11)} baje${e.location ? ` · ${e.location}` : ""}`
            : `In ${mins} min, at ${e.start.slice(11)}${e.location ? ` · ${e.location}` : ""}`
        if ((await send(sub.subscription, { title: e.title, body, url: "/chat", tag: e.id })) === "gone") {
          await c.pushSubs.deleteOne({ _id: sub._id })
          stats.removed++
          break
        }
        stats.reminders++
      }
      const time = local.slice(11)
      if (time >= BRIEFING_FROM && time < BRIEFING_UNTIL && (await firstTime(db, `${sub._id}:briefing:${local.slice(0, 10)}`, now))) {
        const b = await briefingFor(db, session, { timeZone: sub.timeZone, lang: sub.lang, city: sub.city, now })
        if ((await send(sub.subscription, { title: b.title, body: b.lines.join(" "), url: "/chat?briefing=1", tag: "briefing" })) === "ok") stats.briefings++
      }
    } catch (err) {
      stats.errors++
      console.error("[vaani] proactive pass failed for a subscription:", err instanceof Error ? err.message : err)
    }
  }
  return stats
}

// The server POSTs to whatever endpoint a browser hands it, so only real push
// services are accepted (otherwise this is an SSRF hole).
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /\.notify\.windows\.com$/]

export function parseSubscription(v: unknown): PushSubDoc["subscription"] | null {
  const s = v as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null
  if (!s || typeof s.endpoint !== "string" || s.endpoint.length > 1024) return null
  const { p256dh, auth } = s.keys ?? {}
  if (typeof p256dh !== "string" || typeof auth !== "string" || p256dh.length > 200 || auth.length > 100) return null
  let url: URL
  try {
    url = new URL(s.endpoint)
  } catch {
    return null
  }
  if (url.protocol !== "https:" || !PUSH_HOSTS.some((h) => h.test(url.hostname))) return null
  return { endpoint: s.endpoint, keys: { p256dh, auth } }
}

/**
 * Sends to every browser of the session. One browser's push service failing never stops the
 * others; it throws only when nothing was delivered and something failed, so a caller can retry.
 */
export async function sendToSession(db: Db, sessionId: string, payload: PushPayload, send: Sender = webPushSender) {
  const subs = collections(db).pushSubs
  let sent = 0
  let failure: unknown = null
  for (const sub of await subs.find({ sessionId }).limit(MAX_SUBS_PER_SESSION * 2).toArray()) {
    try {
      if ((await send(sub.subscription, payload)) === "gone") await subs.deleteOne({ _id: sub._id })
      else sent++
    } catch (err) {
      failure = err
      console.warn("[vaani] push to one browser failed:", err instanceof Error ? err.message : err)
    }
  }
  if (sent === 0 && failure) throw failure
  return sent
}

export const MAX_SUBS_PER_SESSION = 5
