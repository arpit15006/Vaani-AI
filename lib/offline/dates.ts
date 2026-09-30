// Dates in a request, in English or Hinglish, as a range of local dates.
// Deliberately small: anything it doesn't fully understand returns null, and
// the offline answer is skipped rather than guessed.

import { addMinutes } from "@/lib/time"

export interface DateRange {
  from: string
  to: string
  /** "tomorrow", "on Friday, 2 October", "this week" */
  en: string
  /** "kal", "Friday, 2 October ko", "is hafte" */
  hi: string
}

const WEEKDAYS: [RegExp, number][] = [
  [/\b(sunday|sun|ravivar|raviwar|itwar|itvaar)\b/, 0],
  [/\b(monday|mon|somvar|somwar)\b/, 1],
  [/\b(tuesday|tues|tue|mangalvar|mangalwar)\b/, 2],
  [/\b(wednesday|wed|budhvar|budhwar)\b/, 3],
  [/\b(thursday|thurs|thu|guruvar|guruwar)\b/, 4],
  [/\b(friday|fri|shukravar|shukrawar)\b/, 5],
  [/\b(saturday|sat|shanivar|shaniwar)\b/, 6],
]
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"

const addDays = (date: string, n: number) => addMinutes(`${date}T00:00`, n * 24 * 60).slice(0, 10)
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay()

/** "Friday, 2 October" */
export function longDate(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })
}

/** "Fri 2 Oct" */
export function shortDate(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
}

/** How to say a single day relative to today. Another year's date says the year. */
export function dayLabel(date: string, today: string): { en: string; hi: string } {
  if (date === today) return { en: "today", hi: "aaj" }
  if (date === addDays(today, 1)) return { en: "tomorrow", hi: "kal" }
  if (date === addDays(today, -1)) return { en: "yesterday", hi: "kal" }
  const long = date.slice(0, 4) === today.slice(0, 4) ? longDate(date) : `${longDate(date)} ${date.slice(0, 4)}`
  if (date === addDays(today, 2)) return { en: `on ${long}`, hi: "parso" }
  return { en: `on ${long}`, hi: `${long} ko` }
}

const day = (date: string, today: string): DateRange => ({ from: date, to: date, ...dayLabel(date, today) })

/**
 * The date range a request is about. `undefined` when it names no date (the
 * caller picks a default); `null` when it has date-like words or numbers this
 * parser can't be sure about.
 */
export function parseDateRange(input: string, today: string): DateRange | null | undefined {
  let t = ` ${input.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9\s]/g, " ")} `
  // Looking back ("last Friday", "pichle hafte", "the past week") or ahead by an
  // amount this doesn't count ("next weekend", "the coming days"): not guessed.
  if (/\b(last|previous|past|prior|pichle|pichhle|pichla|pichli)\b/.test(t)) return null
  if (/\b(next|agle|agla|agli|coming|upcoming|following)\s+(weekends?|months?|years?|days|few|couple|mahine|mahina|saal)\b/.test(t)) return null
  // Tense decides which year a bare date means: "what day was 5 January" is this year's.
  const pastTense = /\b(was|were|did|had|went|happened|tha|thi|hua|hui|gaya|gayi)\b/.test(t)
  const found: DateRange[] = []
  const take = (re: RegExp, range: () => DateRange) => {
    if (re.test(t)) {
      found.push(range())
      t = t.replace(re, " ")
    }
  }

  // Explicit dates first: "5 october", "5th oct", "oct 12", "october 12th".
  const explicit = [new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b`), new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`)]
  for (const [i, re] of explicit.entries()) {
    const m = re.exec(t)
    if (!m) continue
    const dayOfMonth = Number(i === 0 ? m[1] : m[2])
    const month = MONTHS.indexOf((i === 0 ? m[2] : m[1]).slice(0, 3)) + 1
    let year = Number(today.slice(0, 4))
    const candidate = (y: number) => `${y}-${String(month).padStart(2, "0")}-${String(dayOfMonth).padStart(2, "0")}`
    // A date long past means next year's ("5 January" asked in December), unless asked in the past tense.
    if (!pastTense && candidate(year) < addDays(today, -180)) year++
    const date = candidate(year)
    if (Number.isNaN(new Date(`${date}T00:00:00Z`).getTime()) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) return null
    found.push(day(date, today))
    t = t.replace(re, " ")
  }

  take(/\bday after (tomorrow|tomorow|tmrw)\b|\bparso\b|\bparson\b/, () => day(addDays(today, 2), today))
  take(/\b(tomorrow|tomorow|tmrw|tmr)\b/, () => day(addDays(today, 1), today))
  take(/\byesterday\b/, () => day(addDays(today, -1), today))
  // "kal" is tomorrow unless the sentence is in the past tense.
  if (/\bkal\b/.test(t)) {
    const past = /\b(tha|thi|hua|hui|gaya|gayi|kiya)\b/.test(t)
    found.push(day(addDays(today, past ? -1 : 1), today))
    t = t.replace(/\bkal\b/, " ")
  }
  take(/\b(today|tonight|aaj|aj)\b|\bthis (morning|afternoon|evening)\b/, () => day(today, today))
  take(/\b(next week|agle hafte|agla hafta)\b/, () => {
    const monday = addDays(today, ((8 - weekday(today)) % 7) || 7)
    return { from: monday, to: addDays(monday, 6), en: "next week", hi: "agle hafte" }
  })
  take(/\b(this week|is hafte|is week)\b/, () => ({ from: today, to: addDays(today, 6), en: "this week", hi: "is hafte" }))
  take(/\b(this )?weekend\b/, () => {
    const w = weekday(today)
    const from = w === 0 ? today : addDays(today, (6 - w + 7) % 7)
    return { from, to: w === 0 ? today : addDays(from, 1), en: "this weekend", hi: "weekend pe" }
  })
  for (const [re, target] of WEEKDAYS) {
    const m = re.exec(t)
    if (!m) continue
    // "Friday" and "next Friday" both mean the coming one, but "next Friday" asked on a Friday is a week away.
    const next = /\b(next|agle|agla|agli)\s+$/.test(t.slice(0, m.index))
    const offset = (target - weekday(today) + 7) % 7 || (next ? 7 : 0)
    found.push(day(addDays(today, offset), today))
    t = t.replace(re, " ")
  }

  // Leftover numbers are times or dates this parser doesn't handle ("at 5", "the 12th").
  if (/\d/.test(t)) return null
  // A period that wasn't one of the phrases above ("rest of the week", "next month", "weekends").
  if (/\b(weeks?|weekends?|months?|years?|fortnight|hafte|hafta|hafton|mahine|mahina|saal)\b/.test(t.replace(/\bday of the (week|month)\b/g, " "))) return null
  if (found.length > 1) return null
  return found[0]
}
