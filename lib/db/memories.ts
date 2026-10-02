import { randomUUID } from "node:crypto"
import type { Db } from "mongodb"
import { collections } from "./mongo"
import type { MemoryDoc, SessionDoc } from "./schema"
import { SESSION_TTL_MS } from "./sessions"

export const MAX_MEMORIES = 30
export const MAX_MEMORY_CHARS = 200

export class MemoryLimitError extends Error {}

/**
 * Google users keep memories across their sessions; demo memories die with the sandbox. Either way
 * they expire with the last session that uses them (each visit slides them, see touchSession).
 */
export function memoryOwner(session: SessionDoc): { owner: string; expiresAt?: Date } {
  const expiresAt = session.expiresAt ?? new Date(Date.now() + SESSION_TTL_MS)
  return session.google ? { owner: `google:${session.google.sub}`, expiresAt } : { owner: `session:${session._id}`, expiresAt }
}

const clean = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, MAX_MEMORY_CHARS)

export async function listMemories(db: Db, owner: string): Promise<MemoryDoc[]> {
  return collections(db).memories.find({ owner }).sort({ createdAt: 1 }).limit(MAX_MEMORIES).toArray()
}

export async function addMemory(db: Db, who: { owner: string; expiresAt?: Date }, text: string, now = new Date()): Promise<MemoryDoc> {
  const c = collections(db).memories
  const t = clean(text)
  if (!t) throw new MemoryLimitError("Nothing to remember")
  const duplicate = await c.findOne({ owner: who.owner, text: { $regex: `^${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } })
  if (duplicate) return duplicate
  if ((await c.countDocuments({ owner: who.owner })) >= MAX_MEMORIES) throw new MemoryLimitError(`Memory is full (${MAX_MEMORIES}). Ask the user to delete something first.`)
  const doc: MemoryDoc = { _id: `mem_${randomUUID().slice(0, 8)}`, owner: who.owner, text: t, createdAt: now, updatedAt: now, ...(who.expiresAt && { expiresAt: who.expiresAt }) }
  await c.insertOne(doc)
  return doc
}

export async function updateMemory(db: Db, owner: string, id: string, text: string, now = new Date()): Promise<MemoryDoc | null> {
  const t = clean(text)
  if (!t) return null
  return collections(db).memories.findOneAndUpdate({ _id: id, owner }, { $set: { text: t, updatedAt: now } }, { returnDocument: "after" })
}

export async function deleteMemory(db: Db, owner: string, id: string): Promise<boolean> {
  return (await collections(db).memories.deleteOne({ _id: id, owner })).deletedCount === 1
}

/**
 * One line per memory for the [Context] note, capped so it can't crowd the
 * token budget. Newest first, so what the user just said is never the part
 * cut off; the note says how many didn't fit.
 */
export function memoryNote(memories: MemoryDoc[], maxChars = 1500): string {
  if (memories.length === 0) return ""
  const newest = [...memories].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
  let note = "Memories:"
  let shown = 0
  for (const m of newest) {
    const line = ` [${m._id}] ${m.text};`
    // Room is kept for the "(N more not shown)" ending.
    if (note.length + line.length > maxChars - 25) break
    note += line
    shown++
  }
  const hidden = newest.length - shown
  return hidden ? `${note} (${hidden} more not shown)` : note
}
