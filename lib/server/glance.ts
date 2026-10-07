// At a glance: what's next and what's due, in one sentence and as data, for Siri ("what's next?")
// and the home-screen widget. Read fresh, from the calendar and what Vaani keeps.

import type { Db } from "mongodb"
import { spokenTime } from "@/lib/calls/schedule"
import { collections } from "@/lib/db/mongo"
import type { SessionDoc } from "@/lib/db/schema"
import { isAllDay } from "@/lib/scheduling"
import { addMinutes, nowLocal } from "@/lib/time"
import { leadMinutes, ticketLine } from "@/lib/agent/tickets"
import { birthdaysFor } from "./birthdays"
import { promiseLine } from "./promises"
import { buildWorkspace } from "./workspace"

export interface Glance {
  next: { title: string; start: string; at: string; location?: string } | null
  meetingsLeft: number
  due: string[]
  todos: string[]
  trip: { title: string; start: string; line: string } | null
  birthdays: string[]
  /** All of it in a sentence or three, to be said. */
  say: string
}

const list = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`)

export async function glance(db: Db, session: SessionDoc, now = new Date()): Promise<Glance> {
  const tz = session.timeZone
  const local = nowLocal(tz, now)
  const today = local.slice(0, 10)
  const ws = buildWorkspace(session, tz)
  const [events, due, todos, trips, birthdays] = await Promise.all([
    ws.listEvents({ from: local, to: `${today}T23:59` }).catch(() => []),
    collections(db).promises.find({ sessionId: session._id, status: "open", due: { $lte: today } }).sort({ due: 1 }).limit(3).toArray(),
    collections(db).listItems.find({ sessionId: session._id, list: "to-do", done: false }).sort({ createdAt: 1 }).limit(5).toArray(),
    collections(db).trips.find({ sessionId: session._id, start: { $gt: local, $lte: addMinutes(local, 24 * 60) } }).sort({ start: 1 }).limit(1).toArray(),
    session.google ? birthdaysFor(db, session, 0, now).catch(() => []) : Promise.resolve([]),
  ])
  const timed = events.filter((e) => !isAllDay(e) && e.end > local).sort((a, b) => a.start.localeCompare(b.start))
  const first = timed.find((e) => e.start >= local) ?? timed[0]
  const next = first ? { title: first.title.slice(0, 80), start: first.start, at: spokenTime(first.start.slice(11, 16)), ...(first.location && { location: first.location.slice(0, 80) }) } : null
  const trip = trips[0] ? { title: trips[0].title, start: trips[0].start, line: ticketLine(trips[0]) } : null
  const parts = [
    next ? (next.start <= local ? `You're in ${next.title} now.` : `Next is ${next.title} at ${next.at}.`) : "Nothing else on your calendar today.",
    timed.length > 1 ? `${timed.length - 1} more after that.` : "",
    trip && addMinutes(trip.start, -leadMinutes(trips[0].kind)) <= addMinutes(local, 6 * 60) ? trip.line : "",
    due.length ? `Due: ${list(due.map((p) => promiseLine(p, today).replace(/^You: /, "").replace(/, (was )?due .*$/, "")))}.` : "",
    todos.length ? `${todos.length} thing${todos.length === 1 ? "" : "s"} on your to-do list.` : "",
    birthdays.length ? `It's ${list(birthdays.map((b) => b.name.split(" ")[0]))}'s birthday.` : "",
  ].filter(Boolean)
  return { next, meetingsLeft: timed.length, due: due.map((p) => promiseLine(p, today)), todos: todos.map((t) => t.text), trip, birthdays: birthdays.map((b) => b.name), say: parts.join(" ") }
}
