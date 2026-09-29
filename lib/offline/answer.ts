// Quick answers without a language model, for when every model is rate limited
// or the day's budget is spent. A small trained classifier (scripts/train-intent.mjs)
// and a few parsers (lib/offline/core.ts) recognise read-only questions; the
// answer is built by code from the user's calendar or inbox, Open-Meteo,
// Wikipedia or Wiktionary. Anything it isn't sure about returns null and the
// user gets the usual "try again in a minute".

import { changesSomething } from "@/lib/agent/router"
import { emailSummary } from "@/lib/agent/tools"
import { addMinutes, minutesBetween, nowLocal } from "@/lib/time"
import { isHinglish } from "@/lib/voice/speech"
import { getWeather, summarizeWeather } from "@/lib/weather"
import type { CalendarEvent, Email, Workspace } from "@/lib/workspace/types"
import { decide, features, fmt, nameWords, parseLookup, parseMath, parseUnits, placeIn, type OfflineIntent } from "./core"
import { dayLabel, longDate, parseDateRange, shortDate, type DateRange } from "./dates"
import { wikipediaSummary, wiktionaryDefinition } from "./lookup"
import model from "./intent-model.json"

export type Intent = OfflineIntent

export interface QuickAnswer {
  intent: Intent
  confidence: number
  text: string
  /** The look-up behind the answer, shown as the usual tool card and kept in history for follow-ups. */
  tool?: { name: "list_events" | "list_emails" | "get_weather" | "web_search"; input: Record<string, unknown>; output: unknown }
}

const KNOWN_WORDS = new Set(model.words)
const WEIGHTS = model.weights as Record<string, number[]>

export function classify(text: string): { intent: string; confidence: number } {
  const z = [...model.bias]
  for (const f of features(text)) {
    const w = WEIGHTS[f]
    if (w) for (let c = 0; c < z.length; c++) z[c] += w[c]
  }
  const max = Math.max(...z)
  const exp = z.map((v) => Math.exp(v - max))
  const sum = exp.reduce((a, v) => a + v, 0)
  const best = exp.indexOf(Math.max(...exp))
  return { intent: model.labels[best], confidence: exp[best] / sum }
}

/** What to answer offline, or null when it shouldn't answer at all (see decide in core.ts). */
export function recognise(text: string): { intent: Intent; confidence: number } | null {
  return decide(text, classify(text), { threshold: model.threshold, known: KNOWN_WORDS, writes: changesSomething(text) })
}

const NOT_NAMES = new Set(["zdate", "0", "the", "my", "a", "an", "me", "you", "him", "her", "them", "this", "that", "any", "some", "mera", "meri", "mere", "kis", "kab", "kya", "aap", "main", "mai", "agla", "agli", "email", "mail", "meeting", "call", "event", "time", "inbox", "free"])
const titleCase = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase())

/** "When do I meet Rahul" -> "rahul": filters events or emails by that person. */
function personIn(text: string): string | undefined {
  return [...nameWords(text)].find((w) => !NOT_NAMES.has(w) && w.length > 1)
}

const hhmm = (local: string) => local.slice(11, 16)
const isAllDay = (e: CalendarEvent) => e.start.endsWith("T00:00") && minutesBetween(e.start, e.end) >= 24 * 60
const joinList = (items: string[], and: string) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} ${and} ${items.at(-1)}`)
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

function eventPhrase(e: CalendarEvent, hi: boolean): string {
  const where = e.location ? (hi ? ` (${e.location})` : ` at ${e.location}`) : ""
  if (isAllDay(e)) return hi ? `${e.title}${where}, poora din` : `${e.title}${where} (all day)`
  return hi ? `${hhmm(e.start)} se ${hhmm(e.end)} tak ${e.title}${where}` : `${e.title} from ${hhmm(e.start)} to ${hhmm(e.end)}${where}`
}

function senderName(from: string): string {
  const m = /^\s*"?([^"<]+?)"?\s*</.exec(from)
  return (m?.[1] ?? from.split("@")[0]).trim()
}

const HELP_EN =
  "I'm Vaani. I can read out your calendar, find free time, check your inbox, and book meetings or send emails once you approve them. Try \"What's on my calendar tomorrow?\" or \"When am I free on Friday?\""
const HELP_HI =
  "Main Vaani hoon. Main aapka calendar bata sakti hoon, free time dhoondh sakti hoon, inbox check kar sakti hoon, aur aapki approval ke baad meeting rakh sakti hoon ya mail bhej sakti hoon. Try karo: \"kal ka schedule kya hai?\""

export async function quickAnswer(opts: { text: string; workspace: Workspace; timeZone: string; now?: Date; fetchImpl?: typeof fetch }): Promise<QuickAnswer | null> {
  const verdict = recognise(opts.text)
  if (!verdict) return null
  const { intent, confidence } = verdict
  const hi = isHinglish(opts.text)
  const now = nowLocal(opts.timeZone, opts.now)
  const today = now.slice(0, 10)
  const answer = (text: string, tool?: QuickAnswer["tool"]): QuickAnswer => ({ intent, confidence, text, tool })

  if (intent === "greeting") {
    const name = opts.workspace.owner().name.split(" ")[0]
    return answer(hi ? `Namaste ${name}! Batao, aaj kya karna hai?` : `Hi ${name}! What can I do for you?`)
  }
  if (intent === "help") return answer(hi ? HELP_HI : HELP_EN)
  if (intent === "thanks") return answer(hi ? "Koi baat nahi!" : "You're welcome!")

  if (intent === "math") {
    const m = parseMath(opts.text)!
    return answer(`${m.expression} = ${fmt(m.value)}.`)
  }
  if (intent === "units") {
    const { from, to } = parseUnits(opts.text)!
    const q = (v: number, unit: string) => (unit.startsWith("°") ? `${fmt(v)}${unit}` : `${fmt(v)} ${unit}`)
    return answer(hi ? `${q(from.value, from.unit)} = ${q(to.value, to.unit)}.` : `${q(from.value, from.unit)} is ${q(to.value, to.unit)}.`)
  }
  if (intent === "lookup") return lookupAnswer(opts, answer, hi)

  const parsed = parseDateRange(opts.text, today)
  if (parsed === null) return null

  if (intent === "datetime") {
    const asksTime = /\b(time|baje|samay|waqt)\b/i.test(opts.text) && !/\b(date|day|tarikh|taarikh|tareekh|month)\b/i.test(opts.text)
    if (asksTime) return parsed ? null : answer(hi ? `Abhi ${hhmm(now)} baje hain.` : `It's ${hhmm(now)}.`)
    if (parsed && parsed.from !== parsed.to) return null
    const date = parsed?.from ?? today
    const full = `${longDate(date)} ${date.slice(0, 4)}`
    const rel = date === today ? ["Today", "Aaj"] : dayLabel(date, today).en === "tomorrow" ? ["Tomorrow", "Kal"] : dayLabel(date, today).en === "yesterday" ? ["Yesterday", "Kal"] : null
    if (rel) return answer(hi ? `${rel[1]} ${full} hai.` : `${rel[0]} is ${full}.`)
    const weekday = full.split(" ")[0]
    const rest = full.slice(weekday.length + 1)
    return answer(hi ? `${rest} ko ${weekday} hai.` : `${rest} is a ${weekday}.`)
  }

  if (intent === "weather") return weatherAnswer(opts, parsed, today, answer, hi)
  const person = personIn(opts.text)
  const withWhom = person ? titleCase(person) : undefined

  if (intent === "unread_email") {
    const unreadOnly = !person || /\b(unread|new|naya|nayi|naye)\b/i.test(opts.text)
    const input = { ...(person && { query: person }), unreadOnly, limit: 10 }
    const emails: Email[] = await opts.workspace.listEmails(input)
    const tool = { name: "list_emails" as const, input, output: { emails: emails.map(emailSummary) } }
    if (emails.length === 0) {
      if (withWhom) return answer(hi ? `${withWhom} ka koi ${unreadOnly ? "naya " : ""}mail nahi hai.` : `No ${unreadOnly ? "unread " : ""}emails from ${withWhom}.`, tool)
      return answer(hi ? "Koi naya mail nahi hai." : "No unread emails. Your inbox is clear.", tool)
    }
    const top = emails.slice(0, 3).map((m) => (hi ? `${senderName(m.from)} se "${m.subject}"` : `${senderName(m.from)} about "${m.subject}"`))
    const count = emails.length === 10 ? "10+" : String(emails.length)
    const kind = unreadOnly ? (hi ? "naye" : "unread") : ""
    if (hi) return answer(`Aapke ${count} ${kind} mail hain${withWhom ? ` ${withWhom} se` : ""}. ${emails.length > 3 ? "Latest: " : ""}${joinList(top, "aur")}.`.replace(/\s+/g, " "), tool)
    const noun = emails.length === 1 ? "email" : "emails"
    return answer(`You have ${count} ${kind} ${noun}${withWhom ? ` from ${withWhom}` : ""}. ${emails.length > 3 ? "The latest: " : ""}${joinList(top, "and")}.`.replace(/\s+/g, " "), tool)
  }

  if (intent === "next_event") {
    const to = addMinutes(`${today}T00:00`, 14 * 24 * 60).slice(0, 10)
    const input = { fromDate: today, toDate: to, ...(person && { query: person }) }
    const events = await opts.workspace.listEvents({ from: `${today}T00:00`, to: `${to}T23:59` }, person)
    const tool = { name: "list_events" as const, input, output: { events } }
    const next = [...events].sort((a, b) => a.start.localeCompare(b.start)).find((e) => e.start >= now && !isAllDay(e))
    if (!next) {
      if (hi) return answer(`Agle do hafton mein ${withWhom ? `${withWhom} ke saath ` : ""}kuch nahi hai.`, tool)
      return answer(`Nothing ${withWhom ? `with ${withWhom} ` : ""}on your calendar in the next two weeks.`, tool)
    }
    const when = dayLabel(next.start.slice(0, 10), today)
    if (hi) return answer(`${withWhom ? `${withWhom} ke saath aapka` : "Aapka"} agla event ${when.hi} ${eventPhrase(next, true)} hai.`, tool)
    return answer(`Your next ${withWhom ? `event with ${withWhom}` : "event"} is ${eventPhrase(next, false)}, ${when.en}.`, tool)
  }

  // calendar_day and free_time: one day, or a short range.
  let range: DateRange = parsed ?? { from: today, to: today, ...dayLabel(today, today) }
  // "When am I free?" late in the evening means tomorrow.
  if (intent === "free_time" && !parsed && now.slice(11) >= "18:30") {
    const tomorrow = addMinutes(`${today}T00:00`, 24 * 60).slice(0, 10)
    range = { from: tomorrow, to: tomorrow, ...dayLabel(tomorrow, today) }
  }
  const input = { fromDate: range.from, toDate: range.to, ...(person && { query: person }) }
  const events = await opts.workspace.listEvents({ from: `${range.from}T00:00`, to: `${range.to}T23:59` }, intent === "free_time" ? undefined : person)
  const tool = { name: "list_events" as const, input: intent === "free_time" ? { fromDate: range.from, toDate: range.to } : input, output: { events } }
  const days: string[] = []
  for (let d = range.from; d <= range.to; d = addMinutes(`${d}T00:00`, 24 * 60).slice(0, 10)) days.push(d)
  const multi = days.length > 1

  if (intent === "calendar_day") {
    if (events.length === 0) {
      if (hi) return answer(`${cap(range.hi)} ${withWhom ? `${withWhom} ke saath ` : ""}aapke calendar mein kuch nahi hai.`, tool)
      return answer(`You have nothing ${withWhom ? `with ${withWhom} ` : ""}on your calendar ${range.en}.`, tool)
    }
    const shown = events.slice(0, 6)
    const items = shown.map((e) => (multi ? `${shortDate(e.start.slice(0, 10))}: ` : "") + eventPhrase(e, hi))
    const more = events.length > shown.length ? (hi ? `, aur ${events.length - shown.length} aur` : `, and ${events.length - shown.length} more`) : ""
    const n = events.length
    if (hi) return answer(`${cap(range.hi)} aapke ${n} event hain: ${joinList(items, "aur")}${more}.`, tool)
    return answer(`${cap(range.en)} you have ${n} ${n === 1 ? "event" : "events"}: ${joinList(items, "and")}${more}.`, tool)
  }

  // free_time: gaps of 30+ minutes between 09:00 and 19:00, skipping the past.
  const busy = events.filter((e) => !isAllDay(e)).sort((a, b) => a.start.localeCompare(b.start))
  const perDay = days.slice(0, 5).map((d) => {
    const windows: string[] = []
    let cursor = `${d}T09:00`
    const close = `${d}T19:00`
    if (cursor < now) cursor = now > close ? close : addMinutes(now, (15 - (Number(now.slice(14, 16)) % 15)) % 15)
    for (const e of busy) {
      if (e.end <= cursor || e.start >= close) continue
      if (minutesBetween(cursor, e.start) >= 30) windows.push(`${hhmm(cursor)}–${hhmm(e.start)}`)
      if (e.end > cursor) cursor = e.end
    }
    if (cursor < close && minutesBetween(cursor, close) >= 30) windows.push(`${hhmm(cursor)}–${hhmm(close)}`)
    return { d, windows }
  })
  if (!multi) {
    if (range.from === today && now.slice(11) >= "19:00") return answer(hi ? "Aaj ke working hours (9 se 7) khatam ho gaye hain. Kal ke liye poochho?" : "Today's working hours (9:00 to 19:00) are over. Want tomorrow instead?", tool)
    const w = perDay[0].windows
    if (w.length === 0) return answer(hi ? `${cap(range.hi)} 9 se 7 ke beech koi free time nahi hai.` : `You're fully booked ${range.en} between 9:00 and 19:00.`, tool)
    return answer(hi ? `${cap(range.hi)} aap ${joinList(w, "aur")} free ho.` : `${cap(range.en)} you're free ${joinList(w, "and")}.`, tool)
  }
  const parts = perDay.map(({ d, windows }) => `${shortDate(d)}: ${windows.length ? windows.join(", ") : hi ? "koi free time nahi" : "fully booked"}`)
  return answer(hi ? `${cap(range.hi)} aapka free time: ${parts.join("; ")}.` : `Your free time ${range.en}: ${parts.join("; ")}.`, tool)
}

type Answer = (text: string, tool?: QuickAnswer["tool"]) => QuickAnswer
const sameName = (a: string, b: string) => a.toLowerCase().replace(/[^a-z]/g, "") === b.toLowerCase().replace(/[^a-z]/g, "")

/** Open-Meteo for a named city, today to six days ahead. No city, no answer: there's no location to assume. */
async function weatherAnswer(opts: { text: string; fetchImpl?: typeof fetch }, parsed: DateRange | undefined, today: string, answer: Answer, hi: boolean): Promise<QuickAnswer | null> {
  const city = placeIn(opts.text)
  if (!city) return null
  const offset = (d: string) => Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
  const from = parsed ? offset(parsed.from) : 0
  const to = parsed ? offset(parsed.to) : 0
  if (from < 0 || to > 6) return null
  const report = await getWeather(city, to + 1, opts.fetchImpl).catch(() => null)
  // The geocoder returns its best guess for anything; only an exact place name counts.
  const place = report?.location.split(",")[0]
  if (!report || !place || !sameName(place, city)) return null
  // Only well-known cities: "Hurricane ka mausam" shouldn't become the weather in Hurricane, Utah.
  if ((report.population ?? 0) < 100_000) return null
  const tool = { name: "get_weather" as const, input: { city, days: to + 1 }, output: summarizeWeather(report) }
  const rain = (c: number | null) => (c === null ? "" : hi ? `, barish ka chance ${c}%` : `, ${c}% chance of rain`)
  const dayLine = (i: number) => {
    const d = report.daily[i]
    return hi ? `${d.conditions}, ${d.minC} se ${d.maxC}°C${rain(d.rainChance)}` : `${d.conditions}, ${d.minC} to ${d.maxC}°C${rain(d.rainChance)}`
  }
  if (!parsed || (from === 0 && to === 0 && !/\b(today|aaj|aj)\b/i.test(opts.text))) {
    const c = report.current
    if (hi) return answer(`${place} mein abhi ${c.temperatureC}°C hai, ${c.conditions}. Aaj: ${dayLine(0)}.`, tool)
    return answer(`Right now in ${place} it's ${c.temperatureC}°C and ${c.conditions} (feels like ${c.feelsLikeC}°C). Today: ${dayLine(0)}.`, tool)
  }
  const lines = []
  for (let i = from; i <= to; i++) {
    const label = dayLabel(report.daily[i].date, today)
    lines.push(hi ? `${cap(label.hi)}: ${dayLine(i)}` : `${cap(label.en)}: ${dayLine(i)}`)
  }
  return answer(hi ? `${place} ka mausam. ${lines.join(". ")}.` : `Weather in ${place}. ${lines.join(". ")}.`, tool)
}

/** Wikipedia for "who/what is X", Wiktionary for word meanings. Never about someone in the user's own contacts. */
async function lookupAnswer(opts: { text: string; workspace: Workspace; fetchImpl?: typeof fetch }, answer: Answer, hi: boolean): Promise<QuickAnswer | null> {
  const l = parseLookup(opts.text)
  if (!l) return null
  if (l.kind === "define") {
    const d = await wiktionaryDefinition(l.word, opts.fetchImpl).catch(() => null)
    if (!d) return null
    const tool = { name: "web_search" as const, input: { query: `define ${l.word}`, news: false }, output: { provider: "wiktionary", results: [{ title: d.word, url: d.url, snippet: d.text }] } }
    return answer(hi ? `"${d.word}" ka matlab (${d.partOfSpeech}): ${d.text}` : `"${d.word}" (${d.partOfSpeech}): ${d.text}`, tool)
  }
  // "Who is Priya Sharma" means the Priya in their inbox, not a namesake on Wikipedia.
  const people = await opts.workspace.listContacts().catch(() => [])
  const entityWords = l.entity.toLowerCase().split(/\s+/)
  if (people.some((p) => p.name.toLowerCase().split(/\s+/).some((w) => w.length > 2 && entityWords.includes(w)))) return null
  const page = await wikipediaSummary(l.entity, opts.fetchImpl, { definite: l.definite }).catch(() => null)
  if (!page) return null
  const tool = { name: "web_search" as const, input: { query: l.entity, news: false }, output: { provider: "wikipedia", results: [{ title: page.title, url: page.url, snippet: page.text }] } }
  return answer(hi ? `Wikipedia ke mutabik: ${page.text}` : `From Wikipedia: ${page.text}`, tool)
}
