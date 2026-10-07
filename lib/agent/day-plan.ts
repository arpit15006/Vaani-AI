// "I'm sick today, move everything": the plan for a day that changed, worked out by code. Each
// meeting still ahead that day (or in the part of it asked about) gets a new time in the days asked
// for (working hours, its own length, nothing double-booked), or is cancelled. The user approves the
// whole plan on one card; the same plan (cached) is what runs.

import { findConflicts, isAllDay } from "@/lib/scheduling"
import { addMinutes, minutesBetween, nowLocal } from "@/lib/time"
import type { CalendarEvent, Workspace } from "@/lib/workspace/types"

export type DayChangeInput = {
  date: string
  action: "move" | "cancel"
  /** Only meetings starting in this part of the day ("clear my afternoon"). */
  fromTime?: string
  untilTime?: string
  /** The days to move them to; by default the next three working days. */
  moveFrom?: string
  moveTo?: string
  /** Said to the guests ("I'm unwell"). */
  reason?: string
  tellGuests?: boolean
}

export interface DayPlanItem {
  id: string
  title: string
  start: string
  end: string
  /** Guests other than the user. */
  guests: string[]
  /** Google emails these guests itself (Vaani invited them). */
  invited: boolean
  to?: { start: string; end: string }
  /** Why it can't be moved ("no free time…"). */
  problem?: string
}

export interface DayPlan {
  date: string
  action: "move" | "cancel"
  items: DayPlanItem[]
  /** The days looked in for new times. */
  days?: { from: string; to: string }
}

/** At most this many meetings in one go (a whole day, realistically). */
const MAX_ITEMS = 12
const WORK_FROM = "09:00"
const WORK_UNTIL = "18:00"

const nextDay = (d: string) => addMinutes(`${d}T00:00`, 24 * 60).slice(0, 10)
const weekend = (d: string) => [0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay())
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const short = (local: string) => `${DAYS[new Date(`${local.slice(0, 10)}T12:00:00Z`).getUTCDay()]} ${local.slice(0, 10)} ${local.slice(11, 16)}`

/** The days to look in: as asked, else the next three working days after the day. */
export function targetDays(input: DayChangeInput): { from: string; to: string } {
  if (input.moveFrom) return { from: input.moveFrom, to: input.moveTo && input.moveTo >= input.moveFrom ? input.moveTo : input.moveFrom }
  let from = nextDay(input.date)
  while (weekend(from)) from = nextDay(from)
  let to = from
  for (let n = 1; n < 3; ) {
    to = nextDay(to)
    if (!weekend(to)) n++
  }
  return { from, to }
}

/**
 * The plan, from the events of the day and of the days to move to. `now` (local): meetings already
 * over aren't touched, and nothing is moved into the past. Meetings are placed in order, each at the
 * same time of day if that's free on a target day, else at the first free time that fits.
 */
export function planDayChange(events: CalendarEvent[], input: DayChangeInput, opts: { now: string; owner: string }): DayPlan {
  const owner = opts.owner.toLowerCase()
  const affected = events
    .filter((e) => e.start.slice(0, 10) === input.date && !isAllDay(e) && e.end > opts.now)
    .filter((e) => (!input.fromTime || e.start.slice(11, 16) >= input.fromTime) && (!input.untilTime || e.start.slice(11, 16) < input.untilTime))
    .sort((a, b) => a.start.localeCompare(b.start))
    .slice(0, MAX_ITEMS)
  const item = (e: CalendarEvent): DayPlanItem => ({
    id: e.id,
    title: e.title.slice(0, 120),
    start: e.start,
    end: e.end,
    guests: (e.attendees ?? []).map((a) => a.trim().toLowerCase()).filter((a) => a && a !== owner),
    invited: Boolean(e.invited),
  })
  if (input.action === "cancel") return { date: input.date, action: "cancel", items: affected.map(item) }

  const days = targetDays(input)
  const ids = new Set(affected.map((e) => e.id))
  // Busy: everything else in those days, plus each new time as it's placed.
  const busy: CalendarEvent[] = events.filter((e) => !ids.has(e.id) && !isAllDay(e))
  const items: DayPlanItem[] = []
  for (const e of affected) {
    const length = Math.max(5, minutesBetween(e.start, e.end))
    const out = item(e)
    let found: { start: string; end: string } | undefined
    const clear = (start: string) => {
      const end = addMinutes(start, length)
      return start > opts.now && start.slice(11, 16) >= WORK_FROM && end.slice(11, 16) <= WORK_UNTIL && end.slice(0, 10) === start.slice(0, 10) && findConflicts(busy, start, end).length === 0
    }
    for (let d = days.from; d <= days.to && !found; d = nextDay(d)) {
      if (weekend(d) && !input.moveFrom) continue
      // The same time of day first: people keep their routine.
      const same = `${d}T${e.start.slice(11, 16)}`
      if (clear(same)) found = { start: same, end: addMinutes(same, length) }
    }
    for (let d = days.from; d <= days.to && !found; d = nextDay(d)) {
      if (weekend(d) && !input.moveFrom) continue
      for (let t = `${d}T${WORK_FROM}`; t.slice(0, 10) === d && !found; t = addMinutes(t, 15)) if (clear(t)) found = { start: t, end: addMinutes(t, length) }
    }
    if (found) {
      out.to = found
      busy.push({ id: `planned-${e.id}`, title: e.title, start: found.start, end: found.end })
    } else out.problem = `No free time for it between ${days.from} and ${days.to}`
    items.push(out)
  }
  return { date: input.date, action: "move", items, days }
}

/** The plan in one line each, for the approval card. */
export function planLines(plan: DayPlan): string {
  if (!plan.items.length) return "Nothing left on that day"
  return plan.items
    .map((i) => `"${i.title}" at ${i.start.slice(11, 16)} → ${plan.action === "cancel" ? "cancelled" : i.to ? short(i.to.start) : `stays (${i.problem?.toLowerCase()})`}${i.guests.length ? `, telling ${i.guests.length === 1 ? i.guests[0] : `${i.guests.length} guests`}` : ""}`)
    .join("; ")
}

/** Reads the calendar and plans: the day itself, and the days to move to. */
export async function computeDayPlan(workspace: Workspace, input: DayChangeInput, timeZone: string, now = new Date()): Promise<DayPlan> {
  const local = nowLocal(timeZone, now)
  const days = input.action === "move" ? targetDays(input) : null
  const last = days && days.to > input.date ? days.to : input.date
  const first = days && days.from < input.date ? days.from : input.date
  const events = await workspace.listEvents({ from: `${first}T00:00`, to: `${last}T23:59` })
  return planDayChange(events, input, { now: local, owner: workspace.owner().email })
}

/** What the guests are told, by email, for a meeting moved or cancelled (Google tells invited ones itself). */
export function guestEmail(p: { userName: string; title: string; start: string; to?: string; reason?: string }): { subject: string; body: string } {
  const first = p.userName.trim().split(/\s+/)[0] || p.userName
  const was = spokenDay(p.start)
  const because = p.reason?.trim() ? `${p.reason.trim().replace(/[.!]+$/, "")}, so ` : ""
  return p.to
    ? { subject: `${p.title}: moved to ${spokenDay(p.to)}`, body: `Hi,\n\n${because}${first} has moved ${p.title} from ${was} to ${spokenDay(p.to)}. Sorry for the late change.\n\nThanks,\nVaani, ${first}'s assistant` }
    : { subject: `${p.title} on ${was}: cancelled`, body: `Hi,\n\n${because}${first} has had to cancel ${p.title} on ${was}. Sorry for the late change; ${first} will be in touch about a new time.\n\nThanks,\nVaani, ${first}'s assistant` }
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
const LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
/** "Friday 2 October at 4 PM". */
function spokenDay(local: string): string {
  const d = new Date(`${local.slice(0, 10)}T12:00:00Z`)
  const [h, m] = local.slice(11, 16).split(":").map(Number)
  const clock = `${h % 12 === 0 ? 12 : h % 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`
  return `${LONG[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} at ${clock}`
}
