// Replies coming back: every email Vaani sends for the user (a talk link, an approved email) is
// remembered for a week, and when the person writes back, the user hears about it ("Yagnik replied:
// tests passed, one bug in login"), on their phone, in the People tab and on the next morning call.
// No model involved: the reply's first lines (or triage's one-line summary) are what's said.

import type { Db } from "mongodb"
import { senderAddress } from "@/lib/agent/triage"
import { collections } from "@/lib/db/mongo"
import type { AwaitReplyDoc, SessionDoc } from "@/lib/db/schema"
import { splitRecipients } from "@/lib/email/recipients"
import { isNoReply } from "@/lib/people/directory"
import { localToInstant } from "@/lib/time"
import { firstName } from "@/lib/voice/outbound-rules"
import { GoogleAuthExpiredError } from "@/lib/workspace/google"
import type { Email, Workspace } from "@/lib/workspace/types"
import { notice } from "./notices"
import { buildWorkspace } from "./workspace"

/** A reply is waited for this long; after that nobody is told anything. */
export const WAIT_DAYS = 7
const DAY_MS = 24 * 60 * 60_000
/** Recipients followed per email (a big group mail isn't a conversation). */
const MAX_RECIPIENTS = 5
/** Sessions looked at per sweep, and how often one is looked at. */
const SESSIONS_PER_SWEEP = 10
export const CHECK_EVERY_MS = 10 * 60_000

/** "Out of office", "Automatic reply": the person isn't answering yet. */
const AUTO_REPLY = /^(?:automatic reply|auto[- ]?reply|auto[- ]?response|out of (?:the )?office|ooo\b|away from (?:the )?office|on leave|vacation)|\b(?:out of (?:the )?office|automatic reply)\b/i

/**
 * Remembers an email the user sent through Vaani, to tell them when it's answered. Not for the
 * user's own address, no-reply addresses, or the demo sandbox (nobody writes back there).
 */
export async function trackReply(db: Db, session: SessionDoc, sent: { id: string; to: string; subject: string; callId?: string; names?: Record<string, string> }, now = new Date()): Promise<number> {
  if (!session.google) return 0
  const own = session.google.email.toLowerCase()
  const to = splitRecipients(sent.to).valid.map((a) => a.toLowerCase()).filter((a) => a !== "me" && a !== own && !isNoReply(a))
  const unique = [...new Set(to)].slice(0, MAX_RECIPIENTS)
  for (const address of unique) {
    const doc: AwaitReplyDoc = {
      _id: `${session._id}:${sent.id}:${address}`.slice(0, 200),
      sessionId: session._id,
      account: session.google.sub,
      to: address,
      name: sent.names?.[address] || address.split("@")[0],
      subject: sent.subject.slice(0, 200),
      sentAt: now,
      ...(sent.callId && { callId: sent.callId }),
      status: "waiting",
      expiresAt: new Date(now.getTime() + 2 * WAIT_DAYS * DAY_MS),
    }
    await collections(db).awaitingReplies.updateOne({ _id: doc._id }, { $setOnInsert: doc }, { upsert: true })
  }
  return unique.length
}

/** The reply's own words, in a line: quoted history, signatures and greetings left out. */
export function replyLine(text: string, max = 160): string {
  let t = text.replace(/\r/g, "")
  // Everything from the quoted earlier message on: "On Tue, 6 Oct ... wrote:", "-----Original Message-----", "> ...".
  t = t.split(/\n?On .{6,120}wrote:|\n-{2,}\s*Original Message|\nFrom: .+\nSent: |\n>/i)[0]
  t = t.replace(/^\s*(hi|hey|hello|dear)\b[^\n,]*,?\s*/i, "")
  t = t.split(/\n(?:--\s*\n|thanks|thank you|regards|best|cheers|sent from my)/i)[0]
  t = t.replace(/\s+/g, " ").trim()
  if (t.length <= max) return t
  const cut = t.slice(0, max)
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 20)).replace(/[,;:\s]+$/, "")}…`
}

/** When an email arrived, as an instant (its local time in the user's time zone). */
const arrived = (e: Email, timeZone: string) => localToInstant(e.receivedAt.slice(0, 16), timeZone)

/**
 * One session's waiting emails against its inbox: one Gmail search for mail from everyone it's
 * waiting on. A reply marks every email to that person sent before it as answered, and the user
 * is told once. An auto-reply is passed on once, and the wait goes on.
 */
export async function checkSession(db: Db, session: SessionDoc, opts: { now?: Date; workspace?: Workspace } = {}): Promise<{ replies: number; auto: number }> {
  const now = opts.now ?? new Date()
  const col = collections(db).awaitingReplies
  const stats = { replies: 0, auto: 0 }
  await col.updateMany({ sessionId: session._id, status: "waiting", sentAt: { $lt: new Date(now.getTime() - WAIT_DAYS * DAY_MS) } }, { $set: { status: "expired" } })
  const waiting = await col.find({ sessionId: session._id, status: "waiting", account: session.google?.sub }).sort({ sentAt: 1 }).limit(30).toArray()
  await col.updateMany({ sessionId: session._id, status: "waiting" }, { $set: { checkedAt: now } })
  if (!waiting.length || !session.google) return stats
  const workspace = opts.workspace ?? buildWorkspace(session, session.timeZone)
  const tz = session.timeZone
  const people = [...new Set(waiting.map((w) => w.to))].slice(0, 15)
  const since = Math.floor(waiting[0].sentAt.getTime() / 1000)
  // Gmail: everyone at once. An address can't hold a space or brackets, so it's safe in the query.
  const query = `from:(${people.join(" OR ")}) after:${since}`
  let mail: Email[]
  try {
    mail = await workspace.listEmails({ query, limit: 10 })
  } catch (err) {
    if (!(err instanceof GoogleAuthExpiredError)) console.warn("[vaani] reply check failed:", err instanceof Error ? err.message : err)
    return stats
  }
  // Oldest first, so an auto-reply that came before the real answer is told in order.
  for (const email of [...mail].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))) {
    const from = senderAddress(email.from)
    if (!from) continue
    const at = arrived(email, tz)
    // Written after what it answers (to the minute: Gmail's time and ours can differ by seconds).
    const answers = waiting.filter((w) => w.to === from && w.status === "waiting" && at.getTime() >= w.sentAt.getTime() - 60_000 && !(w.seen ?? []).includes(email.id))
    if (!answers.length) continue
    const name = displayName(email.from) || answers[0].name
    const who = firstName(name)
    if (AUTO_REPLY.test(email.subject) || AUTO_REPLY.test(email.body.slice(0, 200))) {
      await col.updateMany({ _id: { $in: answers.map((w) => w._id) } }, { $addToSet: { seen: email.id } })
      answers.forEach((w) => (w.seen = [...(w.seen ?? []), email.id]))
      if (await notice(db, session._id, { kind: "reply", key: email.id, title: `${who}'s auto-reply`, body: replyLine(email.body) || "They're away for now.", url: "/chat" }, now)) stats.auto++
      continue
    }
    // Triage's line when it has read this one, else the reply's own first words.
    const sorted = await collections(db).triage.findOne({ sessionId: session._id, emailId: email.id }, { projection: { summary: 1 } })
    const summary = (sorted?.summary?.trim() || replyLine(email.body) || email.subject).slice(0, 200)
    const reply = { emailId: email.id, subject: email.subject.slice(0, 200), summary, receivedAt: email.receivedAt.slice(0, 16), at }
    await col.updateMany({ _id: { $in: answers.map((w) => w._id) }, status: "waiting" }, { $set: { status: "replied", reply } })
    answers.forEach((w) => (w.status = "replied"))
    // A talk link answered by email: the conversation shows it too.
    const calls = [...new Set(answers.flatMap((w) => (w.callId ? [w.callId] : [])))]
    if (calls.length) await collections(db).outboundCalls.updateMany({ _id: { $in: calls }, sessionId: session._id }, { $set: { emailReply: reply, updatedAt: now } })
    if (await notice(db, session._id, { kind: "reply", key: email.id, title: `${who} replied`, body: summary, url: "/chat" }, now)) stats.replies++
  }
  return stats
}

/** "Priya Sharma" from `"Priya Sharma" <priya@acme.example>`; empty when there's only an address. */
function displayName(from: string): string {
  return from.replace(/<[^>]*>/, "").replace(/"/g, "").trim().replace(/\s+/g, " ").slice(0, 80)
}

/** The sweep: sessions with emails waiting for an answer, the longest unchecked first. */
export async function checkReplies(db: Db, opts: { now?: Date; deadline?: number } = {}): Promise<{ sessions: number; replies: number }> {
  const now = opts.now ?? new Date()
  const due = await collections(db)
    .awaitingReplies.aggregate<{ _id: string }>([
      { $match: { status: "waiting", $or: [{ checkedAt: { $exists: false } }, { checkedAt: { $lt: new Date(now.getTime() - CHECK_EVERY_MS) } }] } },
      { $group: { _id: "$sessionId", last: { $min: { $ifNull: ["$checkedAt", new Date(0)] } } } },
      { $sort: { last: 1 } },
      { $limit: SESSIONS_PER_SWEEP },
    ])
    .toArray()
  const stats = { sessions: 0, replies: 0 }
  for (const { _id } of due) {
    if (opts.deadline && Date.now() > opts.deadline) break
    const session = await collections(db).sessions.findOne({ _id, expiresAt: { $gt: now } })
    if (!session?.google) {
      await collections(db).awaitingReplies.updateMany({ sessionId: _id, status: "waiting" }, { $set: { status: "expired" } })
      continue
    }
    stats.sessions++
    stats.replies += (await checkSession(db, session, { now }).catch((err) => {
      console.error("[vaani] reply check failed for a session:", err instanceof Error ? err.message : err)
      return { replies: 0 }
    })).replies
  }
  return stats
}

/** Replies that came since a moment (the last morning call), newest first, once each: for the next call. */
export async function repliesSince(db: Db, sessionId: string, since: Date): Promise<{ name: string; subject: string; summary: string }[]> {
  const done = await collections(db).awaitingReplies.find({ sessionId, status: "replied", "reply.at": { $gt: since } }).sort({ "reply.at": -1 }).limit(10).toArray()
  const seen = new Set<string>()
  return done.flatMap((d) => (d.reply && !seen.has(d.reply.emailId) && seen.add(d.reply.emailId) ? [{ name: d.name, subject: d.subject, summary: d.reply.summary }] : [])).slice(0, 3)
}
