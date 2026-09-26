import { randomUUID } from "node:crypto"
import type { Db } from "mongodb"
import { nextRunAt, type Schedule } from "@/lib/routines"
import { collections } from "./mongo"
import type { RoutineDoc } from "./schema"
import { SESSION_TTL_MS } from "./sessions"

export const MAX_ROUTINES = 5

export class RoutineLimitError extends Error {}

export async function createRoutine(
  db: Db,
  r: { sessionId: string; title: string; instruction: string; schedule: Schedule; timeZone: string; expiresAt?: Date },
  now = new Date(),
): Promise<RoutineDoc> {
  const c = collections(db).routines
  if ((await c.countDocuments({ sessionId: r.sessionId })) >= MAX_ROUTINES) throw new RoutineLimitError(`You can have up to ${MAX_ROUTINES} routines. Delete one first.`)
  const doc: RoutineDoc = {
    _id: `rtn_${randomUUID().slice(0, 12)}`,
    sessionId: r.sessionId,
    title: r.title,
    instruction: r.instruction,
    schedule: r.schedule,
    timeZone: r.timeZone,
    enabled: true,
    nextRunAt: nextRunAt(r.schedule, r.timeZone, now),
    runs: 0,
    createdAt: now,
    expiresAt: r.expiresAt ?? new Date(now.getTime() + SESSION_TTL_MS),
  }
  await c.insertOne(doc)
  return doc
}

export async function listRoutines(db: Db, sessionId: string): Promise<RoutineDoc[]> {
  return collections(db).routines.find({ sessionId }).sort({ createdAt: 1 }).toArray()
}

export async function deleteRoutine(db: Db, sessionId: string, id: string): Promise<boolean> {
  return (await collections(db).routines.deleteOne({ _id: id, sessionId })).deletedCount === 1
}

export async function setRoutineEnabled(db: Db, sessionId: string, id: string, enabled: boolean, now = new Date()): Promise<RoutineDoc | null> {
  const r = await collections(db).routines.findOne({ _id: id, sessionId })
  if (!r) return null
  // Re-enabling never back-fills missed runs: the next run is computed from now.
  return collections(db).routines.findOneAndUpdate(
    { _id: id, sessionId },
    { $set: { enabled, ...(enabled && { nextRunAt: nextRunAt(r.schedule, r.timeZone, now) }) } },
    { returnDocument: "after" },
  )
}

/**
 * Claims one due routine: moves its nextRunAt past now in the same atomic
 * update, so overlapping cron runs can't run it twice.
 */
export async function claimDueRoutine(db: Db, now = new Date()): Promise<RoutineDoc | null> {
  const c = collections(db).routines
  for (let attempt = 0; attempt < 3; attempt++) {
    const due = await c.findOne({ enabled: true, nextRunAt: { $lte: now }, expiresAt: { $gt: now } }, { sort: { nextRunAt: 1 } })
    if (!due) return null
    const claimed = await c.findOneAndUpdate(
      { _id: due._id, nextRunAt: due.nextRunAt },
      { $set: { nextRunAt: nextRunAt(due.schedule, due.timeZone, now), lastRunAt: now }, $inc: { runs: 1 } },
      { returnDocument: "before" },
    )
    if (claimed) return claimed
  }
  return null
}

/** Claims a specific routine for "Run now" (rate-limited by the caller). */
export async function claimRoutine(db: Db, sessionId: string, id: string, now = new Date()): Promise<RoutineDoc | null> {
  return collections(db).routines.findOneAndUpdate({ _id: id, sessionId }, { $set: { lastRunAt: now }, $inc: { runs: 1 } }, { returnDocument: "before" })
}

export async function saveRoutineResult(db: Db, id: string, result: NonNullable<RoutineDoc["lastResult"]>) {
  await collections(db).routines.updateOne({ _id: id }, { $set: { lastResult: result } })
}
