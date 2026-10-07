// Protected time: "keep 2 hours for study every day". A rule the user approves once; then each day
// (today and tomorrow, ahead of time) Vaani puts the block where it fits best in the calendar, and if a
// meeting lands on it later, moves it to the next free time that day and says so. A block the user
// deleted stays deleted for that day.

import { randomBytes } from "node:crypto"
import type { Db } from "mongodb"
import { collections } from "@/lib/db/mongo"
import type { FocusRuleDoc, SessionDoc } from "@/lib/db/schema"
import { SESSION_TTL_MS } from "@/lib/db/sessions"
import { findConflicts, isAllDay, type Slot } from "@/lib/scheduling"
import { addMinutes, nowLocal } from "@/lib/time"
import type { CalendarEvent, Workspace } from "@/lib/workspace/types"
import { notice } from "./notices"
import { buildWorkspace } from "./workspace"

export type FocusInput = { title: string; minutes: number; days?: number[]; from?: string; to?: string; prefer?: "morning" | "afternoon" | "evening" | "any" }

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const MAX_RULES = 5
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay()

/** "2 hours for Study, weekdays, between 9 AM and 9 PM, mornings preferred". */
export function describeFocus(r: Pick<FocusRuleDoc, "title" | "minutes" | "days" | "from" | "to" | "prefer">): string {
  const len = r.minutes % 60 === 0 ? `${r.minutes / 60} hour${r.minutes === 60 ? "" : "s"}` : `${r.minutes} minutes`
  const days = !r.days.length || r.days.length === 7 ? "every day" : r.days.join() === "1,2,3,4,5" ? "weekdays" : r.days.map((d) => DAY_NAMES[d]).join(", ")
  return `${len} for ${r.title}, ${days}, between ${r.from} and ${r.to}${r.prefer !== "any" ? `, ${r.prefer}s preferred` : ""}`
}

/** The rule, checked: a sensible length and window, real days. */
export function focusRule(input: FocusInput): Omit<FocusRuleDoc, "_id" | "sessionId" | "createdAt" | "expiresAt"> {
  const title = input.title.trim().replace(/\s+/g, " ").slice(0, 60) || "Focus"
  const minutes = Math.round(input.minutes)
  if (!(minutes >= 15 && minutes <= 8 * 60)) throw new Error("A block between 15 minutes and 8 hours, please.")
  const from = input.from && /^([01]\d|2[0-3]):[0-5]\d$/.test(input.from) ? input.from : "08:00"
  const to = input.to && /^([01]\d|2[0-3]):[0-5]\d$/.test(input.to) ? input.to : "21:00"
  if (to <= from || minutesBetweenHHMM(from, to) < minutes) throw new Error(`${from} to ${to} is too short for ${minutes} minutes.`)
  const days = [...new Set((input.days ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort()
  return { title, minutes, days, from, to, prefer: input.prefer ?? "any", enabled: true }
}
const minutesBetweenHHMM = (a: string, b: string) => Number(b.slice(0, 2)) * 60 + Number(b.slice(3)) - (Number(a.slice(0, 2)) * 60 + Number(a.slice(3)))

const PARTS = { morning: ["05:00", "12:00"], afternoon: ["12:00", "17:00"], evening: ["17:00", "23:59"], any: ["00:00", "23:59"] } as const

/** The free gaps that day inside the window, from `now` on (rounded up to the quarter hour). */
function gaps(events: CalendarEvent[], date: string, from: string, to: string, now: string): [string, string][] {
  const busy = events.filter((e) => !isAllDay(e) && e.end > `${date}T${from}` && e.start < `${date}T${to}`).sort((a, b) => a.start.localeCompare(b.start))
  let cursor = `${date}T${from}`
  if (now > cursor) {
    const m = Number(now.slice(14, 16))
    cursor = addMinutes(now.slice(0, 14) + "00", Math.ceil(m / 15) * 15)
  }
  const close = `${date}T${to}`
  const out: [string, string][] = []
  for (const e of busy) {
    if (e.start > cursor) out.push([cursor, e.start < close ? e.start : close])
    if (e.end > cursor) cursor = e.end
  }
  if (cursor < close) out.push([cursor, close])
  return out.filter(([a, b]) => b > a)
}

/** The best free time that day for the block: the earliest in the preferred part of the day that fits, else the earliest anywhere in the window. */
export function bestSlot(events: CalendarEvent[], rule: Pick<FocusRuleDoc, "minutes" | "from" | "to" | "prefer">, date: string, now: string, skip: string[] = []): Slot | null {
  const free = gaps(events.filter((e) => !skip.includes(e.id)), date, rule.from, rule.to, now)
  const fits = (start: string, gapEnd: string) => addMinutes(start, rule.minutes) <= gapEnd
  const [a, b] = PARTS[rule.prefer]
  for (const [gs, ge] of free) {
    const start = gs.slice(11, 16) < a ? `${date}T${a}` : gs
    if (start.slice(11, 16) < b && start < ge && fits(start, ge)) return { start, end: addMinutes(start, rule.minutes) }
  }
  const any = free.find(([gs, ge]) => fits(gs, ge))
  return any ? { start: any[0], end: addMinutes(any[0], rule.minutes) } : null
}

export async function addFocusRule(db: Db, session: SessionDoc, input: FocusInput, now = new Date()): Promise<FocusRuleDoc> {
  const col = collections(db).focusRules
  if ((await col.countDocuments({ sessionId: session._id, enabled: true })) >= MAX_RULES) throw new Error("That's a lot of protected time already. Stop one first.")
  const doc: FocusRuleDoc = { _id: `fr_${randomBytes(6).toString("hex")}`, sessionId: session._id, ...focusRule(input), createdAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) }
  await col.insertOne(doc)
  return doc
}

export async function listFocusRules(db: Db, sessionId: string): Promise<FocusRuleDoc[]> {
  return collections(db).focusRules.find({ sessionId, enabled: true }).sort({ createdAt: 1 }).toArray()
}

/** Stops a rule; the blocks already in the calendar from today on are taken out too. */
export async function stopFocusRule(db: Db, session: SessionDoc, id: string, workspace: Workspace, now = new Date()): Promise<boolean> {
  const r = await collections(db).focusRules.findOneAndUpdate({ _id: id, sessionId: session._id, enabled: true }, { $set: { enabled: false } })
  if (!r) return false
  const today = nowLocal(session.timeZone, now).slice(0, 10)
  for (const b of await collections(db).focusBlocks.find({ ruleId: id, date: { $gte: today }, eventId: { $exists: true } }).toArray()) {
    await workspace.deleteEvent(b.eventId!).catch(() => null)
    await collections(db).focusBlocks.updateOne({ _id: b._id }, { $set: { skipped: true }, $unset: { eventId: "" } })
  }
  return true
}

/**
 * One rule, one day: the block put in if it isn't there, or moved if a meeting landed on it. Returns
 * what happened ("placed", "moved", "no-room", "kept", "skipped").
 */
export async function planFocusDay(db: Db, session: SessionDoc, rule: FocusRuleDoc, date: string, workspace: Workspace, opts: { now?: Date; onCreate?: (e: CalendarEvent) => Promise<unknown> } = {}): Promise<"placed" | "moved" | "no-room" | "kept" | "skipped" | "off"> {
  const now = opts.now ?? new Date()
  if (rule.days.length && !rule.days.includes(weekday(date))) return "off"
  const local = nowLocal(session.timeZone, now)
  const blocks = collections(db).focusBlocks
  const _id = `${rule._id}:${date}`
  const block = await blocks.findOne({ _id })
  if (block?.skipped) return "skipped"
  const events = await workspace.listEvents({ from: `${date}T00:00`, to: `${date}T23:59` })
  if (block?.eventId) {
    const mine = events.find((e) => e.id === block.eventId)
    // Deleted (or moved off the day) by the user: their call, for that day.
    if (!mine) {
      await blocks.updateOne({ _id }, { $set: { skipped: true }, $unset: { eventId: "" } })
      return "skipped"
    }
    if (mine.end <= local || !findConflicts(events.filter((e) => !isAllDay(e)), mine.start, mine.end, mine.id).length) return "kept"
    // A meeting landed on it: the next best free time that day.
    const slot = bestSlot(events, rule, date, local > `${date}T00:00` ? local : `${date}T00:00`, [mine.id])
    if (!slot) {
      await notice(db, session._id, { kind: "focus", key: `${_id}:no-room`, title: `No room for ${rule.title} today`, body: `A meeting landed on your ${rule.title} block at ${mine.start.slice(11, 16)}, and there's no other ${rule.minutes}-minute gap.`, url: "/chat" }, now)
      return "no-room"
    }
    await workspace.updateEvent(mine.id, { start: slot.start, end: slot.end })
    await blocks.updateOne({ _id }, { $set: { start: slot.start, end: slot.end } })
    await notice(db, session._id, { kind: "focus", key: `${_id}:moved:${slot.start}`, title: `${rule.title} moved to ${slot.start.slice(11, 16)}`, body: `A meeting landed on it, so your ${rule.title} block is now ${slot.start.slice(11, 16)} to ${slot.end.slice(11, 16)}.`, url: "/chat" }, now)
    return "moved"
  }
  // Not placed yet: the best time that's still ahead.
  const slot = bestSlot(events, rule, date, local > `${date}T00:00` ? local : `${date}T00:00`)
  if (!slot) return "no-room"
  // Claimed first, so two sweeps never put two blocks in.
  const claim = await blocks.updateOne({ _id, eventId: { $exists: false }, skipped: { $ne: true } }, { $setOnInsert: { _id, ruleId: rule._id, sessionId: session._id, date, expiresAt: new Date(now.getTime() + 14 * 86_400_000) } }, { upsert: true })
  if (!claim.upsertedCount) return "kept"
  const created = await workspace.createEvent({ title: `Focus: ${rule.title}`, start: slot.start, end: slot.end })
  await opts.onCreate?.(created)
  await blocks.updateOne({ _id }, { $set: { eventId: created.id, start: slot.start, end: slot.end } })
  return "placed"
}

/** The sweep (connected accounts): every rule, today and tomorrow. */
export async function runFocus(db: Db, opts: { now?: Date; deadline?: number } = {}): Promise<{ placed: number; moved: number }> {
  const now = opts.now ?? new Date()
  const stats = { placed: 0, moved: 0 }
  const sessions = await collections(db).focusRules.distinct("sessionId", { enabled: true })
  for (const sessionId of sessions.slice(0, 30)) {
    if (opts.deadline && Date.now() > opts.deadline) break
    const session = await collections(db).sessions.findOne({ _id: sessionId, expiresAt: { $gt: now }, google: { $exists: true } })
    if (!session) continue
    const ws = buildWorkspace(session, session.timeZone)
    const today = nowLocal(session.timeZone, now).slice(0, 10)
    for (const rule of await listFocusRules(db, sessionId)) {
      for (const date of [today, addMinutes(`${today}T00:00`, 24 * 60).slice(0, 10)]) {
        const r = await planFocusDay(db, session, rule, date, ws, { now }).catch((err) => {
          console.warn("[vaani] focus block failed:", err instanceof Error ? err.message : err)
          return "kept" as const
        })
        if (r === "placed") stats.placed++
        if (r === "moved") stats.moved++
      }
    }
  }
  return stats
}
