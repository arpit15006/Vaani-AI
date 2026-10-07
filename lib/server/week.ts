// "Plan my week": the week ahead read by code (meetings and how full each day is, free blocks,
// what's due, trips, birthdays), the crowded days flagged, and prep time suggested before each
// deadline, as ready-made calendar blocks the model can put on one card for the user's OK.

import type { Db } from "mongodb"
import { collections } from "@/lib/db/mongo"
import type { SessionDoc } from "@/lib/db/schema"
import { findFreeSlots, isAllDay } from "@/lib/scheduling"
import { addMinutes, minutesBetween, nowLocal } from "@/lib/time"
import type { CalendarEvent } from "@/lib/workspace/types"
import { birthdaysFor } from "./birthdays"
import { notice } from "./notices"
import { buildWorkspace } from "./workspace"

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const nextDay = (d: string) => addMinutes(`${d}T00:00`, 24 * 60).slice(0, 10)

export interface DayPlan {
  date: string
  day: string
  meetings: number
  meetingHours: number
  /** Free blocks of an hour or more in working hours. */
  free: string[]
  due: string[]
  trips: string[]
  birthdays: string[]
  crowded: boolean
}

export interface WeekPlan {
  days: DayPlan[]
  /** Calendar blocks to prepare for what's due (create_event inputs, for one approval). */
  suggestions: { why: string; block: { title: string; date: string; startTime: string; durationMinutes: number } }[]
  notes: string[]
}

/** The week (today and the next six days), from the calendar and what Vaani keeps. */
export function planWeek(input: { from: string; now: string; events: CalendarEvent[]; due: { what: string; due: string; who: "me" | "them" }[]; trips: { title: string; start: string }[]; birthdays: { name: string; date: string }[] }): WeekPlan {
  const days: DayPlan[] = []
  let d = input.from
  for (let i = 0; i < 7; i++, d = nextDay(d)) {
    const timed = input.events.filter((e) => e.start.slice(0, 10) === d && !isAllDay(e))
    const minutes = timed.reduce((n, e) => n + Math.max(0, minutesBetween(e.start, e.end)), 0)
    const free = findFreeSlots(timed, { fromDate: d, toDate: d, durationMinutes: 60, dayStart: "09:00", dayEnd: "18:00", now: input.now, max: 4, perDay: 4 }).map((s) => `${s.start.slice(11, 16)}-${s.end.slice(11, 16)}`)
    days.push({
      date: d,
      day: DAYS[new Date(`${d}T12:00:00Z`).getUTCDay()],
      meetings: timed.length,
      meetingHours: Math.round((minutes / 60) * 10) / 10,
      free,
      due: input.due.filter((x) => x.due === d).map((x) => `${x.who === "me" ? "You" : "Them"}: ${x.what}`),
      trips: input.trips.filter((t) => t.start.slice(0, 10) === d).map((t) => `${t.title} at ${t.start.slice(11, 16)}`),
      birthdays: input.birthdays.filter((b) => b.date === d).map((b) => b.name),
      crowded: minutes >= 6 * 60 || timed.length >= 6,
    })
  }
  // Prep time: an hour on a free working day before each of the user's own deadlines (not the day itself if it can be avoided).
  const suggestions: WeekPlan["suggestions"] = []
  const taken: CalendarEvent[] = [...input.events]
  for (const x of input.due.filter((x) => x.who === "me").sort((a, b) => a.due.localeCompare(b.due)).slice(0, 4)) {
    const before = days.filter((day) => day.date < x.due && !day.crowded).map((day) => day.date)
    const candidates = before.length ? before.reverse() : [x.due]
    for (const date of candidates) {
      const slot = findFreeSlots(taken.filter((e) => !isAllDay(e)), { fromDate: date, toDate: date, durationMinutes: 60, dayStart: "09:00", dayEnd: "18:00", now: input.now, max: 1, perDay: 1 })[0]
      if (!slot) continue
      suggestions.push({ why: `Time to do "${x.what}" before it's due ${DAYS[new Date(`${x.due}T12:00:00Z`).getUTCDay()]}`, block: { title: `Prep: ${x.what}`.slice(0, 120), date, startTime: slot.start.slice(11, 16), durationMinutes: 60 } })
      taken.push({ id: `prep-${suggestions.length}`, title: "prep", start: slot.start, end: slot.end })
      break
    }
  }
  const notes = [
    ...days.filter((x) => x.crowded).map((x) => `${x.day} is crowded (${x.meetings} meetings, ${x.meetingHours} hours): worth moving something?`),
    ...days.filter((x) => x.due.length && !x.free.length).map((x) => `Things are due ${x.day} with no free hour that day.`),
  ]
  return { days, suggestions, notes }
}

export async function weekFor(db: Db, session: SessionDoc, now = new Date()): Promise<WeekPlan> {
  const local = nowLocal(session.timeZone, now)
  const from = local.slice(0, 10)
  const to = addMinutes(`${from}T00:00`, 6 * 24 * 60).slice(0, 10)
  const ws = buildWorkspace(session, session.timeZone)
  const [events, promises, todos, trips, birthdays] = await Promise.all([
    ws.listEvents({ from: `${from}T00:00`, to: `${to}T23:59` }).catch(() => []),
    collections(db).promises.find({ sessionId: session._id, status: "open", due: { $gte: from, $lte: to } }).toArray(),
    collections(db).listItems.find({ sessionId: session._id, done: false, due: { $gte: from, $lte: to } }).toArray(),
    collections(db).trips.find({ sessionId: session._id, start: { $gte: `${from}T00:00`, $lte: `${to}T23:59` } }).toArray(),
    session.google ? birthdaysFor(db, session, 7, now).catch(() => []) : Promise.resolve([]),
  ])
  return planWeek({
    from,
    now: local,
    events,
    due: [...promises.map((p) => ({ what: p.what, due: p.due!, who: p.who })), ...todos.map((t) => ({ what: t.text, due: t.due!, who: "me" as const }))],
    trips: trips.map((t) => ({ title: t.title, start: t.start })),
    birthdays: birthdays.map((b) => ({ name: b.name, date: b.date })),
  })
}

/** Sunday 6 to 6:30 pm, for browsers: "Plan your week?" once. (The iPhone schedules its own.) */
export async function runWeekNudges(db: Db, opts: { now?: Date } = {}): Promise<number> {
  const now = opts.now ?? new Date()
  let sent = 0
  for (const sessionId of (await collections(db).pushSubs.distinct("sessionId", { expiresAt: { $gt: now } })).slice(0, 50)) {
    const s = await collections(db).sessions.findOne({ _id: sessionId }, { projection: { timeZone: 1 } })
    if (!s) continue
    const local = nowLocal(s.timeZone, now)
    if (new Date(`${local.slice(0, 10)}T12:00:00Z`).getUTCDay() !== 0 || local.slice(11, 16) < "18:00" || local.slice(11, 16) >= "18:30") continue
    if (await notice(db, sessionId, { kind: "plan", key: local.slice(0, 10), title: "Plan your week?", body: "A minute on the week ahead: busy days, what's due, and time to get it done.", url: "/chat?ask=plan" }, now)) sent++
  }
  return sent
}
