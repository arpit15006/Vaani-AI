// Promises, pure: when something is due from the words people use ("by Friday", "tonight", "kal"),
// and whether a sentence is a promise at all. No I/O, so every phrasing has a test.

import { addMinutes } from "@/lib/time"

const DAY = 24 * 60
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"]
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
const plus = (day: string, n: number) => addMinutes(`${day}T00:00`, n * DAY).slice(0, 10)
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay()

/**
 * The day something is due, from how it was said, counted from `today` (the day it was said):
 * "tonight", "today", "EOD" → today; "tomorrow"/"kal" → the next day; "Friday" / "by Friday" → the
 * coming Friday (today, if it's Friday); "next week" → next Monday; "end of the week" → Friday;
 * "in 3 days"; "5 Oct" / "October 5"; "2026-10-05". Undefined when no day is named.
 */
export function dueFrom(text: string, today: string): string | undefined {
  const t = text.toLowerCase()
  const iso = /\b(\d{4}-\d{2}-\d{2})\b/.exec(t)
  if (iso && !Number.isNaN(Date.parse(`${iso[1]}T00:00:00Z`))) return iso[1]
  if (/\b(tonight|today|eod|end of (the )?day|aaj|this evening|this afternoon)\b|आज/.test(t)) return today
  if (/\b(day after tomorrow|parso)\b|परसों/.test(t)) return plus(today, 2)
  if (/\b(tomorrow|tmrw|kal)\b|कल/.test(t)) return plus(today, 1)
  const inDays = /\bin (\d{1,2}|a couple of|two|three) days\b/.exec(t)
  if (inDays) return plus(today, { "a couple of": 2, two: 2, three: 3 }[inDays[1]] ?? Number(inDays[1]))
  if (/\bnext week\b|agle hafte/.test(t)) {
    const until = (8 - weekday(today)) % 7 || 7
    return plus(today, until)
  }
  if (/\b(end of (the |this )?week|this week|by the weekend|eow)\b/.test(t)) return plus(today, (5 - weekday(today) + 7) % 7)
  const named = new RegExp(`\\b(${WEEKDAYS.join("|")}|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\\b`).exec(t)
  if (named) {
    const target = WEEKDAYS.findIndex((w) => w.startsWith(named[1].slice(0, 3)))
    // "next Friday" said on a Wednesday is still the coming one (people mean the nearest); said on a Friday, a week on.
    const diff = (target - weekday(today) + 7) % 7
    return plus(today, diff === 0 && new RegExp(`\\bnext ${named[1]}`).test(t) ? 7 : diff)
  }
  const dm = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${MONTHS.join("|")})[a-z]*\\b|\\b(${MONTHS.join("|")})[a-z]* (\\d{1,2})(?:st|nd|rd|th)?\\b`).exec(t)
  if (dm) {
    const d = Number(dm[1] ?? dm[4])
    const m = MONTHS.indexOf(dm[2] ?? dm[3])
    if (d >= 1 && d <= 31) {
      let year = Number(today.slice(0, 4))
      const candidate = (y: number) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`
      // A date already behind us this year is next year's.
      if (candidate(year) < plus(today, -60)) year++
      const c = candidate(year)
      if (!Number.isNaN(Date.parse(`${c}T00:00:00Z`))) return c
    }
  }
  return undefined
}

/**
 * Whether what someone said is a promise to do something ("He'll send the report by Friday", "I will
 * test it tonight", "Rahul promised the deck"), not just news or a no.
 */
export function soundsLikePromise(text: string): boolean {
  const t = text.toLowerCase()
  if (/\b(won'?t|will not|can'?t|cannot|not able|unable|no longer)\b/.test(t)) return false
  return /\b(will|'ll|going to|gonna|promis\w*|plans? to|agreed to|said (he|she|they)'?d|by (tonight|tomorrow|today|eod|monday|tuesday|wednesday|thursday|friday|saturday|sunday|next week|the weekend|end of)|kar (dega|degi|denge)|bhej (dega|degi|denge))\b/.test(t)
}

/** "Rahul: send the deck (due Friday 3 October)" style, for lines read to the user. */
export function spokenDue(due: string, today: string): string {
  const diff = Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
  if (diff === 0) return "today"
  if (diff === 1) return "tomorrow"
  if (diff === -1) return "yesterday"
  const d = new Date(`${due}T12:00:00Z`)
  const name = WEEKDAYS[d.getUTCDay()].replace(/^./, (c) => c.toUpperCase())
  if (diff > 1 && diff < 7) return name
  if (diff < -1 && diff > -7) return `last ${name}`
  return `${name} ${d.getUTCDate()} ${["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][d.getUTCMonth()]}`
}
