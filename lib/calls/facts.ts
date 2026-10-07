// Everything the morning call may say, worked out by code before any model is
// involved: today's schedule, free time, clashes, back-to-back runs, which
// emails belong to which meeting, and a ranked "needs attention" list. The
// script writer may only rephrase these facts; the checker enforces it.

import type { AttentionItem } from "@/lib/db/schema"
import { findConflicts } from "@/lib/scheduling"
import { minutesBetween } from "@/lib/time"
import type { WeatherReport } from "@/lib/weather"
import type { CalendarEvent, Email } from "@/lib/workspace/types"
import { spokenTime } from "./schedule"
import { looksLikePhishing } from "@/lib/briefing"

export type Category = "urgent" | "needs_reply" | "fyi" | "newsletter" | "phishing"

export interface FactEvent {
  id: string
  title: string
  start: string
  end: string
  /** Spoken start and end: "4 PM", "10:30 AM". */
  at: string
  until: string
  location?: string
  joinUrl?: string
  url?: string
}

export interface FactEmail {
  id: string
  /** Display name ("Priya Sharma"), never the address. */
  from: string
  subject: string
  category: Category
  /** One line from triage (or the subject when triage hasn't run). */
  summary: string
  /** The meeting today this email is about, if any. */
  relatedEvent?: { title: string; at: string }
  draftReady: boolean
}

export interface CallFacts {
  firstName: string
  date: string
  /** "Tuesday 29 September". */
  dateSpoken: string
  callAt: string
  events: FactEvent[]
  allDay: string[]
  freeBlocks: { from: string; to: string }[]
  /** Spoken end of the last meeting. */
  dayEnds?: string
  emails: FactEmail[]
  counts: { unread: number; urgent: number; needsReply: number; fyi: number; phishing: number }
  /** Requests (drafted replies and the like) waiting for approval. */
  waiting: number
  weather?: { place: string; conditions: string; minC: number; maxC: number; rainChance: number | null }
  attention: AttentionItem[]
  /** "Good morning" / "Good afternoon" / "Good evening", for the call's own time. */
  greeting: string
  partOfDay: "morning" | "afternoon" | "evening"
  /** Meetings today that were already over by the call (not spoken one by one). */
  earlier: number
  /** The calendar or inbox couldn't be read (never say "clear" then). */
  calendarUnavailable: boolean
  inboxUnavailable: boolean
  /** The Google connection has expired: the user has to reconnect (not a passing hiccup). */
  reconnect?: boolean
  /** More unread mail than was fetched: say "at least". */
  unreadAtLeast: boolean
  /** Nothing unread: the latest emails, newest first, so the inbox section still says something useful. */
  recap: { from: string; subject: string; when: string }[]
  /** People who wrote back to emails Vaani sent for the user since the last call. */
  replies: { name: string; subject: string; summary: string }[]
  /** Promises due today or overdue: the user's own, and others'. */
  promises: { who: "me" | "them"; line: string }[]
  /** Whose birthday it is today. */
  birthdays: string[]
  /** To-do items due today. */
  todos: string[]
  /** Trips and shows today ("Train 12951 to Mumbai leaves at 6:40 AM... PNR ..."). */
  trips: string[]
  /** A headline for each topic the user picked (untrusted: from the web). */
  news: { topic: string; headline: string; source: string }[]
}

export interface FactsInput {
  ownerName: string
  /** Local "YYYY-MM-DDTHH:mm" the call rings at. */
  callAt: string
  /** Today's events, any order. */
  events: CalendarEvent[]
  unread: Email[]
  /** The most recent primary emails (read or not), for a recap when nothing is unread. */
  recent?: Email[]
  /** Triage results by email id. */
  triage: Map<string, { category: Category; summary: string; hasDraft: boolean }>
  waiting: number
  weather?: WeatherReport | null
  /** False when the calendar or inbox couldn't be fetched. */
  calendarOk?: boolean
  inboxOk?: boolean
  /** The unread list hit its limit: there may be more. */
  unreadCapped?: boolean
  /** Google said the connection has expired. */
  reconnect?: boolean
  /** People who wrote back to emails Vaani sent (their own words, untrusted). */
  replies?: { name: string; subject: string; summary: string }[]
  /** Promises due today or overdue ("You: send Rahul the deck, due today"). */
  promises?: { who: "me" | "them"; line: string }[]
  /** Whose birthday it is on the call's day (names from contacts). */
  birthdays?: string[]
  /** To-do items due today or before. */
  todos?: string[]
  /** Today's trips and shows, as lines. */
  trips?: string[]
  /** Headlines for the user's topics. */
  news?: { topic: string; headline: string; source: string }[]
}

/** All day, or long enough (or started earlier) that it isn't a meeting at a time today. */
const isAllDay = (e: CalendarEvent, date: string) => minutesBetween(e.start, e.end) >= 24 * 60 || e.start < `${date}T00:00`
const hhmm = (local: string) => local.slice(11, 16)
const displayName = (from: string) => spoken(from.replace(/<.*>/, "").replace(/"/g, "")) || from.split("@")[0]
const address = (from: string) => (/<([^>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase()

/** "this morning", "yesterday", "on Monday": when an email came, relative to the call's day. */
function spokenWhen(receivedAt: string, today: string): string {
  const day = receivedAt.slice(0, 10)
  if (day === today) return Number(receivedAt.slice(11, 13)) < 12 ? "this morning" : "today"
  const diff = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000)
  if (diff === 1) return "yesterday"
  if (diff < 7) return `on ${new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" })}`
  return "last week"
}

/** Text safe to say out loud: no markdown-ish symbols, single spaces. */
export const spoken = (s: string) => s.replace(/[#*_`>|~]+/g, " ").replace(/\s+/g, " ").trim()

/** A location as it's said: a video link becomes "Google Meet" / "Zoom", any other link is dropped. */
export function spokenPlace(location?: string): string | undefined {
  const l = location?.trim()
  if (!l) return undefined
  if (/https?:\/\/|www\.|\b[a-z0-9-]+\.(com|us|io|net|org)\/\S+/i.test(l)) {
    if (/meet\.google\./i.test(l)) return "Google Meet"
    if (/zoom\.(us|com)/i.test(l)) return "Zoom"
    if (/teams\.(microsoft|live)\./i.test(l)) return "Microsoft Teams"
    if (/webex\./i.test(l)) return "Webex"
    return undefined
  }
  return spoken(l).slice(0, 80) || undefined
}

const STOP = new Set(["with", "from", "about", "your", "this", "that", "have", "will", "just", "meeting", "call", "sync", "today", "tomorrow", "update", "updated", "please", "re", "fwd"])
const words = (s: string) => new Set((s.toLowerCase().match(/[a-z][a-z0-9]{3,}/g) ?? []).filter((w) => !STOP.has(w)))
/** Bulk mail that slipped into the Primary tab: a list sender and the usual footer. */
const BULK_SENDER = /(?:^|[<\s"])(?:no-?reply|newsletters?|news|digest|marketing|promo(?:tions)?|offers|deals|hello|info|updates|team)@/i
const BULK_TEXT = /unsubscribe|view (?:it |this )?in (?:your |a )?browser|manage (?:your )?(?:email )?preferences|you(?:'re| are) receiving this/i

/** A category from the code's own rules, for mail the model hasn't sorted: phishing first, then bulk mail. */
export function ruleCategory(m: Pick<Email, "from" | "subject" | "body">): Category {
  if (looksLikePhishing(m)) return "phishing"
  if (BULK_SENDER.test(m.from) && BULK_TEXT.test(`${m.subject} ${m.body}`)) return "newsletter"
  return "fyi"
}

/** Sender "first names" that are really words (newsletters, teams, bots). */
const NOT_NAMES = new Set(["the", "team", "info", "noreply", "support", "hello", "admin", "news", "mail", "service", "notifications", "google", "linkedin", "github", "your", "customer", "billing", "account"])

/**
 * How strongly this email is about this meeting: 3 when the subject names it,
 * 2 when the sender's first name is in its title, 1 when the sender is an
 * attendee, 0 when unrelated.
 */
export function relatedScore(email: Email, event: CalendarEvent): number {
  const shared = [...words(email.subject)].filter((w) => words(event.title).has(w))
  if (shared.length >= 2) return 3
  // Clean the name first: a non-Latin name must not become an empty pattern that matches everything.
  const first = (displayName(email.from).split(/\s+/)[0] ?? "").toLowerCase().replace(/[^a-z]/g, "")
  if (first.length >= 3 && !NOT_NAMES.has(first) && new RegExp(`\\b${first}\\b`, "i").test(event.title)) return 2
  const addr = address(email.from)
  if (addr.includes("@") && (event.attendees ?? []).some((a) => address(a) === addr)) return 1
  return 0
}

/** Is this email about this meeting? Same person, or the subject names the meeting. */
export const relatedTo = (email: Email, event: CalendarEvent) => relatedScore(email, event) > 0

const RANK: Record<Category, number> = { urgent: 0, needs_reply: 1, fyi: 2, newsletter: 3, phishing: 4 }

export function buildCallFacts(i: FactsInput): CallFacts {
  const date = i.callAt.slice(0, 10)
  const allTimed = i.events.filter((e) => !isAllDay(e, date)).sort((a, b) => a.start.localeCompare(b.start))
  // Only what's still ahead (or under way) at the call: an evening call doesn't read out the morning.
  const timed = allTimed.filter((e) => e.end > i.callAt)
  const events: FactEvent[] = timed.map((e) => ({ id: e.id, title: spoken(e.title) || "Untitled", start: e.start, end: e.end, at: spokenTime(hhmm(e.start)), until: spokenTime(hhmm(e.end)), location: spokenPlace(e.location), joinUrl: e.joinUrl, url: e.url }))

  // Free blocks of an hour or more in a 9-to-7 day, from the call time on.
  const freeBlocks: { from: string; to: string }[] = []
  let cursor = `${date}T09:00` > i.callAt ? `${date}T09:00` : i.callAt
  const close = `${date}T19:00`
  for (const e of timed) {
    if (e.end <= cursor || e.start >= close) continue
    if (minutesBetween(cursor, e.start) >= 60) freeBlocks.push({ from: spokenTime(hhmm(cursor)), to: spokenTime(hhmm(e.start)) })
    if (e.end > cursor) cursor = e.end
  }
  if (cursor < close && minutesBetween(cursor, close) >= 60) freeBlocks.push({ from: spokenTime(hhmm(cursor)), to: spokenTime(hhmm(close)) })

  const emails: FactEmail[] = i.unread
    .map((m) => {
      const t = i.triage.get(m.id)
      // Not sorted by the model yet (it arrived just now, or a busy morning): the code's own rules, never "plain news".
      const category: Category = t?.category ?? ruleCategory(m)
      // The meeting it's most clearly about (the earliest, on a tie).
      let related: CalendarEvent | undefined
      let best = 0
      if (category !== "phishing") {
        for (const e of timed) {
          const score = relatedScore(m, e)
          if (score > best) [related, best] = [e, score]
        }
      }
      return {
        id: m.id,
        from: displayName(m.from),
        subject: spoken(m.subject) || "no subject",
        category,
        summary: spoken(t?.summary || m.subject) || "no subject",
        relatedEvent: related ? { title: related.title, at: spokenTime(hhmm(related.start)) } : undefined,
        draftReady: Boolean(t?.hasDraft),
      }
    })
    .sort((a, b) => RANK[a.category] - RANK[b.category] || Number(Boolean(b.relatedEvent)) - Number(Boolean(a.relatedEvent)))
    // Newsletters never make the call, not even as a count.
    .filter((m) => m.category !== "newsletter")

  const count = (c: Category) => emails.filter((e) => e.category === c).length
  const counts = { unread: emails.length, urgent: count("urgent"), needsReply: count("needs_reply"), fyi: count("fyi"), phishing: count("phishing") }

  // The forecast for the call's own day only: never yesterday's or tomorrow's.
  const day = i.weather?.daily.find((d) => d.date === date)
  const weather = i.weather && day ? { place: i.weather.location.split(",")[0], conditions: day.conditions, minC: day.minC, maxC: day.maxC, rainChance: day.rainChance } : undefined

  const hour = Number(i.callAt.slice(11, 13))
  const partOfDay = hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening"
  const facts: CallFacts = {
    firstName: i.ownerName.split(" ")[0] || i.ownerName,
    date,
    dateSpoken: new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }),
    callAt: i.callAt,
    events,
    allDay: i.events.filter((e) => isAllDay(e, date)).map((e) => spoken(e.title) || "Untitled"),
    freeBlocks,
    dayEnds: events.length ? spokenTime(hhmm(timed.reduce((a, e) => (e.end > a ? e.end : a), timed[0].end))) : undefined,
    emails: emails.slice(0, 8),
    counts,
    waiting: i.waiting,
    weather,
    attention: [],
    greeting: `Good ${partOfDay}`,
    partOfDay,
    earlier: allTimed.length - timed.length,
    calendarUnavailable: i.calendarOk === false,
    inboxUnavailable: i.inboxOk === false,
    ...(i.reconnect && { reconnect: true }),
    unreadAtLeast: Boolean(i.unreadCapped) && emails.length > 0,
    recap: emails.length === 0 ? (i.recent ?? []).slice(0, 3).map((m) => ({ from: displayName(m.from), subject: spoken(m.subject) || "no subject", when: spokenWhen(m.receivedAt, date) })) : [],
    news: (i.news ?? []).slice(0, 3).map((n) => ({ topic: spoken(n.topic).slice(0, 40), headline: spoken(n.headline).replace(/[.\s]+$/, "").slice(0, 160), source: spoken(n.source).slice(0, 40) })).filter((n) => n.headline),
    trips: (i.trips ?? []).slice(0, 2).map((t) => spoken(t)).filter(Boolean),
    todos: (i.todos ?? []).slice(0, 3).map((t) => spoken(t)).filter(Boolean),
    birthdays: (i.birthdays ?? []).slice(0, 3).map((n) => spoken(n)).filter(Boolean),
    promises: (i.promises ?? []).slice(0, 3).map((p) => ({ who: p.who, line: spoken(p.line).replace(/[.\s]+$/, "") })),
    replies: (i.replies ?? []).slice(0, 3).map((r) => ({ name: spoken(r.name).split(" ")[0] || "Someone", subject: spoken(r.subject).replace(/^(re|fwd?):\s*/i, "") || "your email", summary: spoken(r.summary).replace(/[.\s]+$/, "") })),
  }
  facts.attention = attentionFor(facts, timed)
  return facts
}

/** What to say first, most important first, at most three. */
export function attentionFor(f: CallFacts, timed: CalendarEvent[]): AttentionItem[] {
  const items: (AttentionItem & { rank: number })[] = []
  const seen = new Set<string>()

  // Each overlapping pair once (timed is sorted by start).
  timed.forEach((e, i) => {
    for (const o of findConflicts(timed.slice(i + 1), e.start, e.end)) {
      items.push({ rank: 0, kind: "clash", title: "Two meetings overlap", detail: `${e.title} and ${o.title} overlap at ${spokenTime(hhmm(o.start))}.` })
    }
  })
  for (const m of f.emails) {
    if (m.relatedEvent && m.category !== "newsletter" && m.category !== "phishing") {
      seen.add(m.id)
      items.push({ rank: 1, kind: "meeting_email", title: `${m.from}, before your ${m.relatedEvent.at} meeting`, detail: `${m.from} emailed about "${m.subject}", which is for ${m.relatedEvent.title} at ${m.relatedEvent.at}.` })
    }
  }
  for (const m of f.emails) {
    if (m.category === "urgent" && !seen.has(m.id)) items.push({ rank: 2, kind: "urgent", title: `Urgent from ${m.from}`, detail: `${m.from}: ${m.summary.replace(/[.\s]+$/, "")}.` })
  }
  // A train or flight today comes before nearly everything.
  for (const t of f.trips) items.push({ rank: 0.5, kind: "travel", title: "Trip today", detail: t })
  // Someone answered what Vaani sent for the user: what they said, once.
  for (const r of f.replies) items.push({ rank: 2.5, kind: "reply", title: `${r.name} replied`, detail: `${r.name} replied about ${r.subject}: ${r.summary}.` })
  if (f.todos.length) items.push({ rank: 3.3, kind: "todo", title: "On your list for today", detail: `On your to-do list for today: ${f.todos.length === 1 ? f.todos[0] : `${f.todos.slice(0, -1).join(", ")} and ${f.todos.at(-1)}`}.` })
  // Birthdays: easy to forget, nice to remember.
  if (f.birthdays.length) items.push({ rank: 3.4, kind: "birthday", title: "Birthday today", detail: f.birthdays.length === 1 ? `It's ${f.birthdays[0]}'s birthday today.` : `It's the birthday of ${f.birthdays.slice(0, -1).join(", ")} and ${f.birthdays.at(-1)} today.` })
  // Promises due: the user's own first ("You said you'd send Rahul the deck today").
  for (const p of f.promises) items.push({ rank: p.who === "me" ? 3.5 : 3.6, kind: "promise", title: p.who === "me" ? "You promised" : "Overdue promise", detail: `${p.line}.` })
  const first = f.events.find((e) => e.start >= f.callAt)
  if (first && minutesBetween(f.callAt, first.start) <= 60) {
    const which = f.earlier > 0 || f.events[0] !== first ? "next" : "first"
    items.push({ rank: 3, kind: "soon", title: `${first.title} at ${first.at}`, detail: `Your ${which} meeting, ${first.title}, starts at ${first.at}.` })
  }
  if (f.counts.phishing) {
    items.push({ rank: 4, kind: "phishing", title: "Possible phishing", detail: f.counts.phishing === 1 ? "One email looks like phishing, so don't act on it." : `${f.counts.phishing} emails look like phishing, so don't act on them.` })
  }
  // Three or more meetings with under ten minutes between them.
  let run: FactEvent[] = []
  for (const e of f.events) {
    const last = run.at(-1)
    if (last && minutesBetween(last.end, e.start) < 10) run.push(e)
    else {
      if (run.length >= 3) break
      run = [e]
    }
  }
  if (run.length >= 3) items.push({ rank: 5, kind: "back_to_back", title: "Back to back", detail: `From ${run[0].at} to ${run.at(-1)!.until} you're back to back with no break.` })
  if (f.waiting) items.push({ rank: 6, kind: "approval", title: "Waiting for your OK", detail: f.waiting === 1 ? "One drafted reply is waiting for your OK." : `${f.waiting} drafted replies are waiting for your OK.` })

  return items
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 3)
    .map(({ kind, title, detail }) => ({ kind, title, detail }))
}
