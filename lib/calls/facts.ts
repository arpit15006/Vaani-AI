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
  counts: { unread: number; urgent: number; needsReply: number; fyi: number; newsletter: number; phishing: number }
  /** Requests (drafted replies and the like) waiting for approval. */
  waiting: number
  weather?: { place: string; conditions: string; minC: number; maxC: number; rainChance: number | null }
  attention: AttentionItem[]
}

export interface FactsInput {
  ownerName: string
  /** Local "YYYY-MM-DDTHH:mm" the call rings at. */
  callAt: string
  /** Today's events, any order. */
  events: CalendarEvent[]
  unread: Email[]
  /** Triage results by email id. */
  triage: Map<string, { category: Category; summary: string; hasDraft: boolean }>
  waiting: number
  weather?: WeatherReport | null
}

const isAllDay = (e: CalendarEvent) => e.start.endsWith("T00:00") && minutesBetween(e.start, e.end) >= 24 * 60
const hhmm = (local: string) => local.slice(11, 16)
const displayName = (from: string) => from.replace(/<.*>/, "").replace(/"/g, "").trim() || from.split("@")[0]
const address = (from: string) => (/<([^>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase()

const STOP = new Set(["with", "from", "about", "your", "this", "that", "have", "will", "just", "meeting", "call", "sync", "today", "tomorrow", "update", "updated", "please", "re", "fwd"])
const words = (s: string) => new Set((s.toLowerCase().match(/[a-z][a-z0-9]{3,}/g) ?? []).filter((w) => !STOP.has(w)))

/** Is this email about this meeting? Same person, or the subject names the meeting. */
export function relatedTo(email: Email, event: CalendarEvent): boolean {
  const addr = address(email.from)
  if ((event.attendees ?? []).some((a) => a.toLowerCase().includes(addr))) return true
  const first = displayName(email.from).split(/\s+/)[0]?.toLowerCase()
  if (first && first.length >= 3 && new RegExp(`\\b${first.replace(/[^a-z]/g, "")}\\b`, "i").test(event.title)) return true
  const shared = [...words(email.subject)].filter((w) => words(event.title).has(w))
  return shared.length >= 2
}

const RANK: Record<Category, number> = { urgent: 0, needs_reply: 1, fyi: 2, newsletter: 3, phishing: 4 }

export function buildCallFacts(i: FactsInput): CallFacts {
  const date = i.callAt.slice(0, 10)
  const timed = i.events.filter((e) => !isAllDay(e)).sort((a, b) => a.start.localeCompare(b.start))
  const events: FactEvent[] = timed.map((e) => ({ id: e.id, title: e.title, start: e.start, end: e.end, at: spokenTime(hhmm(e.start)), until: spokenTime(hhmm(e.end)), location: e.location, joinUrl: e.joinUrl, url: e.url }))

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
      const category: Category = t?.category ?? "fyi"
      const related = category === "phishing" ? undefined : timed.find((e) => relatedTo(m, e))
      return {
        id: m.id,
        from: displayName(m.from),
        subject: m.subject,
        category,
        summary: t?.summary || m.subject,
        relatedEvent: related ? { title: related.title, at: spokenTime(hhmm(related.start)) } : undefined,
        draftReady: Boolean(t?.hasDraft),
      }
    })
    .sort((a, b) => RANK[a.category] - RANK[b.category] || Number(Boolean(b.relatedEvent)) - Number(Boolean(a.relatedEvent)))

  const count = (c: Category) => emails.filter((e) => e.category === c).length
  const counts = { unread: emails.length, urgent: count("urgent"), needsReply: count("needs_reply"), fyi: count("fyi"), newsletter: count("newsletter"), phishing: count("phishing") }

  const day = i.weather?.daily.find((d) => d.date === date) ?? i.weather?.daily[0]
  const weather = i.weather && day ? { place: i.weather.location.split(",")[0], conditions: day.conditions, minC: day.minC, maxC: day.maxC, rainChance: day.rainChance } : undefined

  const facts: CallFacts = {
    firstName: i.ownerName.split(" ")[0] || i.ownerName,
    date,
    dateSpoken: new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }),
    callAt: i.callAt,
    events,
    allDay: i.events.filter(isAllDay).map((e) => e.title),
    freeBlocks,
    dayEnds: events.length ? spokenTime(hhmm(timed.reduce((a, e) => (e.end > a ? e.end : a), timed[0].end))) : undefined,
    emails: emails.slice(0, 8),
    counts,
    waiting: i.waiting,
    weather,
    attention: [],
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
  const first = f.events.find((e) => e.start >= f.callAt)
  if (first && minutesBetween(f.callAt, first.start) <= 60) {
    items.push({ rank: 3, kind: "soon", title: `${first.title} at ${first.at}`, detail: `Your first meeting, ${first.title}, starts at ${first.at}.` })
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
