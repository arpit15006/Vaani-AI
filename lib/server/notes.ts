// "What did we decide?": what the user said after a meeting (their check-in answers, kept by code) and
// anything they ask to note ("note that we're launching on the 20th"), searchable later together with
// what people told Vaani in conversations. Keyword and name matching: the free database has no vectors.

import { randomBytes } from "node:crypto"
import type { Db } from "mongodb"
import { collections } from "@/lib/db/mongo"
import type { NoteDoc, SessionDoc } from "@/lib/db/schema"
import { nowLocal } from "@/lib/time"
import { tidySummary } from "@/lib/voice/outbound-rules"

const KEEP_MS = 365 * 24 * 60 * 60_000
/** Notes and journal lines kept per account: years of a line a day, and a ceiling for a runaway script. */
export const MAX_NOTES = 3000
const STOP = new Set(["what", "did", "we", "i", "they", "decide", "decided", "about", "the", "and", "with", "on", "for", "to", "a", "an", "of", "in", "my", "me", "our", "was", "is", "that", "this", "last", "time", "meeting", "call", "talk", "say", "said", "discuss", "discussed", "agree", "agreed", "kya", "tha", "hua"])
const terms = (s: string) => [...new Set((s.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []).filter((w) => !STOP.has(w)))]

export async function addNote(db: Db, session: SessionDoc, n: { about: string; text: string; people?: string[]; source: NoteDoc["source"]; eventId?: string }, now = new Date()): Promise<NoteDoc> {
  const text = n.text.trim().replace(/\s+/g, " ").slice(0, 1000)
  if (text.length < 3) throw new Error("What should I note?")
  const doc: NoteDoc = {
    _id: `nt_${randomBytes(6).toString("hex")}`,
    sessionId: session._id,
    about: n.about.trim().replace(/\s+/g, " ").slice(0, 120) || "Note",
    people: [...new Set((n.people ?? []).map((p) => p.trim()).filter(Boolean))].slice(0, 10),
    text,
    source: n.source,
    ...(n.eventId && { eventId: n.eventId }),
    day: nowLocal(session.timeZone, now).slice(0, 10),
    createdAt: now,
    expiresAt: new Date(now.getTime() + KEEP_MS),
  }
  if ((await collections(db).notes.countDocuments({ sessionId: session._id })) >= MAX_NOTES) throw new Error("That's a lot of notes already. Older ones go after a year.")
  // The same check-in answered twice (a retry): kept once.
  if (n.eventId && (await collections(db).notes.findOne({ sessionId: session._id, eventId: n.eventId, text }))) return doc
  await collections(db).notes.insertOne(doc)
  return doc
}

export interface Found {
  day: string
  about: string
  with: string[]
  what: string
  from: "your notes" | "your journal" | "a conversation"
}

/**
 * The best matches for a question ("what did Priya and I decide about the launch?"): notes and
 * conversations scored by the words and names they share with it, newest first on a tie. With no
 * words to go on, the latest few.
 */
export async function recall(db: Db, sessionId: string, query: string, limit = 5): Promise<Found[]> {
  const q = terms(query)
  const notes = await collections(db).notes.find({ sessionId }).sort({ createdAt: -1 }).limit(300).toArray()
  const calls = await collections(db).outboundCalls.find({ sessionId, status: { $in: ["done", "voicemail"] } }).sort({ createdAt: -1 }).limit(100).toArray()
  const items: (Found & { at: number; hay: string })[] = [
    ...notes.map((n) => ({ day: n.day, about: n.about, with: n.people, what: n.text, from: n.source === "journal" ? ("your journal" as const) : ("your notes" as const), at: n.createdAt.getTime(), hay: `${n.about} ${n.people.join(" ")} ${n.text}`.toLowerCase() })),
    ...calls
      .filter((c) => c.outcome?.notes || c.summary)
      .map((c) => {
        const what = [c.outcome?.notes, tidySummary(c.summary, c.provider === "link")].filter(Boolean).join(" ").slice(0, 600)
        return { day: nowLocal(c.timeZone, c.createdAt).slice(0, 10), about: c.meeting?.title ?? c.message.slice(0, 80), with: [c.contact.name], what, from: "a conversation" as const, at: c.createdAt.getTime(), hay: `${c.contact.name} ${c.message} ${what} ${c.meeting?.title ?? ""}`.toLowerCase() }
      }),
  ]
  const scored = items.map((i) => ({ i, score: q.reduce((n, w) => n + (i.hay.includes(w) ? (w.length > 4 ? 2 : 1) : 0), 0) }))
  const hits = q.length ? scored.filter((s) => s.score > 0) : scored
  return hits
    .sort((a, b) => b.score - a.score || b.i.at - a.i.at)
    .slice(0, limit)
    .map(({ i }) => ({ day: i.day, about: i.about, with: i.with, what: i.what, from: i.from }))
}

/** A line in the user's journal ("finished the deck; long walk in the evening"), kept a year. */
export const addJournal = (db: Db, session: SessionDoc, text: string, now = new Date()) => addNote(db, session, { about: "Journal", text, source: "journal" }, now)

/**
 * The journal: matching entries for a question ("when did I last go to the gym?"), else the last
 * `days` days, newest first.
 */
export async function readJournal(db: Db, sessionId: string, opts: { query?: string; days?: number; now?: Date } = {}): Promise<{ day: string; text: string }[]> {
  const now = opts.now ?? new Date()
  const entries = await collections(db).notes.find({ sessionId, source: "journal" }).sort({ createdAt: -1 }).limit(400).toArray()
  const q = opts.query ? terms(opts.query).filter((w) => w !== "journal" && w !== "diary" && w !== "write" && w !== "wrote") : []
  const since = now.getTime() - (opts.days ?? 7) * 24 * 60 * 60_000
  const picked = q.length ? entries.filter((e) => q.some((w) => e.text.toLowerCase().includes(w))) : entries.filter((e) => e.createdAt.getTime() >= since)
  return picked.slice(0, 20).map((e) => ({ day: e.day, text: e.text }))
}
