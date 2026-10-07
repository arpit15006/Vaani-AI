import type { Db } from "mongodb"
import { claimDueEmail, expireOverdueEmails, getAction, nextScheduledAt, sessionsWithDueEmails, transition } from "@/lib/db/actions"
import { collections } from "@/lib/db/mongo"
import type { ActionDoc, ActionStatus, SessionDoc } from "@/lib/db/schema"
import { appendSentEmail, saveWorkspace } from "@/lib/db/sessions"
import { modeOf } from "./session-payload"
import { buildWorkspace } from "./workspace"
import { trackReply } from "./replies"
import { DemoWorkspace } from "@/lib/workspace/demo"
import type { DemoState } from "@/lib/workspace/types"

export class ActionError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

/** True when a change or proposal was made in another workspace or Google account than the session's now. */
export function otherAccount(doc: { mode: string; account?: string }, session: SessionDoc): boolean {
  // Docs from before accounts were recorded only have the mode to go on.
  return doc.mode !== modeOf(session) || (doc.account !== undefined && doc.account !== session.google?.sub)
}

export interface ActionResult {
  status: ActionStatus
  workspace?: DemoState
}

/**
 * Reverses a calendar change. The status flips done -> undone atomically first,
 * so a double click can't undo twice; if Google rejects the reversal, it flips back.
 */
export async function undoAction(db: Db, session: SessionDoc, actionId: string): Promise<ActionResult> {
  const action = await getAction(db, session._id, actionId)
  if (!action) throw new ActionError("Action not found", 404)
  if (otherAccount(action, session)) throw new ActionError("That change was made in a different workspace.", 409)
  if (action.tool === "send_email") {
    if (action.status === "scheduled") return cancelEmail(db, session._id, actionId)
    throw new ActionError("Sent emails can't be recalled.", 409)
  }
  if (!(await transition(db, session._id, actionId, "done", "undone"))) {
    // Lost a race (double click): report the current status, not the stale one.
    return { status: (await getAction(db, session._id, actionId))?.status ?? action.status }
  }

  const ws = buildWorkspace(session)
  try {
    // Guests Google invited hear about the reversal the same way: a cancellation, the old time back,
    // or a new invitation (with a new Meet link) after the cancellation they got.
    if (action.tool === "create_event" && action.after) await ws.deleteEvent(action.after.id)
    if (action.tool === "update_event" && action.before && action.after) {
      const { title, start, end, location } = action.before
      await ws.updateEvent(action.after.id, { title, start, end, ...(location && { location }) })
    }
    if (action.tool === "delete_event" && action.before) {
      const { title, start, end, location, attendees, joinUrl, invited } = action.before
      await ws.createEvent({ title, start, end, ...(location && { location }), ...(attendees && { attendees }), meet: Boolean(joinUrl), invite: Boolean(invited) })
    }
  } catch (err) {
    await transition(db, session._id, actionId, "undone", "done", { error: err instanceof Error ? err.message : String(err) })
    throw new ActionError(`Couldn't undo: ${err instanceof Error ? err.message : err}`, 502)
  }
  if (ws instanceof DemoWorkspace) {
    const workspace = ws.snapshot()
    await saveWorkspace(db, session._id, workspace)
    return { status: "undone", workspace }
  }
  return { status: "undone" }
}

export async function cancelEmail(db: Db, sessionId: string, actionId: string): Promise<ActionResult> {
  const before = await transition(db, sessionId, actionId, "scheduled", "cancelled")
  if (before) return { status: "cancelled" }
  const action = await getAction(db, sessionId, actionId)
  if (!action) throw new ActionError("Action not found", 404)
  return { status: action.status } // already sent/sending: too late to cancel
}

async function send(db: Db, session: SessionDoc, action: ActionDoc): Promise<ActionStatus> {
  const ws = buildWorkspace(session)
  let sent
  try {
    sent = await ws.sendEmail(action.email!)
  } catch (err) {
    await transition(db, session._id, action._id, "sending", "failed", { error: err instanceof Error ? err.message : String(err) })
    return "failed"
  }
  // It went out. Whatever fails from here is bookkeeping, and must never make it look unsent (the
  // model would offer to send it again).
  if (ws instanceof DemoWorkspace) await appendSentEmail(db, session._id, sent).catch((err) => console.error("[vaani] sent folder not updated:", err instanceof Error ? err.message : err))
  // When they write back, the user hears about it (real Gmail only).
  else await trackReply(db, session, { id: sent.id, to: action.email!.to, subject: action.email!.subject, body: action.email!.body }).catch((err) => console.warn("[vaani] reply tracking failed:", err instanceof Error ? err.message : err))
  await transition(db, session._id, action._id, "sending", "sent")
  return "sent"
}

/**
 * Sends every scheduled email that is due. Safe to call from anywhere, any
 * number of times. One that is long overdue is marked failed instead.
 */
export async function sendDueEmails(db: Db, sessionId: string, now = new Date()): Promise<number> {
  await expireOverdueEmails(db, sessionId, now)
  let count = 0
  for (let action = await claimDueEmail(db, sessionId, now); action; action = await claimDueEmail(db, sessionId, now)) {
    const session = await collections(db).sessions.findOne({ _id: sessionId })
    if (!session || otherAccount(action, session)) {
      await transition(db, sessionId, action._id, "sending", "failed", { error: "Workspace changed before sending" })
      continue
    }
    await send(db, session, action)
    count++
  }
  return count
}

/** Client "commit" at the end of its countdown: send now if due, then report the status. */
export async function commitEmail(db: Db, sessionId: string, actionId: string, now = new Date()): Promise<ActionResult> {
  await sendDueEmails(db, sessionId, now)
  let action = await getAction(db, sessionId, actionId)
  // Another worker may be mid-send; give it a moment so the client gets a final answer.
  for (let i = 0; action?.status === "sending" && i < 10; i++) {
    await new Promise((r) => setTimeout(r, 300))
    action = await getAction(db, sessionId, actionId)
  }
  if (!action) throw new ActionError("Action not found", 404)
  const session = action.status === "sent" && action.mode === "demo" ? await collections(db).sessions.findOne({ _id: sessionId }) : null
  return { status: action.status, ...(session && { workspace: session.workspace }) }
}

/** Cron: sends due emails for every session, in case nothing in the request path did. */
export async function sendAllDueEmails(db: Db, opts: { now?: Date; deadline?: number } = {}) {
  const now = opts.now ?? new Date()
  const stats = { sent: 0, expired: await expireOverdueEmails(db, undefined, now) }
  for (const sessionId of await sessionsWithDueEmails(db, now)) {
    if (opts.deadline && Date.now() > opts.deadline) break
    stats.sent += await sendDueEmails(db, sessionId, now)
  }
  return stats
}

/**
 * Runs after the response (Next.js `after()`): waits out the undo window of
 * any email scheduled in this request, then sends it. The client's commit and
 * the next page load are backups; all paths are idempotent.
 */
export async function drainScheduledEmails(db: Db, sessionId: string, maxWaitMs = 20_000): Promise<void> {
  const deadline = Date.now() + maxWaitMs
  for (let next = await nextScheduledAt(db, sessionId); next && next.getTime() <= deadline; next = await nextScheduledAt(db, sessionId)) {
    const wait = next.getTime() - Date.now()
    if (wait > 0) await new Promise((r) => setTimeout(r, wait + 50))
    await sendDueEmails(db, sessionId)
  }
}
