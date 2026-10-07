// Promises: who said they'd do what, by when. They come from the user ("I promised Rahul the deck by
// Friday"), from what people say to Vaani in conversations ("He'll test it tonight"), and from emails
// triage reads. On the day, the user is reminded of theirs; someone else's that's overdue gets a nudge
// ready for the user's OK. The morning call mentions what's due.

import { randomBytes } from "node:crypto"
import type { Db } from "mongodb"
import { collections } from "@/lib/db/mongo"
import type { PromiseDoc, SessionDoc } from "@/lib/db/schema"
import { SESSION_TTL_MS } from "@/lib/db/sessions"
import { spokenDue } from "@/lib/promises"
import { addMinutes, nowLocal } from "@/lib/time"
import { firstName } from "@/lib/voice/outbound-rules"
import { billDue, billWhat, deliveryToday, isPaidNotice, isRenewal, looksLikeBill, renewalWhat, senderName } from "@/lib/bills"
import { senderAddress } from "@/lib/agent/triage"
import type { Workspace } from "@/lib/workspace/types"
import { notice } from "./notices"
import { buildWorkspace } from "./workspace"
import { propose } from "./proposals"

/** Promises kept per user (the oldest done ones go first). */
const MAX_OPEN = 50
/** Reminders and nudges are only sent in waking hours. */
const QUIET = { from: 8, to: 21 }

const clean = (s: string) => s.trim().replace(/\s+/g, " ")

/** Notes a promise, once: the same thing from the same side, still open, isn't noted twice. */
export async function addPromise(
  db: Db,
  session: SessionDoc,
  p: { who: "me" | "them"; what: string; due?: string; person?: { name: string; email?: string; phone?: string }; source: PromiseDoc["source"]; sourceRef?: string; kind?: PromiseDoc["kind"] },
  now = new Date(),
): Promise<PromiseDoc> {
  const col = collections(db).promises
  const what = clean(p.what).replace(/[.\s]+$/, "").slice(0, 200)
  if (what.length < 3) throw new Error("What was promised?")
  const due = p.due && /^\d{4}-\d{2}-\d{2}$/.test(p.due) ? p.due : undefined
  // The same email or conversation noted twice (triage and the bill scan both read it): once.
  const fromSame = p.sourceRef ? await col.findOne({ sessionId: session._id, sourceRef: p.sourceRef, who: p.who }) : null
  if (fromSame) return fromSame
  const same = await col.findOne({ sessionId: session._id, who: p.who, status: "open", what: { $regex: `^${what.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } })
  if (same) {
    // Said again with a day: the day is kept.
    if (due && same.due !== due) await col.updateOne({ _id: same._id }, { $set: { due, updatedAt: now } })
    return { ...same, ...(due && { due }) }
  }
  if ((await col.countDocuments({ sessionId: session._id, status: "open" })) >= MAX_OPEN) throw new Error("That's a lot of open promises. Mark some done first.")
  const doc: PromiseDoc = {
    _id: `pr_${randomBytes(6).toString("hex")}`,
    sessionId: session._id,
    ...(session.google?.sub && { account: session.google.sub }),
    who: p.who,
    ...(p.person?.name && { person: { name: clean(p.person.name).slice(0, 80), ...(p.person.email && { email: p.person.email.toLowerCase() }), ...(p.person.phone && { phone: p.person.phone }) } }),
    what,
    ...(due && { due }),
    source: p.source,
    ...(p.kind && { kind: p.kind }),
    ...(p.sourceRef && { sourceRef: p.sourceRef }),
    status: "open",
    createdAt: now,
    updatedAt: now,
    expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
  }
  await col.insertOne(doc)
  return doc
}

/** Open promises (soonest due first, undated last), then the latest done ones. */
export async function listPromises(db: Db, sessionId: string, opts: { who?: "me" | "them"; includeDone?: boolean } = {}): Promise<PromiseDoc[]> {
  const col = collections(db).promises
  const open = await col.find({ sessionId, status: "open", ...(opts.who && { who: opts.who }) }).limit(MAX_OPEN).toArray()
  open.sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.createdAt.getTime() - b.createdAt.getTime())
  if (!opts.includeDone) return open
  const done = await col.find({ sessionId, status: { $in: ["done", "dropped"] }, ...(opts.who && { who: opts.who }) }).sort({ updatedAt: -1 }).limit(10).toArray()
  return [...open, ...done]
}

/** Done, dropped, or open again. Only the user's own. */
export async function setPromise(db: Db, sessionId: string, id: string, status: PromiseDoc["status"], now = new Date()): Promise<PromiseDoc | null> {
  return collections(db).promises.findOneAndUpdate({ _id: id, sessionId }, { $set: { status, updatedAt: now } }, { returnDocument: "after" })
}

/** "Rahul: send the deck, due Friday" as said to the user. */
export function promiseLine(p: PromiseDoc, today: string): string {
  const who = p.who === "me" ? "You" : p.person ? firstName(p.person.name) : "Someone"
  const to = p.who === "me" && p.person && p.kind !== "bill" ? ` (for ${firstName(p.person.name)})` : ""
  const when = p.due ? (p.due < today ? `, was due ${spokenDue(p.due, today)}` : `, due ${spokenDue(p.due, today)}`) : ""
  return `${who}: ${p.what}${to}${when}`
}

/** For the morning call: the user's due today or overdue, and others' overdue. At most three. */
export async function promisesForCall(db: Db, sessionId: string, today: string): Promise<{ who: "me" | "them"; line: string }[]> {
  // Bills a day early: there's still time to pay.
  const due = await collections(db).promises.find({ sessionId, status: "open", $or: [{ due: { $lte: today } }, { kind: "bill", due: addMinutes(`${today}T00:00`, 24 * 60).slice(0, 10) }] }).sort({ due: 1 }).limit(3).toArray()
  return due.map((p) => ({ who: p.who, line: promiseLine(p, today) }))
}

/**
 * The sweep: on the day, the user hears about their own promises (once that day, and once more if it
 * slips); someone else's that's overdue gets one nudge waiting for the user's OK (a talk link asking
 * how it's going), or a notice when there's no way to reach them. Only in waking hours.
 */
export async function runPromises(db: Db, opts: { now?: Date; deadline?: number } = {}): Promise<{ reminded: number; nudges: number }> {
  const now = opts.now ?? new Date()
  const stats = { reminded: 0, nudges: 0 }
  // Dates are local to each user: anything due up to tomorrow (UTC) may be due today somewhere.
  // Bills a day early, so tomorrow's too.
  const horizon = addMinutes(`${nowLocal("Pacific/Kiritimati", now).slice(0, 10)}T00:00`, 24 * 60).slice(0, 10)
  const sessions = await collections(db).promises.distinct("sessionId", { status: "open", due: { $lte: horizon } })
  for (const sessionId of sessions.slice(0, 30)) {
    if (opts.deadline && Date.now() > opts.deadline) break
    const session = await collections(db).sessions.findOne({ _id: sessionId, expiresAt: { $gt: now } })
    if (!session) continue
    const local = nowLocal(session.timeZone, now)
    const hour = Number(local.slice(11, 13))
    if (hour < QUIET.from || hour >= QUIET.to) continue
    const today = local.slice(0, 10)
    const tomorrow = addMinutes(`${today}T00:00`, 24 * 60).slice(0, 10)
    const due = await collections(db).promises.find({ sessionId, status: "open", $or: [{ due: { $lte: today } }, { kind: "bill", due: tomorrow }] }).limit(20).toArray()
    for (const p of due) {
      const line = promiseLine(p, today)
      if (p.who === "me" && p.due === tomorrow) {
        if (await notice(db, sessionId, { kind: "promise", key: `${p._id}:soon`, title: "Due tomorrow", body: line.replace(/^You: /, ""), url: "/chat" }, now)) stats.reminded++
        continue
      }
      if (p.who === "me") {
        const late = p.due! < today
        if (await notice(db, sessionId, { kind: "promise", key: `${p._id}:${late ? "late" : "due"}`, title: late ? "You said you'd do this" : "Due today", body: line.replace(/^You: /, ""), url: "/chat" }, now)) stats.reminded++
        continue
      }
      if (p.due! >= today || p.nudgeProposalId) continue
      const who = p.person ? firstName(p.person.name) : "They"
      let nudged = false
      if (session.google && p.person && (p.person.email || p.person.phone)) {
        try {
          const user = firstName(session.google.name?.trim() || "the user")
          const proposal = await propose(db, session, {
            source: "promise",
            sourceLabel: `${who}'s promise`,
            tool: "call_contact",
            input: {
              name: p.person.name,
              ...(p.person.email && { email: p.person.email }),
              ...(p.person.phone && { phone: p.person.phone }),
              channels: [p.person.email ? "email" : "whatsapp"],
              purpose: "ask",
              message: `${user} asked me to check on something you said you'd do: ${p.what.replace(/[.]+$/, "")}. It was due ${spokenDue(p.due!, today)}. How's it going?`,
            },
            notify: false,
          })
          await collections(db).promises.updateOne({ _id: p._id }, { $set: { nudgeProposalId: proposal._id, updatedAt: now } })
          nudged = true
          stats.nudges++
        } catch (err) {
          console.warn("[vaani] promise nudge not set up:", err instanceof Error ? err.message : err)
        }
      }
      await notice(db, sessionId, { kind: "promise", key: `${p._id}:late`, title: `${who}'s promise is overdue`, body: nudged ? `${line.replace(/^[^:]+: /, "")}. A nudge is ready for your OK.` : line.replace(/^[^:]+: /, ""), url: nudged ? "/chat?review=1" : "/chat" }, now)
    }
  }
  return stats
}

export const publicPromise = (p: PromiseDoc) => ({
  id: p._id,
  who: p.who,
  person: p.person?.name ?? null,
  what: p.what,
  due: p.due ?? null,
  source: p.source,
  status: p.status,
  nudgeWaiting: Boolean(p.nudgeProposalId),
  bill: p.kind === "bill",
  createdAt: p.createdAt.toISOString(),
})

// ---- Bills and deadlines in email ----

/** How often each user's inbox is looked through for bills. */
const BILL_SCAN_EVERY_MS = 2 * 60 * 60_000
/** Emails read in full per scan (only the ones that look like bills). */
const BILLS_READ_PER_SCAN = 6

/**
 * One user's inbox, last three days, every tab (bills land in Updates): a bill or deadline with a
 * day becomes their promise ("Pay the HDFC Bank bill (₹4,200)"), reminded the day before and on the
 * day; a "payment received" from the same sender settles it. By code, no model. Each email once.
 */
export async function scanBills(db: Db, session: SessionDoc, workspace: Workspace, now = new Date()): Promise<{ bills: number; paid: number; deliveries: number }> {
  const stats = { bills: 0, paid: 0, deliveries: 0 }
  const today = nowLocal(session.timeZone, now).slice(0, 10)
  const found = await workspace.listEmails({ query: 'newer_than:3d (bill OR statement OR invoice OR "due date" OR "payment due" OR "last date" OR deadline OR premium OR EMI OR "payment received" OR "thank you for your payment" OR renew OR renewal OR subscription OR "out for delivery" OR "arriving today")', limit: 20 })
  let read = 0
  for (const e of found.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))) {
    // Seen before by a scan: never twice (the unique key makes it exactly-once).
    try {
      await collections(db).pushLog.insertOne({ _id: `${session._id}:bill:${e.id}`, expiresAt: new Date(now.getTime() + 10 * 24 * 60 * 60_000) })
    } catch {
      continue
    }
    const from = senderAddress(e.from)
    if (isPaidNotice(e.subject, e.body)) {
      if (from) {
        const r = await collections(db).promises.updateMany({ sessionId: session._id, kind: "bill", status: "open", "person.email": from }, { $set: { status: "done", updatedAt: now } })
        stats.paid += r.modifiedCount
      }
      continue
    }
    // A parcel today: told once (no reminder to keep).
    if (deliveryToday(e.subject, e.body) && e.receivedAt.slice(0, 10) === today) {
      await notice(db, session._id, { kind: "delivery", key: e.id, title: `Your ${senderName(e.from)} parcel arrives today`, body: e.subject.slice(0, 140), url: "/chat" }, now)
      stats.deliveries++
      continue
    }
    const renewal = isRenewal(e.subject, e.body)
    if ((!renewal && !looksLikeBill(e.subject, e.body)) || read >= BILLS_READ_PER_SCAN) continue
    read++
    const full = await workspace.readEmail(e.id).catch(() => e)
    const text = `${full.subject}\n${full.body}`
    const due = billDue(text, e.receivedAt.slice(0, 10))
    // No day named (nothing to remind on), or already past: left out.
    if (!due || due < today) continue
    await addPromise(db, session, { who: "me", kind: "bill", what: renewal ? renewalWhat(e.from, full.subject, full.body) : billWhat(e.from, full.subject, full.body), due, person: { name: senderName(e.from), ...(from && { email: from }) }, source: "email", sourceRef: e.id }, now)
    stats.bills++
  }
  return stats
}

/** The sweep: connected users not scanned for a while, a few per run. */
export async function runBillScans(db: Db, opts: { now?: Date; deadline?: number } = {}): Promise<{ sessions: number; bills: number }> {
  const now = opts.now ?? new Date()
  const due = await collections(db).sessions.find({ google: { $exists: true }, expiresAt: { $gt: now }, $or: [{ billScanAt: { $exists: false } }, { billScanAt: { $lt: new Date(now.getTime() - BILL_SCAN_EVERY_MS) } }] }).limit(5).toArray()
  const stats = { sessions: 0, bills: 0 }
  for (const s of due) {
    if (opts.deadline && Date.now() > opts.deadline) break
    await collections(db).sessions.updateOne({ _id: s._id }, { $set: { billScanAt: now } })
    stats.sessions++
    stats.bills += (await scanBills(db, s, buildWorkspace(s, s.timeZone), now).catch((err) => {
      console.warn("[vaani] bill scan failed:", err instanceof Error ? err.message : err)
      return { bills: 0 }
    })).bills
  }
  return stats
}
