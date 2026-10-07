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
  from: "your notes" | "a conversation"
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
    ...notes.map((n) => ({ day: n.day, about: n.about, with: n.people, what: n.text, from: "your notes" as const, at: n.createdAt.getTime(), hay: `${n.about} ${n.people.join(" ")} ${n.text}`.toLowerCase() })),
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
