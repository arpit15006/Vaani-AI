// Repeating reminders for the user ("take my tablet at 9 pm every day", "drink water every 2 hours
// from 9 to 7", "gym on Mon, Wed and Fri at 7"). The iPhone schedules them itself (exact, with Done and
// Snooze); browsers get them from the every-minute scheduler. Not tasks for Vaani (those are routines).

import { randomBytes } from "node:crypto"
import type { Db } from "mongodb"
import { collections } from "@/lib/db/mongo"
import type { ReminderDoc } from "@/lib/db/schema"
import { SESSION_TTL_MS } from "@/lib/db/sessions"
import { nowLocal } from "@/lib/time"
import { notice } from "./notices"

const MAX_REMINDERS = 20
/** Times a day one reminder may go off (iOS keeps 64 notifications waiting in all). */
const MAX_TIMES = 12
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`

export type ReminderInput = { text: string; time?: string; days?: number[]; everyMinutes?: number; from?: string; to?: string }

/** The times of day it goes off: one, or every N minutes between two times. */
export function timesOf(r: Pick<ReminderDoc, "time" | "everyMinutes" | "from" | "to">): string[] {
  if (!r.everyMinutes) return r.time ? [r.time] : []
  const out: string[] = []
  for (let m = mins(r.from ?? "09:00"); m <= mins(r.to ?? "21:00") && out.length < MAX_TIMES; m += r.everyMinutes) out.push(hhmm(m))
  return out
}

/** "every day at 21:00", "Mon, Wed, Fri at 07:00", "every 2 hours, 09:00 to 19:00". */
export function describeReminder(r: Pick<ReminderDoc, "time" | "days" | "everyMinutes" | "from" | "to">): string {
  const days = !r.days.length || r.days.length === 7 ? "every day" : [...r.days].sort().join() === "1,2,3,4,5" ? "weekdays" : r.days.map((d) => DAYS[d]).join(", ")
  if (r.everyMinutes) {
    const every = r.everyMinutes % 60 === 0 ? `${r.everyMinutes / 60} hour${r.everyMinutes === 60 ? "" : "s"}` : `${r.everyMinutes} minutes`
    return `every ${every}, ${r.from} to ${r.to}${days === "every day" ? "" : `, ${days}`}`
  }
  return `${days} at ${r.time}`
}

/** The reminder, checked: a time (or an interval between two times), real days, not too many times. */
export function checkReminder(input: ReminderInput): Omit<ReminderDoc, "_id" | "sessionId" | "createdAt" | "expiresAt"> {
  const text = input.text.trim().replace(/\s+/g, " ").slice(0, 120)
  if (text.length < 2) throw new Error("What should I remind you of?")
  const days = [...new Set((input.days ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort()
  if (input.everyMinutes) {
    const every = Math.round(input.everyMinutes)
    if (every < 15 || every > 12 * 60) throw new Error("Every 15 minutes to every 12 hours, please.")
    const from = input.from && HHMM.test(input.from) ? input.from : "09:00"
    const to = input.to && HHMM.test(input.to) ? input.to : "21:00"
    if (mins(to) <= mins(from)) throw new Error("The last time should come after the first.")
    if ((mins(to) - mins(from)) / every + 1 > MAX_TIMES) throw new Error(`That's more than ${MAX_TIMES} times a day. Make it less often, or a shorter stretch.`)
    return { text, days, everyMinutes: every, from, to, enabled: true }
  }
  if (!input.time || !HHMM.test(input.time)) throw new Error("At what time?")
  return { text, days, time: input.time, enabled: true }
}

export async function addReminder(db: Db, sessionId: string, input: ReminderInput, now = new Date()): Promise<ReminderDoc> {
  const col = collections(db).reminders
  if ((await col.countDocuments({ sessionId, enabled: true })) >= MAX_REMINDERS) throw new Error("That's a lot of reminders. Cancel one first.")
  const doc: ReminderDoc = { _id: `rm_${randomBytes(6).toString("hex")}`, sessionId, ...checkReminder(input), createdAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) }
  await col.insertOne(doc)
  return doc
}

export const listReminders = (db: Db, sessionId: string) => collections(db).reminders.find({ sessionId, enabled: true }).sort({ createdAt: 1 }).toArray()

export async function cancelReminder(db: Db, sessionId: string, id: string): Promise<boolean> {
  return (await collections(db).reminders.updateOne({ _id: id, sessionId, enabled: true }, { $set: { enabled: false } })).modifiedCount === 1
}

/**
 * The every-minute sweep, for browsers (the iPhone schedules its own): each reminder whose time is
 * now (or came in the last two minutes, a late run) on one of its days, once.
 */
export async function runReminders(db: Db, now = new Date()): Promise<number> {
  const web = await collections(db).pushSubs.distinct("sessionId", { expiresAt: { $gt: now } })
  if (!web.length) return 0
  let sent = 0
  for (const r of await collections(db).reminders.find({ enabled: true, sessionId: { $in: web } }).limit(500).toArray()) {
    const s = await collections(db).sessions.findOne({ _id: r.sessionId }, { projection: { timeZone: 1 } })
    if (!s) continue
    const local = nowLocal(s.timeZone, now)
    const day = new Date(`${local.slice(0, 10)}T12:00:00Z`).getUTCDay()
    if (r.days.length && !r.days.includes(day)) continue
    const m = mins(local.slice(11, 16))
    const due = timesOf(r).find((t) => m - mins(t) >= 0 && m - mins(t) <= 2)
    if (!due) continue
    if (await notice(db, r.sessionId, { kind: "reminder", key: `${r._id}:${local.slice(0, 10)}:${due}`, title: "Reminder", body: r.text, url: "/chat" }, now)) sent++
  }
  return sent
}

export const publicReminder = (r: ReminderDoc) => ({ id: r._id, text: r.text, days: r.days, time: r.time ?? null, everyMinutes: r.everyMinutes ?? null, from: r.from ?? null, to: r.to ?? null, times: timesOf(r), when: describeReminder(r) })
