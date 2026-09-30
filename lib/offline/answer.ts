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

// Words the name patterns catch that aren't names: "a meeting on Friday", "emails from today", "kisi se".
const NOT_NAMES = new Set([
  ...["zdate", "0", "the", "my", "a", "an", "me", "you", "him", "her", "them", "this", "that", "any", "some", "mera", "meri", "mere", "kis", "kab", "kya", "aap", "main", "mai", "agla", "agli", "email", "mail", "meeting", "call", "event", "time", "inbox", "free"],
  ...["on", "in", "at", "for", "to", "about", "of", "by", "up", "with", "from", "into", "after", "before", "during", "next", "last", "this", "these", "those", "our", "your", "his", "their", "its", "it", "us", "we", "i", "and", "or", "is", "are", "am", "was", "be"],
  ...["today", "tonight", "tomorrow", "yesterday", "now", "later", "soon", "again", "anyone", "anybody", "someone", "somebody", "everyone", "everybody", "people", "all", "anything", "something", "everything", "nothing", "new", "unread", "work", "team", "home", "office"],
  ...["emails", "mails", "meetings", "calls", "events", "calendar", "schedule", "plan", "plans", "agenda", "week", "weekend", "morning", "evening", "afternoon", "night"],
  ...["aaj", "kal", "parso", "abhi", "kisi", "koi", "kaun", "kuch", "sab", "sabhi", "unse", "inse", "usse", "isse", "aapse", "mujhse", "humse", "din", "hafte", "subah", "shaam", "raat", "naya", "naye", "nayi", "ghar"],
])
const titleCase = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase())

/** "When do I meet Rahul" -> "rahul": filters events or emails by that person. */
function personIn(text: string): string | undefined {
  return [...nameWords(text)].find((w) => !NOT_NAMES.has(w) && w.length > 1)
}

/**
 * Whether the workspace knows someone by this name: a contact (people from the
 * inbox, sent mail and events count), or the owner. `null` when it can't tell.
 * A name nobody matches is more likely a misheard word than a person.
 */
async function knowsPerson(workspace: Workspace, person: string): Promise<boolean | null> {
  const people = await workspace.listContacts().catch(() => null)
  if (!people) return null
  const words = (s: string) => s.toLowerCase().split(/[^a-z]+/)
  return [...people, workspace.owner()].some((p) => words(p.name).includes(person) || words(p.email.split("@")[0]).includes(person))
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
  // Just after midnight, "tomorrow" or "yesterday" may be counted from the day that just ended.
  if (now.slice(11) < "04:00" && /\b(tomorrow|tomorow|tmrw|tmr|tonight|yesterday|kal|parso|parson)\b/i.test(opts.text)) return null

  if (intent === "datetime") {
    const asksTime = /\b(time|baje|samay|waqt)\b/i.test(opts.text) && !/\b(date|day|tarikh|taarikh|tareekh|month)\b/i.test(opts.text)
    if (asksTime) return parsed ? null : answer(hi ? `Abhi ${hhmm(now)} baje hain.` : `It's ${hhmm(now)}.`)
    if (parsed && parsed.from !== parsed.to) return null
    const date = parsed?.from ?? today
    const full = `${longDate(date)} ${date.slice(0, 4)}`
    // A day that's gone takes the past tense: "Yesterday was ...", "... tha".
    const [is, hai] = date < today ? ["was", "tha"] : ["is", "hai"]
    const rel = date === today ? ["Today", "Aaj"] : dayLabel(date, today).en === "tomorrow" ? ["Tomorrow", "Kal"] : dayLabel(date, today).en === "yesterday" ? ["Yesterday", "Kal"] : null
    if (rel) return answer(hi ? `${rel[1]} ${full} ${hai}.` : `${rel[0]} ${is} ${full}.`)
    const weekday = full.split(" ")[0]
    const rest = full.slice(weekday.length + 1)
    return answer(hi ? `${rest} ko ${weekday} ${hai}.` : `${rest} ${is} a ${weekday}.`)
  }

  if (intent === "weather") return weatherAnswer(opts, parsed, today, answer, hi)
  const person = personIn(opts.text)
  const withWhom = person ? titleCase(person) : undefined

  if (intent === "unread_email") {
    // The inbox search here has no dates: "emails from yesterday" would list them all.
    if (parsed) return null
    const unreadOnly = !person || /\b(unread|new|naya|nayi|naye)\b/i.test(opts.text)
    // One more than is shown, so "10+" means there really are more than ten.
    const input = { ...(person && { query: person }), unreadOnly, limit: 11 }
    const found: Email[] = await opts.workspace.listEmails(input)
    if (person && found.length === 0 && !(await knowsPerson(opts.workspace, person))) return null
    const emails = found.slice(0, 10)
    const tool = { name: "list_emails" as const, input, output: { emails: emails.map(emailSummary) } }
    if (emails.length === 0) {
      if (withWhom) return answer(hi ? `${withWhom} ka koi ${unreadOnly ? "naya " : ""}mail nahi hai.` : `No ${unreadOnly ? "unread " : ""}emails from ${withWhom}.`, tool)
      return answer(hi ? "Koi naya mail nahi hai." : "No unread emails. Your inbox is clear.", tool)
    }
    const top = emails.slice(0, 3).map((m) => (hi ? `${senderName(m.from)} se "${m.subject}"` : `${senderName(m.from)} about "${m.subject}"`))
    const count = found.length > 10 ? "10+" : String(emails.length)
    const kind = unreadOnly ? (hi ? "naye" : "unread") : ""
    if (hi) return answer(`Aapke ${count} ${kind} mail hain${withWhom ? ` ${withWhom} se` : ""}. ${emails.length > 3 ? "Latest: " : ""}${joinList(top, "aur")}.`.replace(/\s+/g, " "), tool)
    const noun = emails.length === 1 ? "email" : "emails"
    return answer(`You have ${count} ${kind} ${noun}${withWhom ? ` from ${withWhom}` : ""}. ${emails.length > 3 ? "The latest: " : ""}${joinList(top, "and")}.`.replace(/\s+/g, " "), tool)
  }

  if (intent === "next_event") {
    // "What's my next meeting tomorrow" looks only at that day; with no day named, the next two weeks.
    if (parsed && parsed.to < today) return null
    const from = parsed && parsed.from > today ? parsed.from : today
    const to = parsed ? parsed.to : addMinutes(`${today}T00:00`, 14 * 24 * 60).slice(0, 10)
    const input = { fromDate: from, toDate: to, ...(person && { query: person }) }
    const events = await opts.workspace.listEvents({ from: `${from}T00:00`, to: `${to}T23:59` }, person)
    if (person && events.length === 0 && !(await knowsPerson(opts.workspace, person))) return null
    const tool = { name: "list_events" as const, input, output: { events } }
    const next = [...events].sort((a, b) => a.start.localeCompare(b.start)).find((e) => e.start >= now && !isAllDay(e))
    if (!next) {
      const who = (en: boolean) => (withWhom ? (en ? `with ${withWhom} ` : `${withWhom} ke saath `) : "")
      if (parsed) {
        const left = parsed.from <= today
        if (hi) return answer(`${cap(parsed.hi)} ${who(false)}${left ? "aur " : ""}kuch nahi hai.`, tool)
        return answer(`Nothing ${left ? "else " : ""}${who(true)}on your calendar ${parsed.en}.`, tool)
      }
      if (hi) return answer(`Agle do hafton mein ${who(false)}kuch nahi hai.`, tool)
      return answer(`Nothing ${who(true)}on your calendar in the next two weeks.`, tool)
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
  // Free time in the past isn't free time.
  if (intent === "free_time" && range.from < today) return null
  const input = { fromDate: range.from, toDate: range.to, ...(person && { query: person }) }
  const events = await opts.workspace.listEvents({ from: `${range.from}T00:00`, to: `${range.to}T23:59` }, intent === "free_time" ? undefined : person)
  if (intent === "calendar_day" && person && events.length === 0 && !(await knowsPerson(opts.workspace, person))) return null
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
  // All-day events (a holiday, "OOO") don't block hours but are said alongside.
  const busy = events.filter((e) => !isAllDay(e)).sort((a, b) => a.start.localeCompare(b.start))
  const allDay = (d: string) => events.filter((e) => isAllDay(e) && e.start.slice(0, 10) <= d && e.end > `${d}T00:00`).map((e) => e.title)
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
    // Under half an hour left isn't "fully booked".
    if (range.from === today && minutesBetween(now, `${today}T19:00`) < 30) return answer(hi ? "Aaj ke working hours (9 se 7) khatam hone wale hain. Kal ke liye poochho?" : "Today's working hours (9:00 to 19:00) are almost over. Want tomorrow instead?", tool)
    const w = perDay[0].windows
    const titles = allDay(range.from)
    const note = titles.length === 0 ? "" : hi ? ` Poora din: ${joinList(titles, "aur")}.` : ` All day: ${joinList(titles, "and")}.`
    if (w.length === 0) return answer((hi ? `${cap(range.hi)} 9 se 7 ke beech koi free time nahi hai.` : `You're fully booked ${range.en} between 9:00 and 19:00.`) + note, tool)
    return answer((hi ? `${cap(range.hi)} aap ${joinList(w, "aur")} free ho.` : `${cap(range.en)} you're free ${joinList(w, "and")}.`) + note, tool)
  }
  const parts = perDay.map(({ d, windows }) => {
    const titles = allDay(d)
    const note = titles.length === 0 ? "" : hi ? ` (poora din: ${titles.join(", ")})` : ` (all day: ${titles.join(", ")})`
    const over = d === today && minutesBetween(now, `${d}T19:00`) < 30
    return `${shortDate(d)}: ${windows.length ? windows.join(", ") : over ? (hi ? "working hours khatam" : "working hours over") : hi ? "koi free time nahi" : "fully booked"}${note}`
  })
  return answer(hi ? `${cap(range.hi)} aapka free time: ${parts.join("; ")}.` : `Your free time ${range.en}: ${parts.join("; ")}.`, tool)
}

type Answer = (text: string, tool?: QuickAnswer["tool"]) => QuickAnswer
const sameName = (a: string, b: string) => a.toLowerCase().replace(/[^a-z]/g, "") === b.toLowerCase().replace(/[^a-z]/g, "")

/** Open-Meteo for a named city, today to six days ahead. No city, no answer: there's no location to assume. */
async function weatherAnswer(opts: { text: string; fetchImpl?: typeof fetch }, parsed: DateRange | undefined, today: string, answer: Answer, hi: boolean): Promise<QuickAnswer | null> {
  const asked = placeIn(opts.text)
  if (!asked) return null
  // "Paris, Texas": the geocoder takes a name, and its answer must be in that region.
  const [city, region] = asked.split(", ")
  const offset = (d: string) => Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
  const from = parsed ? offset(parsed.from) : 0
  const to = parsed ? offset(parsed.to) : 0
  if (from < 0 || to > 6) return null
  // The forecast starts on the city's own date, which can be a day either side
  // of the user's: fetch a day extra and pick days by date, never by position.
  const days = Math.min(to + 2, 7)
  const report = await getWeather(city, days, opts.fetchImpl).catch(() => null)
  // The geocoder returns its best guess for anything; only an exact place name counts.
  const [place, ...within] = report?.location.split(/\s*,\s*/) ?? []
  if (!report || !place || !sameName(place, city)) return null
  if (region && !within.some((w) => sameName(w, region))) return null
  // Only well-known cities: "Hurricane ka mausam" shouldn't become the weather in Hurricane, Utah.
  if ((report.population ?? 0) < 100_000) return null
  // Said in full, so "Paris" can't be taken for the wrong one.
  const where = report.location
  const tool = { name: "get_weather" as const, input: { city, days }, output: summarizeWeather(report) }
  const rain = (c: number | null) => (c === null ? "" : hi ? `, barish ka chance ${c}%` : `, ${c}% chance of rain`)
  const addDay = (n: number) => addMinutes(`${today}T00:00`, n * 24 * 60).slice(0, 10)
  const dayLine = (date: string) => {
    const d = report.daily.find((x) => x.date === date)
    if (!d) return null
    return hi ? `${d.conditions}, ${d.minC} se ${d.maxC}°C${rain(d.rainChance)}` : `${d.conditions}, ${d.minC} to ${d.maxC}°C${rain(d.rainChance)}`
  }
  if (!parsed || (from === 0 && to === 0 && !/\b(today|aaj|aj)\b/i.test(opts.text))) {
    const c = report.current
    // Where it's already tomorrow, "today" has gone from the forecast: just the current conditions.
    const line = dayLine(today)
    if (hi) return answer(`${where} mein abhi ${c.temperatureC}°C hai, ${c.conditions}.${line ? ` Aaj: ${line}.` : ""}`, tool)
    return answer(`Right now in ${where} it's ${c.temperatureC}°C and ${c.conditions} (feels like ${c.feelsLikeC}°C).${line ? ` Today: ${line}.` : ""}`, tool)
  }
  const lines = []
  for (let i = from; i <= to; i++) {
    const date = addDay(i)
    const line = dayLine(date)
    if (!line) return null
    const label = dayLabel(date, today)
    lines.push(hi ? `${cap(label.hi)}: ${line}` : `${cap(label.en)}: ${line}`)
  }
  return answer(hi ? `${where} ka mausam. ${lines.join(". ")}.` : `Weather in ${where}. ${lines.join(". ")}.`, tool)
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
  // "Who is Priya Sharma" means the Priya in their inbox, not a namesake on
  // Wikipedia, and the owner's own name means them. If the contacts can't be
  // checked, it can't be ruled out.
  const people = await opts.workspace.listContacts().catch(() => null)
  if (!people) return null
  const entityWords = l.entity.toLowerCase().split(/\s+/)
  if ([...people, opts.workspace.owner()].some((p) => p.name.toLowerCase().split(/\s+/).some((w) => w.length > 2 && entityWords.includes(w)))) return null
  const page = await wikipediaSummary(l.entity, opts.fetchImpl, { definite: l.definite }).catch(() => null)
  if (!page) return null
  const tool = { name: "web_search" as const, input: { query: l.entity, news: false }, output: { provider: "wikipedia", results: [{ title: page.title, url: page.url, snippet: page.text }] } }
  // "Java" is an island, a language and a coffee: say which one this is.
  if (page.ambiguous) return answer(hi ? `Wikipedia ke "${page.title}" page ke mutabik (is naam ke aur matlab bhi hain): ${page.text}` : `From Wikipedia's "${page.title}" page (the name has other meanings too): ${page.text}`, tool)
  return answer(hi ? `Wikipedia ke mutabik: ${page.text}` : `From Wikipedia: ${page.text}`, tool)
}
