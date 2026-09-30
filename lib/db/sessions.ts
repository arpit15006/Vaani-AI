import { randomBytes } from "node:crypto"
import type { Db } from "mongodb"
import { collections } from "./mongo"
import type { SessionDoc } from "./schema"
import type { GoogleLink } from "@/lib/google/oauth"
import { seedDemoState } from "@/lib/workspace/demo"
import type { DemoState } from "@/lib/workspace/types"

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000

const expiry = (now: Date) => new Date(now.getTime() + SESSION_TTL_MS)

export async function createSession(db: Db, timeZone: string, now = new Date()): Promise<SessionDoc> {
  const session: SessionDoc = {
    _id: randomBytes(24).toString("base64url"), // 192 bits: unguessable, safe as a bearer id
    timeZone,
    workspace: seedDemoState(timeZone, now),
    createdAt: now,
    lastSeenAt: now,
    expiresAt: expiry(now),
  }
  await collections(db).sessions.insertOne(session)
  return session
}

/**
 * Returns the session and slides its expiry forward, or null if it's gone.
 * What lives as long as the session (routines, push subscriptions, sandbox
 * memories) slides with it, so none of it vanishes a week after it was made.
 */
export async function touchSession(db: Db, id: string, timeZone?: string, now = new Date()): Promise<SessionDoc | null> {
  const c = collections(db)
  const session = await c.sessions.findOneAndUpdate(
    // TTL cleanup runs about once a minute, so also filter out expired docs.
    { _id: id, expiresAt: { $gt: now } },
    { $set: { lastSeenAt: now, expiresAt: expiry(now), ...(timeZone && { timeZone }) } },
    { returnDocument: "after" },
  )
  if (session) {
    const { expiresAt } = session
    await Promise.all([
      c.routines.updateMany({ sessionId: id }, { $max: { expiresAt } }),
      c.pushSubs.updateMany({ sessionId: id }, { $max: { expiresAt }, ...(timeZone && { $set: { timeZone } }) }),
      c.memories.updateMany({ owner: `session:${id}` }, { $max: { expiresAt } }),
    ])
  }
  return session
}

/**
 * Saves calendar and inbox and bumps workspaceVersion. Sent mail is left alone:
 * delayed sends append to it atomically.
 *
 * With `expectVersion`, the save only happens if nobody else saved in between
 * (optimistic concurrency): a turn finishing after an Undo must not bring the
 * undone event back. Returns the new version, or null on conflict.
 */
export async function saveWorkspace(db: Db, id: string, workspace: DemoState, now = new Date(), expectVersion?: number): Promise<number | null> {
  const versionFilter =
    expectVersion === undefined ? {} : expectVersion === 0 ? { $or: [{ workspaceVersion: 0 }, { workspaceVersion: { $exists: false } }] } : { workspaceVersion: expectVersion }
  const res = await collections(db).sessions.findOneAndUpdate(
    { _id: id, ...versionFilter },
    {
      $set: {
        "workspace.events": workspace.events,
        "workspace.inbox": workspace.inbox,
        "workspace.owner": workspace.owner,
        lastSeenAt: now,
        expiresAt: expiry(now),
      },
      $inc: { workspaceVersion: 1 },
    },
    { returnDocument: "after", projection: { workspaceVersion: 1 } },
  )
  return res?.workspaceVersion ?? null
}

export async function appendSentEmail(db: Db, id: string, sent: DemoState["sent"][number]): Promise<void> {
  await collections(db).sessions.updateOne({ _id: id }, { $push: { "workspace.sent": { $each: [sent], $slice: -100 } } })
}

/** Fresh sandbox and no chats: the "reset demo" button. */
export async function resetSession(db: Db, id: string, timeZone: string, now = new Date()): Promise<DemoState> {
  const workspace = seedDemoState(timeZone, now)
  const c = collections(db)
  await Promise.all([
    c.sessions.updateOne({ _id: id }, { $set: { workspace, timeZone, lastSeenAt: now, expiresAt: expiry(now) } }),
    c.chats.deleteMany({ sessionId: id }),
    // Demo memories belong to the sandbox; a Google user's memories are theirs and survive.
    c.memories.deleteMany({ owner: `session:${id}` }),
  ])
  return workspace
}

export async function linkGoogle(db: Db, id: string, google: GoogleLink): Promise<void> {
  await collections(db).sessions.updateOne({ _id: id }, { $set: { google } })
}

export async function unlinkGoogle(db: Db, id: string): Promise<void> {
  await collections(db).sessions.updateOne({ _id: id }, { $unset: { google: "" } })
}
