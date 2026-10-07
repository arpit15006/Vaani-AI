// Trips and shows from email: a booking becomes a calendar entry for the user's OK (unless one is
// already there: Gmail often adds flights itself), a reminder with the PNR and seat before it leaves,
// and a line on the morning call. Each email is read once, and only if it looks like a booking.

import type { LanguageModel } from "ai"
import type { Db } from "mongodb"
import { getModel } from "@/lib/agent/model"
import { leadMinutes, looksLikeTicket, readTicket, takeList, ticketLine, type Ticket } from "@/lib/agent/tickets"
import { collections } from "@/lib/db/mongo"
import type { SessionDoc, TripDoc } from "@/lib/db/schema"
import { addMinutes, localToInstant, minutesBetween, nowLocal } from "@/lib/time"
import type { Workspace } from "@/lib/workspace/types"
import { notice } from "./notices"
import { propose } from "./proposals"
import { backgroundBudget } from "./routines"
import { buildWorkspace } from "./workspace"

const SCAN_EVERY_MS = 6 * 60 * 60_000
/** Booking emails read per scan (one model call each). */
const READ_PER_SCAN = 3

const words = (s: string) => new Set((s.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter((w) => !["the", "and", "for", "from", "your", "flight", "train", "trip"].includes(w)))

/** Already in the calendar: something starting within half an hour of it that shares a word or the PNR. */
async function alreadyThere(ws: Workspace, t: Ticket): Promise<boolean> {
  const events = await ws.listEvents({ from: addMinutes(t.start, -30), to: addMinutes(t.start, 30) }).catch(() => [])
  const mine = words(`${t.title} ${t.reference ?? ""} ${t.place ?? ""}`)
  return events.some((e) => Math.abs(minutesBetween(e.start, t.start)) <= 30 && [...words(`${e.title} ${e.location ?? ""}`)].some((w) => mine.has(w)))
}

/**
 * One user's inbox, last week: booking emails read (a few per scan), each kept as a trip, and a
 * calendar entry offered for the user's OK when the calendar doesn't have it yet.
 */
export async function scanTrips(db: Db, session: SessionDoc, ws: Workspace, opts: { model?: LanguageModel; now?: Date } = {}): Promise<{ trips: number }> {
  const now = opts.now ?? new Date()
  const local = nowLocal(session.timeZone, now)
  const found = await ws.listEmails({ query: 'newer_than:7d (PNR OR "e-ticket" OR "boarding pass" OR "booking confirmed" OR "booking id" OR itinerary OR "your ticket" OR "show time")', limit: 10 })
  let read = 0
  let trips = 0
  for (const e of found) {
    if (read >= READ_PER_SCAN) break
    if (!looksLikeTicket(e.subject, e.body)) continue
    if (await collections(db).trips.findOne({ _id: `${session._id}:${e.id}` })) continue
    // Each email once, even when the model can't read it.
    try {
      await collections(db).pushLog.insertOne({ _id: `${session._id}:ticket:${e.id}`, expiresAt: new Date(now.getTime() + 14 * 86_400_000) })
    } catch {
      continue
    }
    if (!(await backgroundBudget(db, session._id))) break
    read++
    const full = await ws.readEmail(e.id).catch(() => e)
    const model = opts.model ?? getModel({ privateData: Boolean(session.google), route: "light", background: true })
    const t = await readTicket(model, full, local).catch((err) => {
      console.warn("[vaani] ticket not read:", err instanceof Error ? err.message : err)
      return null
    })
    if (!t) continue
    const doc: TripDoc = { _id: `${session._id}:${e.id}`, sessionId: session._id, emailId: e.id, ...t, createdAt: now, expiresAt: new Date(localToInstant(t.end ?? t.start, session.timeZone).getTime() + 2 * 86_400_000) }
    await collections(db).trips.insertOne(doc)
    trips++
    if (await alreadyThere(ws, t)) continue
    const p = await propose(db, session, {
      source: "tickets",
      sourceLabel: "From your tickets",
      tool: "create_event",
      input: {
        title: t.title,
        date: t.start.slice(0, 10),
        startTime: t.start.slice(11, 16),
        durationMinutes: t.end ? Math.min(24 * 60, Math.max(15, minutesBetween(t.start, t.end))) : t.kind === "movie" ? 180 : 120,
        ...(t.place && { location: t.place }),
        meet: false,
      },
      notify: false,
    }).catch(() => null)
    if (p) {
      await collections(db).trips.updateOne({ _id: doc._id }, { $set: { proposalId: p._id } })
      await notice(db, session._id, { kind: "travel", key: `${e.id}:found`, title: `Found: ${t.title}`, body: `${ticketLine(t)} Add it to your calendar? It's waiting for your OK.`, url: "/chat?review=1" }, now)
    }
  }
  return { trips }
}

/** The sweep: connected users not scanned for a while. */
export async function runTripScans(db: Db, opts: { now?: Date; deadline?: number; model?: LanguageModel } = {}): Promise<{ sessions: number; trips: number }> {
  const now = opts.now ?? new Date()
  const stats = { sessions: 0, trips: 0 }
  const due = await collections(db).sessions.find({ google: { $exists: true }, expiresAt: { $gt: now }, $or: [{ tripScanAt: { $exists: false } }, { tripScanAt: { $lt: new Date(now.getTime() - SCAN_EVERY_MS) } }] }).limit(5).toArray()
  for (const s of due) {
    if (opts.deadline && Date.now() > opts.deadline) break
    await collections(db).sessions.updateOne({ _id: s._id }, { $set: { tripScanAt: now } })
    stats.sessions++
    stats.trips += (await scanTrips(db, s, buildWorkspace(s, s.timeZone), { model: opts.model, now }).catch((err) => {
      console.warn("[vaani] ticket scan failed:", err instanceof Error ? err.message : err)
      return { trips: 0 }
    })).trips
  }
  return stats
}

/** Before each trip leaves (3 h for a flight, 90 min for a train, an hour otherwise): the reminder with PNR and seat. */
export async function runTripReminders(db: Db, opts: { now?: Date } = {}): Promise<number> {
  const now = opts.now ?? new Date()
  let sent = 0
  const upcoming = await collections(db).trips.find({ expiresAt: { $gt: now } }).limit(200).toArray()
  const sessions = new Map<string, SessionDoc | null>()
  for (const t of upcoming) {
    if (!sessions.has(t.sessionId)) sessions.set(t.sessionId, await collections(db).sessions.findOne({ _id: t.sessionId }))
    const s = sessions.get(t.sessionId)
    if (!s) continue
    const local = nowLocal(s.timeZone, now)
    const remindAt = addMinutes(t.start, -leadMinutes(t.kind))
    // Due, not yet left (a sweep that's late still reminds, until it leaves).
    if (local < remindAt || local >= t.start) continue
    if (await notice(db, t.sessionId, { kind: "travel", key: `${t._id}:remind`, title: t.kind === "flight" ? "Time to leave for the airport" : t.kind === "train" ? "Your train is coming up" : `${t.title} soon`, body: [ticketLine(t), takeList(t.kind)].filter(Boolean).join(" "), url: "/chat" }, now)) sent++
  }
  return sent
}

/** Trips coming up (for the apps, the model, and the iPhone's own reminders). */
export async function upcomingTrips(db: Db, session: SessionDoc, now = new Date()): Promise<TripDoc[]> {
  const local = nowLocal(session.timeZone, now)
  return collections(db).trips.find({ sessionId: session._id, start: { $gt: local } }).sort({ start: 1 }).limit(10).toArray()
}

/** For the morning call: today's, said with the PNR. */
export async function tripsForCall(db: Db, sessionId: string, day: string): Promise<string[]> {
  const today = await collections(db).trips.find({ sessionId, start: { $gte: `${day}T00:00`, $lte: `${day}T23:59` } }).sort({ start: 1 }).limit(3).toArray()
  return today.map((t) => ticketLine(t))
}

export const publicTrip = (t: TripDoc) => ({ id: t._id.split(":").pop(), kind: t.kind, title: t.title, start: t.start, end: t.end ?? null, place: t.place ?? null, reference: t.reference ?? null, seat: t.seat ?? null, line: ticketLine(t), take: takeList(t.kind), remindAt: addMinutes(t.start, -leadMinutes(t.kind)) })
