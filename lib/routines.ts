// Routines: "every Friday at 5 pm, email me a summary of my week". The
// schedule is structured (days + time), validated by code, never free text,
// so the cron can compute the next run exactly.

import { z } from "zod"
import { addMinutes, localToInstant, nowLocal } from "./time"

export const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const
export type Day = (typeof DAYS)[number]

export const scheduleSchema = z.object({
  days: z.array(z.enum(DAYS)).max(7).describe("Days it runs; empty means every day"),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).describe("24h HH:mm, user's local time"),
})
export type Schedule = z.infer<typeof scheduleSchema>

const weekday = (localDate: string): Day => DAYS[new Date(`${localDate}T12:00:00Z`).getUTCDay()]

/** The next instant after `after` when the routine is due, in the user's timezone. */
export function nextRunAt(schedule: Schedule, timeZone: string, after: Date): Date {
  const today = nowLocal(timeZone, after).slice(0, 10)
  const days = new Set(schedule.days.length ? schedule.days : DAYS)
  for (let i = 0; i <= 7; i++) {
    const date = addMinutes(`${today}T00:00`, i * 24 * 60).slice(0, 10)
    if (!days.has(weekday(date))) continue
    const at = localToInstant(`${date}T${schedule.time}`, timeZone)
    if (at > after) return at
  }
  throw new Error("Unreachable: a weekly schedule always has a next run")
}

const NAMES: Record<Day, string> = { sun: "Sunday", mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday" }
const WEEKDAYS: Day[] = ["mon", "tue", "wed", "thu", "fri"]

export function describeSchedule(s: Schedule): string {
  const set = new Set(s.days)
  const when =
    s.days.length === 0 || set.size === 7
      ? "Every day"
      : set.size === 5 && WEEKDAYS.every((d) => set.has(d))
        ? "Weekdays"
        : `Every ${DAYS.filter((d) => set.has(d)).map((d) => NAMES[d]).join(", ")}`
  return `${when} at ${s.time}`
}
