// A prep pack for each of today's meetings with other people, read by code (no model, no tokens):
// who's coming, the last email with each, and open promises between you. The iPhone schedules it
// for 15 minutes before; the chat's prep tool still adds the model's summary when asked.

import type { Db } from "mongodb"
import { prepPeople } from "@/lib/agent/prep"
import { collections } from "@/lib/db/mongo"
import type { PromiseDoc, SessionDoc } from "@/lib/db/schema"
import { isAllDay } from "@/lib/scheduling"
import { nowLocal } from "@/lib/time"
import type { CalendarEvent, Email, Workspace } from "@/lib/workspace/types"
import { promiseLine } from "./promises"

export interface PrepPack {
  id: string
  title: string
  /** Local "YYYY-MM-DDTHH:mm". */
  start: string
  people: string[]
  lastEmails: { who: string; subject: string; when: string }[]
  promises: string[]
  /** For the notification: a line or two. */
  line: string
}

/** "Priya Sharma" from `"Priya Sharma" <priya@x.example>`, or "Priya" from priya.sharma@x.example. */
export function nameOf(from: string): string {
  const display = from.replace(/<[^>]*>/, "").replace(/"/g, "").trim()
  if (display && !display.includes("@")) return display
  const local = (/([^<\s@]+)@/.exec(from)?.[1] ?? from).split(/[._-]/)[0]
  return local.charAt(0).toUpperCase() + local.slice(1)
}

const first = (n: string) => n.trim().split(/\s+/)[0] ?? n
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)

/** Whether a promise is with someone in the meeting (their email, or their first name). */
export function promiseWith(p: PromiseDoc, people: { email?: string; name: string }[]): boolean {
  if (!p.person) return false
  const pe = p.person.email?.toLowerCase()
  const pf = first(p.person.name).toLowerCase()
  return people.some((x) => (pe && x.email?.toLowerCase() === pe) || first(x.name).toLowerCase() === pf)
}

/** The notification's text: "With Priya and Rahul. Last: "Q3 deck" from Priya. Open: Rahul: share the designs." */
export function packLine(p: Pick<PrepPack, "people" | "lastEmails" | "promises">): string {
  const names = p.people.map(first)
  const parts = [
    names.length ? `With ${names.length <= 2 ? names.join(" and ") : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`}.` : "",
    p.lastEmails[0] ? `Last: "${short(p.lastEmails[0].subject, 50)}" from ${first(p.lastEmails[0].who)}.` : "",
    p.promises[0] ? `Open: ${short(p.promises[0], 70)}${p.promises.length > 1 ? ` (+${p.promises.length - 1})` : ""}.` : "",
  ].filter(Boolean)
  return parts.join(" ").slice(0, 240)
}

async function packFor(workspace: Workspace, event: CalendarEvent, owner: string, open: PromiseDoc[], today: string): Promise<PrepPack> {
  const who = prepPeople(event, owner).slice(0, 4)
  const people: { email?: string; name: string }[] = []
  const lastEmails: PrepPack["lastEmails"] = []
  for (const w of who) {
    const isEmail = w.includes("@")
    const [last] = await workspace.listEmails({ query: w, limit: 1 }).catch(() => [] as Email[])
    const name = last && isEmail && last.from.toLowerCase().includes(w.toLowerCase()) ? nameOf(last.from) : isEmail ? nameOf(w) : w
    people.push({ ...(isEmail && { email: w }), name })
    if (last && lastEmails.length < 2) lastEmails.push({ who: nameOf(last.from), subject: last.subject, when: last.receivedAt })
  }
  const promises = open.filter((p) => promiseWith(p, people)).slice(0, 3).map((p) => promiseLine(p, today))
  const pack = { id: event.id, title: event.title.slice(0, 120), start: event.start, people: people.map((p) => p.name), lastEmails, promises }
  return { ...pack, line: packLine(pack) }
}

/** Packs for today's meetings with others that haven't started, soonest first (at most six). */
export async function todaysPacks(db: Db, session: Pick<SessionDoc, "_id" | "timeZone">, workspace: Workspace, now = new Date()): Promise<PrepPack[]> {
  const local = nowLocal(session.timeZone, now)
  const owner = workspace.owner().email
  const events = (await workspace.listEvents({ from: local, to: `${local.slice(0, 10)}T23:59` }))
    .filter((e) => e.start > local && !isAllDay(e) && prepPeople(e, owner).length > 0)
    .sort((a, b) => a.start.localeCompare(b.start))
    .slice(0, 6)
  if (!events.length) return []
  const open = await collections(db).promises.find({ sessionId: session._id, status: "open" }).limit(100).toArray()
  const packs: PrepPack[] = []
  for (const e of events) packs.push(await packFor(workspace, e, owner, open, local.slice(0, 10)))
  return packs
}
