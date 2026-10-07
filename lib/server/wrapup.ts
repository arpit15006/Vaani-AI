// The evening wrap-up: a one-minute "call" at night, written by code (no model): what happened today,
// what's still waiting, and how tomorrow starts, then "Want me to move anything?". It plays on the
// call screen, so the user can answer it ("move my 10 am to the afternoon").

import type { Db } from "mongodb"
import { spokenTime } from "@/lib/calls/schedule"
import { collections } from "@/lib/db/mongo"
import type { CallBriefingDoc, CallSection, SessionDoc } from "@/lib/db/schema"
import { isAllDay } from "@/lib/scheduling"
import { addMinutes, localToInstant, nowLocal } from "@/lib/time"
import { firstName } from "@/lib/voice/outbound-rules"
import { birthdaysFor } from "./birthdays"
import { digestToday, notice } from "./notices"
import { promiseLine } from "./promises"
import { buildWorkspace } from "./workspace"

export const WRAP_DEFAULT_TIME = "21:00"
/** "wrap-2026-10-07": the wrap-up for that day, as the call screen asks for it. */
export const isWrapId = (id: unknown): id is string => typeof id === "string" && /^wrap-\d{4}-\d{2}-\d{2}$/.test(id)
export const wrapSettings = (s: Pick<SessionDoc, "wrapUp">) => ({ enabled: s.wrapUp?.enabled ?? true, time: s.wrapUp?.time ?? WRAP_DEFAULT_TIME })

const plural = (n: number, one: string, many = `${one}s`) => `${n === 1 ? "one" : n} ${n === 1 ? one : many}`
const list = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`)
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const clean = (s: string) => s.replace(/[#*_`>|~]+/g, " ").replace(/\s+/g, " ").trim()

export interface WrapFacts {
  firstName: string
  /** Meetings today that are over. */
  met: string[]
  promisesDone: number
  itemsDone: number
  /** Promises due by tomorrow, as lines ("You: Send the deck, due tomorrow"). */
  pending: string[]
  todosLeft: number
  approvals: number
  /** Emails waiting three days or more for an answer. */
  unanswered: number
  tomorrow: { first?: { title: string; at: string }; count: number; birthdays: string[] }
  /** Updates bundled into the wrap-up today (their titles). */
  bundled?: string[]
}

/** The wrap-up's words, from the facts alone. */
/** "Rahul replied, Priya's birthday and 2 more": at most three named, the rest counted. */
function bundledLine(titles: string[]): string {
  const shown = titles.length > 4 ? 3 : titles.length
  const named = titles.slice(0, shown).map((t) => t.replace(/[.?!\s]+$/, ""))
  return list(titles.length > shown ? [...named, `${titles.length - shown} more`] : named)
}

export function wrapScript(f: WrapFacts): CallSection[] {
  const s: CallSection[] = [{ id: "hello", title: "Good evening", text: `Good evening, ${f.firstName}. Here's your wrap-up for today.` }]
  const did = [
    f.met.length ? `You had ${plural(f.met.length, "meeting")}${f.met.length <= 3 ? `: ${list(f.met)}` : ""}.` : "No meetings today.",
    f.promisesDone ? cap(`${plural(f.promisesDone, "promise")} marked done.`) : "",
    f.itemsDone ? cap(`${plural(f.itemsDone, "thing")} ticked off your lists.`) : "",
  ].filter(Boolean)
  s.push({ id: "today", title: "Today", text: did.join(" ") })
  const waiting = [
    ...f.pending.slice(0, 3).map((p) => `${p.replace(/[.\s]+$/, "")}.`),
    f.todosLeft ? cap(`${plural(f.todosLeft, "thing")} still on your to-do list.`) : "",
    f.approvals ? cap(`${plural(f.approvals, "request")} waiting for your OK.`) : "",
    f.unanswered ? cap(`${plural(f.unanswered, "email")} still without an answer.`) : "",
    f.bundled?.length ? `Today's updates: ${bundledLine(f.bundled)}.` : "",
  ].filter(Boolean)
  if (waiting.length) s.push({ id: "attention", title: "Still waiting", text: waiting.join(" ") })
  const t = f.tomorrow
  const ahead = [
    t.first ? `Tomorrow starts with ${t.first.title} at ${t.first.at}${t.count > 1 ? `, and you have ${plural(t.count, "meeting")} in all` : ""}.` : "Tomorrow's calendar is clear so far.",
    t.birthdays.length ? `It's ${list(t.birthdays)}'s birthday tomorrow.` : "",
    "Anything worth keeping from today? Say \u201cadd to my journal\u201d and tell me. Or ask me to move something for tomorrow.",
  ].filter(Boolean)
  s.push({ id: "close", title: "Tomorrow", text: ahead.join(" ") })
  return s
}

/** Reads everything the wrap-up says (calendar, promises, lists, requests, replies). */
export async function wrapFacts(db: Db, session: SessionDoc, now = new Date()): Promise<WrapFacts> {
  const tz = session.timeZone
  const local = nowLocal(tz, now)
  const today = local.slice(0, 10)
  const tomorrow = addMinutes(`${today}T00:00`, 24 * 60).slice(0, 10)
  const ws = buildWorkspace(session, tz)
  const owner = ws.owner()
  const dayStart = localToInstant(`${today}T00:00`, tz)
  const [events, ahead, promisesDone, itemsDone, pending, todosLeft, approvals, unanswered, birthdays] = await Promise.all([
    ws.listEvents({ from: `${today}T00:00`, to: `${today}T23:59` }).catch(() => []),
    ws.listEvents({ from: `${tomorrow}T00:00`, to: `${tomorrow}T23:59` }).catch(() => []),
    collections(db).promises.countDocuments({ sessionId: session._id, status: "done", updatedAt: { $gte: dayStart } }),
    collections(db).listItems.countDocuments({ sessionId: session._id, done: true, updatedAt: { $gte: dayStart } }),
    collections(db).promises.find({ sessionId: session._id, status: "open", due: { $lte: tomorrow } }).sort({ due: 1 }).limit(3).toArray(),
    collections(db).listItems.countDocuments({ sessionId: session._id, list: "to-do", done: false }),
    collections(db).proposals.countDocuments({ sessionId: session._id, status: "pending" }),
    collections(db).awaitingReplies.countDocuments({ sessionId: session._id, status: "waiting", expects: true, sentAt: { $lt: new Date(now.getTime() - 3 * 86_400_000) } }),
    birthdaysFor(db, session, 1, now).catch(() => []),
  ])
  const bundled = await digestToday(db, session._id, dayStart).catch(() => [])
  const timedAhead = ahead.filter((e) => !isAllDay(e)).sort((a, b) => a.start.localeCompare(b.start))
  return {
    firstName: firstName(session.google?.name || owner.name),
    met: events.filter((e) => !isAllDay(e) && e.end <= local).map((e) => clean(e.title)).slice(0, 8),
    promisesDone,
    itemsDone,
    pending: pending.map((p) => clean(promiseLine(p, today))),
    todosLeft,
    approvals,
    unanswered,
    bundled,
    tomorrow: { ...(timedAhead[0] && { first: { title: clean(timedAhead[0].title), at: spokenTime(timedAhead[0].start.slice(11, 16)) } }), count: timedAhead.length, birthdays: birthdays.filter((b) => b.date === tomorrow).map((b) => firstName(b.name)) },
  }
}

/** The day's wrap-up, made once (kept for two days), as the call screen plays it. */
export async function wrapUpFor(db: Db, session: SessionDoc, date: string, now = new Date()): Promise<CallBriefingDoc> {
  const _id = `${session._id}:wrap-${date}`
  const col = collections(db).callBriefings
  const kept = await col.findOne({ _id, status: "ready" })
  // Made again if asked for later the same evening: it says what's true now.
  if (kept && now.getTime() - (kept.preparedAt?.getTime() ?? 0) < 30 * 60_000) return kept
  const f = await wrapFacts(db, session, now)
  const local = nowLocal(session.timeZone, now)
  const doc: CallBriefingDoc = {
    _id,
    sessionId: session._id,
    date,
    callAt: local,
    timeZone: session.timeZone,
    status: "ready",
    sections: wrapScript(f),
    attention: [],
    stats: { events: f.tomorrow.count, unread: 0, urgent: 0, waiting: f.approvals },
    eventsSeen: [],
    by: "template",
    preparedAt: now,
    createdAt: now,
    expiresAt: new Date(now.getTime() + 2 * 86_400_000),
  }
  await col.replaceOne({ _id }, doc, { upsert: true })
  return doc
}

/**
 * The sweep, for browsers: at the wrap-up time (within half an hour), the day's wrap-up is made and a
 * notification opens it on the call screen. Once a day. (The iPhone schedules its own.)
 */
export async function runWrapUps(db: Db, opts: { now?: Date; deadline?: number } = {}): Promise<{ sent: number }> {
  const now = opts.now ?? new Date()
  let sent = 0
  const subs = await collections(db).pushSubs.distinct("sessionId", { expiresAt: { $gt: now } })
  for (const sessionId of subs.slice(0, 50)) {
    if (opts.deadline && Date.now() > opts.deadline) break
    const session = await collections(db).sessions.findOne({ _id: sessionId, expiresAt: { $gt: now } })
    if (!session) continue
    const w = wrapSettings(session)
    const local = nowLocal(session.timeZone, now)
    const hhmm = local.slice(11, 16)
    if (!w.enabled || hhmm < w.time || hhmm >= addMinutes(`2000-01-01T${w.time}`, 30).slice(11, 16)) continue
    const date = local.slice(0, 10)
    if (await collections(db).notices.findOne({ _id: `${sessionId}:wrapup:${date}` })) continue
    await wrapUpFor(db, session, date, now)
    if (await notice(db, sessionId, { kind: "wrapup", key: date, title: "Your evening wrap-up", body: "A minute on today and tomorrow. Tap to hear it.", url: `/call?id=wrap-${date}` }, now)) sent++
  }
  return { sent }
}
