// When the morning call is prepared, rung and marked missed. Pure functions on
// local wall-clock strings ("YYYY-MM-DDTHH:mm" in the user's time zone), so the
// whole timeline can be tested with a fake clock.

import { addMinutes, localToInstant, minutesBetween, nowLocal } from "@/lib/time"

/** Preparation starts this long before the call and is retried every minute until it's done. */
export const PREP_LEAD_MIN = 15
/** The target: everything ready this long before the call. */
export const READY_BY_MIN = 5
/** A late scheduler can still ring up to this long after the call time. */
export const RING_WINDOW_MIN = 10
/** Unanswered this long after ringing: one "missed call" notification. */
export const MISSED_AFTER_MIN = 3
/** Past this, a call is history. */
export const CALL_OVER_MIN = 30

export interface CallTiming {
  /** "HH:mm". */
  time: string
  /** 0 = Sunday. */
  days: number[]
  /** A different time on some days, keyed by day ("6" = Saturday). */
  perDay?: Record<string, string>
  /** One-off times for single dates, "YYYY-MM-DD" -> "HH:mm" (rings even on an off day). */
  overrides?: Record<string, string>
}

export const isTime = (s: unknown): s is string => typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s)

/** A real calendar date "YYYY-MM-DD" (not 2026-02-30 or 2026-13-45). */
export function isDate(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T12:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

export function validDays(v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > 7) return null
  const days = [...new Set(v)]
  if (!days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) return null
  return (days as number[]).sort((a, b) => a - b)
}

export const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay()
export const shiftDate = (date: string, days: number) => addMinutes(`${date}T00:00`, days * 24 * 60).slice(0, 10)

/** When it rings on this date ("HH:mm"), or null if it doesn't. */
export function timeOn(t: CallTiming, date: string): string | null {
  const once = t.overrides?.[date]
  if (once && isTime(once)) return once
  const day = weekday(date)
  if (!t.days.includes(day)) return null
  const special = t.perDay?.[String(day)]
  return special && isTime(special) ? special : t.time
}

/** Per-day times, cleaned: valid times on ringing days only, and never the same as the usual time. */
export function validPerDay(v: unknown, time: string): Record<string, string> | null {
  if (v === null || v === undefined) return {}
  if (typeof v !== "object" || Array.isArray(v)) return null
  const out: Record<string, string> = {}
  for (const [k, t] of Object.entries(v)) {
    if (!/^[0-6]$/.test(k) || !isTime(t)) return null
    if (t !== time) out[k] = t
  }
  return out
}

/**
 * One-off dates, cleaned: at most 14, real dates, none in the past. A time
 * for today that has already gone is dropped (it would replace today's call).
 * `local` is the user's "YYYY-MM-DDTHH:mm" now.
 */
export function validOverrides(v: unknown, local: string): Record<string, string> | null {
  const today = local.slice(0, 10)
  if (v === null || v === undefined) return {}
  if (typeof v !== "object" || Array.isArray(v)) return null
  const entries = Object.entries(v)
  if (entries.length > 14) return null
  const out: Record<string, string> = {}
  for (const [date, t] of entries) {
    if (!isDate(date) || !isTime(t)) return null
    if (date > today || (date === today && `${date}T${t}` > local)) out[date] = t
  }
  return out
}

/**
 * Every call this moment belongs to (being prepared, ringing, or just over),
 * with how many minutes away each is (negative once passed). Looks at
 * yesterday, today and tomorrow, so a 00:05 call is prepared at 23:50 the
 * evening before, and a 23:50 call doesn't hide a 00:05 one the next day.
 */
export function callsNear(t: CallTiming, local: string, clock?: { timeZone: string; now: Date }): { date: string; callAt: string; minutesToCall: number }[] {
  const today = local.slice(0, 10)
  const out: { date: string; callAt: string; minutesToCall: number }[] = []
  for (const date of [shiftDate(today, -1), today, shiftDate(today, 1)]) {
    const time = timeOn(t, date)
    if (!time) continue
    const callAt = `${date}T${time}`
    // With the real clock, minutes are real minutes, so a daylight-saving change in between counts right.
    const minutesToCall = clock ? Math.round((callInstant(callAt, clock.timeZone).getTime() - clock.now.getTime()) / 60_000) : minutesBetween(local, callAt)
    if (minutesToCall <= PREP_LEAD_MIN && minutesToCall > -CALL_OVER_MIN) out.push({ date, callAt, minutesToCall })
  }
  return out
}

/**
 * The moment a local call time happens. A time the clocks skip (02:30 when they jump from 02:00 to
 * 03:00) rings just after the jump, as a phone alarm would; a time that happens twice rings the first time.
 */
export function callInstant(callAt: string, timeZone: string): Date {
  const at = localToInstant(callAt, timeZone)
  return nowLocal(timeZone, at) === callAt ? at : new Date(at.getTime() + 60 * 60_000)
}

/** The call this moment belongs to: the one still ahead or ringing, else the one just over. */
export function callNear(t: CallTiming, local: string): { date: string; callAt: string; minutesToCall: number } | null {
  const calls = callsNear(t, local)
  return calls.find((c) => c.minutesToCall > -RING_WINDOW_MIN) ?? calls[0] ?? null
}

/** The next time it will ring, at or after `local` (within a week), for the UI. */
export function nextCall(t: CallTiming, local: string): string | null {
  const today = local.slice(0, 10)
  for (let i = 0; i <= 7; i++) {
    const date = shiftDate(today, i)
    const time = timeOn(t, date)
    if (time && `${date}T${time}` >= local) return `${date}T${time}`
  }
  return null
}

/** "16:00" -> "4 PM", "10:30" -> "10:30 AM": how times are said out loud. */
export function spokenTime(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number)
  const suffix = h < 12 ? "AM" : "PM"
  const h12 = h % 12 === 0 ? 12 : h % 12
  return m === 0 ? `${h12} ${suffix}` : `${h12}:${String(m).padStart(2, "0")} ${suffix}`
}
