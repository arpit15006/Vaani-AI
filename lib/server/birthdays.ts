// Birthdays from Google Contacts: the morning call says whose it is today, a notification goes out on
// the day, and a wish is ready to send on WhatsApp (or by email) with one tap. Nothing is sent for the user.

import type { Db } from "mongodb"
import { cachedContacts } from "@/lib/db/people"
import { memoryOwner } from "@/lib/db/memories"
import { collections } from "@/lib/db/mongo"
import type { SessionDoc } from "@/lib/db/schema"
import { nowLocal } from "@/lib/time"
import { defaultCountryCode, normalizePhone } from "@/lib/voice/phone"
import { firstName } from "@/lib/voice/outbound-rules"
import { waLink } from "@/lib/voice/whatsapp"
import type { Contact } from "@/lib/workspace/types"
import { notice } from "./notices"
import { buildWorkspace } from "./workspace"

export interface Birthday {
  name: string
  /** The day this year (or next), local "YYYY-MM-DD". */
  date: string
  /** 0 today, 1 tomorrow... */
  inDays: number
  /** The age they turn, when the year is saved. */
  turns?: number
  email?: string
  phone?: string
  /** The wish, ready to send. */
  message: string
  /** WhatsApp with the wish filled in, for the user to tap Send. */
  whatsappUrl?: string
}

/** The wish: short and warm, from the user. */
export const wishFor = (name: string, userName: string) => `Happy birthday, ${firstName(name)}! Wishing you a wonderful year ahead. ${firstName(userName)}`

/**
 * Whose birthday falls in the next `days` days (today first), once per person however many addresses
 * they have. 29 February is kept on 28 February in other years.
 */
export function upcoming(contacts: Contact[], today: string, opts: { days: number; userName: string; country: string }): Birthday[] {
  const out = new Map<string, Birthday>()
  const year = Number(today.slice(0, 4))
  for (const c of contacts) {
    if (!c.birthday || !c.name.trim()) continue
    const md = c.birthday.slice(-5)
    const born = c.birthday.length === 10 ? Number(c.birthday.slice(0, 4)) : undefined
    for (const y of [year, year + 1]) {
      const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
      const date = `${y}-${md === "02-29" && !leap ? "02-28" : md}`
      const inDays = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
      if (inDays < 0 || inDays > opts.days) continue
      const key = `${c.name.trim().toLowerCase()}|${md}`
      const known = out.get(key)
      const phone = c.phones?.map((p) => normalizePhone(p, opts.country)).find(Boolean) ?? undefined
      const message = wishFor(c.name, opts.userName)
      out.set(key, {
        name: c.name.trim(),
        date,
        inDays,
        ...(born && born < y && { turns: y - born }),
        ...((known?.email || c.email) && { email: known?.email || c.email }),
        ...((known?.phone || phone) && { phone: known?.phone || phone }),
        message,
        ...((known?.phone || phone) && { whatsappUrl: waLink((known?.phone || phone)!, message) }),
      })
    }
  }
  return [...out.values()].sort((a, b) => a.inDays - b.inDays || a.name.localeCompare(b.name))
}

/** The user's birthdays coming up, from their Google contacts (cached for hours). None in the demo. */
export async function birthdaysFor(db: Db, session: SessionDoc, days = 7, now = new Date()): Promise<Birthday[]> {
  if (!session.google) return []
  const ws = buildWorkspace(session, session.timeZone)
  const contacts = await cachedContacts(db, memoryOwner(session).owner, () => ws.listContacts())
  return upcoming(contacts, nowLocal(session.timeZone, now).slice(0, 10), { days, userName: session.google.name || ws.owner().name, country: defaultCountryCode(session.timeZone) })
}

/** The sweep: on the day, after 8 in the morning, one notification per birthday. */
export async function runBirthdays(db: Db, opts: { now?: Date; deadline?: number } = {}): Promise<{ sessions: number; told: number }> {
  const now = opts.now ?? new Date()
  const stats = { sessions: 0, told: 0 }
  const sessions = await collections(db).sessions.find({ google: { $exists: true }, expiresAt: { $gt: now } }, { projection: { workspace: 0 } }).limit(50).toArray()
  for (const s of sessions) {
    if (opts.deadline && Date.now() > opts.deadline) break
    const local = nowLocal(s.timeZone, now)
    const hour = Number(local.slice(11, 13))
    if (hour < 8 || hour >= 21) continue
    // Once a day per user: the contacts cache is read at most once a day here.
    try {
      await collections(db).pushLog.insertOne({ _id: `${s._id}:birthdays:${local.slice(0, 10)}`, expiresAt: new Date(now.getTime() + 2 * 86_400_000) })
    } catch {
      continue
    }
    stats.sessions++
    const today = (await birthdaysFor(db, s as SessionDoc, 0, now).catch(() => [])).filter((b) => b.inDays === 0)
    for (const b of today) {
      const age = b.turns ? ` (turning ${b.turns})` : ""
      if (await notice(db, s._id, { kind: "birthday", key: `${b.name.toLowerCase()}:${b.date}`, title: `${firstName(b.name)}'s birthday today${age}`, body: b.whatsappUrl ? "A WhatsApp wish is ready: tap to send." : b.email ? "Want me to email a wish? Just ask." : "Don't forget to wish them.", url: b.whatsappUrl ?? "/chat" }, now)) stats.told++
    }
  }
  return stats
}

/** For the morning call: whose birthday it is on the call's day. */
export async function birthdaysForCall(db: Db, session: SessionDoc, day: string): Promise<string[]> {
  const all = await birthdaysFor(db, session, 1).catch(() => [])
  return all.filter((b) => b.date === day).map((b) => b.name).slice(0, 3)
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
/** "today", "tomorrow", or the weekday. */
export const whenSaid = (b: Pick<Birthday, "inDays" | "date">) => (b.inDays === 0 ? "today" : b.inDays === 1 ? "tomorrow" : DAYS[new Date(`${b.date}T12:00:00Z`).getUTCDay()])
export const publicBirthday = (b: Birthday) => ({ ...b, when: whenSaid(b) })
