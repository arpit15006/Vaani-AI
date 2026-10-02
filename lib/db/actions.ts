import { randomUUID } from "node:crypto"
import type { Db } from "mongodb"
import { collections } from "./mongo"
import type { ActionDoc, ActionStatus, ActionTool, WorkspaceMode } from "./schema"
import { SESSION_TTL_MS } from "./sessions"
import type { CalendarEvent } from "@/lib/workspace/types"

export const SEND_DELAY_MS = 10_000
/** A scheduled email this overdue (nothing came back to send it) is dropped, not sent out of the blue. */
export const MAX_SEND_LATE_MS = 10 * 60_000
export const TOO_LATE = "it was more than 10 minutes overdue, so Vaani didn't send it"
/** A send that started but never reported back (the worker was cut off): it may or may not have gone. */
export const UNCONFIRMED = "sending was cut off, so it may not have gone out; check Sent before sending it again"
/** How long a send may take before it's treated as cut off. */
export const STUCK_SENDING_MS = 5 * 60_000

const expiry = (now: Date) => new Date(now.getTime() + SESSION_TTL_MS)

export async function recordAction(
  db: Db,
  a: { sessionId: string; mode: WorkspaceMode; account?: string; tool: Exclude<ActionTool, "send_email">; before?: CalendarEvent; after?: CalendarEvent },
  now = new Date(),
): Promise<string> {
  const _id = `act_${randomUUID()}`
  await collections(db).actions.insertOne({ _id, ...a, status: "done", createdAt: now, updatedAt: now, expiresAt: expiry(now) })
  return _id
}

export async function scheduleEmail(
  db: Db,
  a: { sessionId: string; mode: WorkspaceMode; account?: string; email: { to: string; subject: string; body: string }; delayMs?: number },
  now = new Date(),
): Promise<{ actionId: string; sendAt: Date }> {
  const _id = `act_${randomUUID()}`
  const sendAt = new Date(now.getTime() + (a.delayMs ?? SEND_DELAY_MS))
  await collections(db).actions.insertOne({
    _id,
    sessionId: a.sessionId,
    mode: a.mode,
    ...(a.account && { account: a.account }),
    tool: "send_email",
    status: "scheduled",
    email: a.email,
    sendAt,
    createdAt: now,
    updatedAt: now,
    expiresAt: expiry(now),
  })
  return { actionId: _id, sendAt }
}

/** Atomic status transition; returns the action only if it was in `from` (so it runs exactly once). */
export async function transition(
  db: Db,
  sessionId: string,
  id: string,
  from: ActionStatus,
  to: ActionStatus,
  extra: Partial<ActionDoc> = {},
  now = new Date(),
): Promise<ActionDoc | null> {
  return collections(db).actions.findOneAndUpdate({ _id: id, sessionId, status: from }, { $set: { status: to, updatedAt: now, ...extra } }, { returnDocument: "before" })
}

/** Claims one scheduled email that is due, marking it "sending" so no other worker sends it too. */
export async function claimDueEmail(db: Db, sessionId: string, now = new Date()): Promise<ActionDoc | null> {
  return collections(db).actions.findOneAndUpdate(
    { sessionId, status: "scheduled", sendAt: { $lte: now } },
    { $set: { status: "sending", updatedAt: now } },
    { sort: { sendAt: 1 }, returnDocument: "after" },
  )
}

/** Marks scheduled emails that are too late to send as failed (one session, or all with no sessionId). */
export async function expireOverdueEmails(db: Db, sessionId: string | undefined, now = new Date()): Promise<number> {
  const c = collections(db).actions
  const res = await c.updateMany(
    { ...(sessionId && { sessionId }), status: "scheduled", sendAt: { $lt: new Date(now.getTime() - MAX_SEND_LATE_MS) } },
    { $set: { status: "failed", error: TOO_LATE, updatedAt: now } },
  )
  // Never left "sending" forever: the user and the model hear it may not have gone (never that it did, or didn't).
  await c.updateMany(
    { ...(sessionId && { sessionId }), status: "sending", updatedAt: { $lt: new Date(now.getTime() - STUCK_SENDING_MS) } },
    { $set: { status: "failed", error: UNCONFIRMED, updatedAt: now } },
  )
  return res.modifiedCount
}

/** Sessions with a scheduled email that is due. */
export async function sessionsWithDueEmails(db: Db, now = new Date(), limit = 100): Promise<string[]> {
  return (await collections(db).actions.distinct("sessionId", { status: "scheduled", sendAt: { $lte: now } })).slice(0, limit)
}

export async function nextScheduledAt(db: Db, sessionId: string): Promise<Date | null> {
  const next = await collections(db).actions.findOne({ sessionId, status: "scheduled" }, { sort: { sendAt: 1 }, projection: { sendAt: 1 } })
  return next?.sendAt ?? null
}

export async function getAction(db: Db, sessionId: string, id: string): Promise<ActionDoc | null> {
  return collections(db).actions.findOne({ _id: id, sessionId })
}

/** Status and, for a failed send, why it failed. */
export async function actionOutcomes(db: Db, sessionId: string, ids: string[]): Promise<Record<string, { status: ActionStatus; error?: string }>> {
  const docs = await collections(db).actions.find({ sessionId, _id: { $in: ids.slice(0, 100) } }, { projection: { status: 1, error: 1 } }).toArray()
  return Object.fromEntries(docs.map((d) => [d._id, { status: d.status, ...(d.error && { error: d.error }) }]))
}

export async function actionStatuses(db: Db, sessionId: string, ids: string[]): Promise<Record<string, ActionStatus>> {
  const docs = await collections(db).actions.find({ sessionId, _id: { $in: ids.slice(0, 100) } }, { projection: { status: 1 } }).toArray()
  return Object.fromEntries(docs.map((d) => [d._id, d.status]))
}
