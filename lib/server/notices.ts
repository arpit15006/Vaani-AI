// Things Vaani tells the user on her own ("Yagnik replied", "Checking back with Priya"): each one is
// kept once, sent to the user's browsers by web push, and listed for the iPhone app, which shows
// it as a notification of its own (a free Apple account can't receive pushes, so the app fetches
// the list when it opens or iOS wakes it in the background).

import type { Db } from "mongodb"
import { collections } from "@/lib/db/mongo"
import type { NoticeDoc, NoticeKind } from "@/lib/db/schema"
import { pushConfigured, sendToSession } from "./push"

/** How long a notice is kept for the iPhone to pick up (and shown on Today). */
export const NOTICE_DAYS = 3

/**
 * Tells the user something once: `key` makes it exactly-once (a sweep that runs twice, or a retry,
 * never says it twice). True if this was the first time.
 */
export async function notice(db: Db, sessionId: string, p: { kind: NoticeKind; key: string; title: string; body: string; url?: string; tag?: string }, now = new Date()): Promise<boolean> {
  const doc: NoticeDoc = {
    _id: `${sessionId}:${p.kind}:${p.key}`.slice(0, 200),
    sessionId,
    kind: p.kind,
    title: p.title.slice(0, 120),
    body: p.body.slice(0, 300),
    ...(p.url && { url: p.url }),
    createdAt: now,
    expiresAt: new Date(now.getTime() + NOTICE_DAYS * 24 * 60 * 60_000),
  }
  try {
    await collections(db).notices.insertOne(doc)
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return false
    throw err
  }
  if (pushConfigured()) {
    await sendToSession(db, sessionId, { title: doc.title, body: doc.body, url: doc.url ?? "/chat", tag: p.tag ?? p.kind }).catch((err) => console.warn("[vaani] notice push failed:", err instanceof Error ? err.message : err))
  }
  return true
}

/** The user's notices since a moment (newest first), for the iPhone to show. */
export async function noticesSince(db: Db, sessionId: string, since: Date | null, now = new Date()) {
  const from = since && since.getTime() > now.getTime() - NOTICE_DAYS * 24 * 60 * 60_000 ? since : new Date(now.getTime() - NOTICE_DAYS * 24 * 60 * 60_000)
  return collections(db).notices.find({ sessionId, createdAt: { $gt: from } }).sort({ createdAt: -1 }).limit(30).toArray()
}

export const publicNotice = (n: NoticeDoc) => ({ id: n._id, kind: n.kind, title: n.title, body: n.body, url: n.url ?? null, at: n.createdAt.toISOString() })
