// Things Vaani tells the user on her own ("Yagnik replied", "Checking back with Priya"): each one is
// kept once, sent to the user's browsers by web push, and listed for the iPhone app, which shows
// it as a notification of its own (a free Apple account can't receive pushes, so the app fetches
// the list when it opens or iOS wakes it in the background).

import type { Db } from "mongodb"
import { collections } from "@/lib/db/mongo"
import type { NoticeDoc, NoticeKind, SessionDoc } from "@/lib/db/schema"
import { nowLocal } from "@/lib/time"
import { pushConfigured, sendToSession } from "./push"

/** How long a notice is kept for the iPhone to pick up (and shown on Today). */
export const NOTICE_DAYS = 3

/**
 * Tells the user something once: `key` makes it exactly-once (a sweep that runs twice, or a retry,
 * never says it twice). True if this was the first time.
 */
export async function notice(db: Db, sessionId: string, p: { kind: NoticeKind; key: string; title: string; body: string; url?: string; tag?: string }, now = new Date()): Promise<boolean> {
  const session = await collections(db).sessions.findOne({ _id: sessionId }, { projection: { notify: 1, timeZone: 1 } })
  const how = deliveryFor(session, p.kind, now)
  const doc: NoticeDoc = {
    _id: `${sessionId}:${p.kind}:${p.key}`.slice(0, 200),
    sessionId,
    kind: p.kind,
    title: p.title.slice(0, 120),
    body: p.body.slice(0, 300),
    ...(p.url && { url: p.url }),
    ...(how !== "now" && { silent: true }),
    ...(how === "digest" && { digest: true }),
    ...(how === "later" && { deferred: true }),
    createdAt: now,
    expiresAt: new Date(now.getTime() + NOTICE_DAYS * 24 * 60 * 60_000),
  }
  try {
    await collections(db).notices.insertOne(doc)
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return false
    throw err
  }
  if (how === "now" && pushConfigured()) {
    await sendToSession(db, sessionId, { title: doc.title, body: doc.body, url: doc.url ?? "/chat", tag: p.tag ?? p.kind }).catch((err) => console.warn("[vaani] notice push failed:", err instanceof Error ? err.message : err))
  }
  return true
}

/** Kinds that never wait for the wrap-up (time matters): a reminder, a trip, a check-in, a decision someone waits on. */
const URGENT: NoticeKind[] = ["reminder", "travel", "checkin", "reach_out", "wrapup", "place"]

/** Inside quiet hours ("22:00" to "07:00" crosses midnight). */
export function inQuiet(quiet: { from: string; to: string } | undefined, hhmm: string): boolean {
  if (!quiet) return false
  return quiet.from <= quiet.to ? hhmm >= quiet.from && hhmm < quiet.to : hhmm >= quiet.from || hhmm < quiet.to
}

/** How a notice reaches the user: now, held for quiet hours, bundled into the wrap-up, or only listed. */
export function deliveryFor(session: Pick<SessionDoc, "notify" | "timeZone"> | null, kind: NoticeKind, now: Date): "now" | "later" | "digest" | "off" {
  const n = session?.notify
  if (!n) return "now"
  if (n.off.includes(kind)) return "off"
  if (n.digest && !URGENT.includes(kind)) return "digest"
  // A reminder or a trip was asked for at its time: quiet hours don't hold it.
  if (kind !== "reminder" && kind !== "travel" && inQuiet(n.quiet, nowLocal(session!.timeZone, now).slice(11, 16))) return "later"
  return "now"
}

/** Every minute: notices held for quiet hours, pushed once the quiet hours are over. */
export async function sendDeferred(db: Db, now = new Date()): Promise<number> {
  let sent = 0
  for (const n of await collections(db).notices.find({ deferred: true, createdAt: { $gt: new Date(now.getTime() - 24 * 60 * 60_000) } }).limit(100).toArray()) {
    const s = await collections(db).sessions.findOne({ _id: n.sessionId }, { projection: { notify: 1, timeZone: 1 } })
    if (s && inQuiet(s.notify?.quiet, nowLocal(s.timeZone, now).slice(11, 16))) continue
    const claimed = await collections(db).notices.updateOne({ _id: n._id, deferred: true }, { $unset: { deferred: "", silent: "" } })
    if (!claimed.modifiedCount || !pushConfigured()) continue
    await sendToSession(db, n.sessionId, { title: n.title, body: n.body, url: n.url ?? "/chat", tag: n.kind }).catch(() => 0)
    sent++
  }
  return sent
}

/** Bundled today (for the evening wrap-up): their titles. */
export async function digestToday(db: Db, sessionId: string, since: Date): Promise<string[]> {
  return (await collections(db).notices.find({ sessionId, digest: true, createdAt: { $gte: since } }).sort({ createdAt: 1, _id: 1 }).limit(20).toArray()).map((n) => n.title)
}

/** The user's notices since a moment (newest first), for the iPhone to show. */
export async function noticesSince(db: Db, sessionId: string, since: Date | null, now = new Date()) {
  const from = since && since.getTime() > now.getTime() - NOTICE_DAYS * 24 * 60 * 60_000 ? since : new Date(now.getTime() - NOTICE_DAYS * 24 * 60 * 60_000)
  return collections(db).notices.find({ sessionId, createdAt: { $gt: from } }).sort({ createdAt: -1 }).limit(30).toArray()
}

export const publicNotice = (n: NoticeDoc) => ({ id: n._id, kind: n.kind, title: n.title, body: n.body, url: n.url ?? null, at: n.createdAt.toISOString(), silent: Boolean(n.silent) })
