import { addMinutes, datePart, minutesBetween } from "@/lib/time"
import type { CalendarEvent } from "@/lib/workspace/types"

// Deterministic calendar maths. The model decides *what* to ask for; code
// finds the gaps and clashes, so these answers never depend on the LLM.

export interface Slot {
  start: string
  end: string
}

/** All-day or multi-day blocks (holidays, trips) mark a day but don't block meeting times. */
export const isAllDay = (e: Pick<CalendarEvent, "start" | "end">) => e.start.endsWith("T00:00") && minutesBetween(e.start, e.end) >= 24 * 60

/** Minutes a start may lie behind "now" and still count as now (a meeting that just began). */
export const PAST_GRACE_MIN = 15

/** True if a local start time has already passed (beyond the grace), e.g. "gym at 7" said at 20:30. */
export const startsInPast = (start: string, now: string) => start < addMinutes(now, -PAST_GRACE_MIN)

const overlaps = (aStart: string, aEnd: string, bStart: string, bEnd: string) => aStart < bEnd && bStart < aEnd

/** Events that overlap [start, end), ignoring all-day blocks and optionally one event (the one being moved). */
export function findConflicts(events: CalendarEvent[], start: string, end: string, excludeId?: string): CalendarEvent[] {
  return events.filter((e) => e.id !== excludeId && !isAllDay(e) && overlaps(start, end, e.start, e.end))
}

function roundUp(local: string, minutes: number): string {
  const [h, m] = local.slice(11).split(":").map(Number)
  const over = (h * 60 + m) % minutes
  return over === 0 ? local : addMinutes(local, minutes - over)
}

/**
 * Open slots of `durationMinutes` between `dayStart` and `dayEnd` on each day
 * from `fromDate` to `toDate`, skipping the past. At most `perDay` per day so
 * suggestions spread across the range.
 */
export function findFreeSlots(
  events: CalendarEvent[],
  opts: {
    fromDate: string
    toDate: string
    durationMinutes: number
    dayStart?: string
    dayEnd?: string
    now: string
    max?: number
    perDay?: number
  },
): Slot[] {
  const { durationMinutes, now } = opts
  const dayStart = opts.dayStart ?? "09:00"
  const dayEnd = opts.dayEnd ?? "19:00"
  const max = opts.max ?? 6
  const perDay = opts.perDay ?? 2
  const busy = events.filter((e) => !isAllDay(e)).sort((a, b) => a.start.localeCompare(b.start))
  const slots: Slot[] = []

  for (let day = opts.fromDate; day <= opts.toDate && slots.length < max; day = datePart(addMinutes(`${day}T00:00`, 24 * 60))) {
    let cursor = `${day}T${dayStart}`
    const close = `${day}T${dayEnd}`
    if (cursor < now) cursor = roundUp(now, 15)
    let found = 0
    for (const e of busy) {
      if (found >= perDay || slots.length >= max) break
      if (e.end <= cursor || e.start >= close) continue
      if (minutesBetween(cursor, e.start) >= durationMinutes) {
        slots.push({ start: cursor, end: addMinutes(cursor, durationMinutes) })
        found++
      }
      if (e.end > cursor) cursor = e.end
    }
    if (found < perDay && slots.length < max && cursor < close && minutesBetween(cursor, close) >= durationMinutes) {
      slots.push({ start: cursor, end: addMinutes(cursor, durationMinutes) })
    }
  }
  return slots
}
