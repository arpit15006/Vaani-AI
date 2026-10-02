import { randomUUID } from "node:crypto"
import type { Db } from "mongodb"
import { collections } from "./mongo"
import type { ActionTool, ProposalDoc, ProposalSource, ProposalStatus, WorkspaceMode } from "./schema"
import { SESSION_TTL_MS } from "./sessions"

/** Unanswered proposals quietly expire; nothing ever runs by default. */
export const PROPOSAL_TTL_MS = 3 * 24 * 60 * 60_000
export const MAX_PENDING = 20

export async function createProposal(
  db: Db,
  p: { sessionId: string; mode: WorkspaceMode; account?: string; source: ProposalSource; sourceLabel: string; tool: ActionTool; input: Record<string, unknown>; summary: string; warning?: string },
  now = new Date(),
): Promise<ProposalDoc> {
  const c = collections(db).proposals
  if ((await c.countDocuments({ sessionId: p.sessionId, status: "pending" })) >= MAX_PENDING) {
    throw new Error("Too many requests are waiting for approval. Review them in Vaani first.")
  }
  const doc: ProposalDoc = { _id: `prp_${randomUUID()}`, ...p, status: "pending", createdAt: now, updatedAt: now, expiresAt: new Date(now.getTime() + PROPOSAL_TTL_MS) }
  await c.insertOne(doc)
  return doc
}

/** An approval that started running and never finished (the request was cut off) after this long is settled. */
export const STUCK_RUNNING_MS = 5 * 60_000
export const INTERRUPTED = "This was interrupted while it ran, so it may or may not have happened. Check before trying again."

export async function listProposals(db: Db, sessionId: string, opts: { status?: ProposalStatus[]; limit?: number; now?: Date } = {}): Promise<ProposalDoc[]> {
  const now = opts.now ?? new Date()
  // Never "running" forever on the card.
  await collections(db).proposals.updateMany(
    { sessionId, status: "running", updatedAt: { $lt: new Date(now.getTime() - STUCK_RUNNING_MS) } },
    { $set: { status: "failed", error: INTERRUPTED, updatedAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) } },
  )
  return collections(db)
    .proposals.find({ sessionId, ...(opts.status && { status: { $in: opts.status } }) })
    .sort({ createdAt: -1 })
    .limit(opts.limit ?? 30)
    .toArray()
}

/** Atomic status change; returns the proposal as it was, or null if it wasn't in `from`. */
export async function transitionProposal(
  db: Db,
  sessionId: string,
  id: string,
  from: ProposalStatus,
  to: ProposalStatus,
  extra: Partial<ProposalDoc> = {},
  now = new Date(),
): Promise<ProposalDoc | null> {
  // Decided proposals are kept as history for as long as the session lives.
  const expiresAt = to === "pending" || to === "running" ? undefined : new Date(now.getTime() + SESSION_TTL_MS)
  return collections(db).proposals.findOneAndUpdate(
    { _id: id, sessionId, status: from },
    { $set: { status: to, updatedAt: now, ...(expiresAt && { expiresAt }), ...extra } },
    { returnDocument: "before" },
  )
}
