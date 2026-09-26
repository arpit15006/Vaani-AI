import { createHash, randomBytes } from "node:crypto"
import type { Db } from "mongodb"
import { collections } from "./mongo"
import type { McpTokenDoc } from "./schema"
import { SESSION_TTL_MS } from "./sessions"

export const MAX_TOKENS = 3
const hash = (token: string) => createHash("sha256").update(token).digest("base64url")

/** Creates a token and returns it once; only its hash is stored. */
export async function createMcpToken(db: Db, sessionId: string, name: string, now = new Date()): Promise<{ token: string; doc: McpTokenDoc }> {
  const c = collections(db).mcpTokens
  if ((await c.countDocuments({ sessionId })) >= MAX_TOKENS) throw new Error(`Up to ${MAX_TOKENS} connected apps. Revoke one first.`)
  const token = `vaani_${randomBytes(32).toString("base64url")}`
  const doc: McpTokenDoc = { _id: hash(token), sessionId, name, prefix: token.slice(0, 12), createdAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) }
  await c.insertOne(doc)
  return { token, doc }
}

/** Looks a token up by hash and slides its expiry, like the session it belongs to. */
export async function redeemMcpToken(db: Db, token: string, now = new Date()): Promise<McpTokenDoc | null> {
  if (!/^vaani_[A-Za-z0-9_-]{43}$/.test(token)) return null
  return collections(db).mcpTokens.findOneAndUpdate(
    { _id: hash(token), expiresAt: { $gt: now } },
    { $set: { lastUsedAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) } },
    { returnDocument: "after" },
  )
}

export async function listMcpTokens(db: Db, sessionId: string) {
  return collections(db).mcpTokens.find({ sessionId }).sort({ createdAt: 1 }).toArray()
}

export async function revokeMcpToken(db: Db, sessionId: string, id: string): Promise<boolean> {
  return (await collections(db).mcpTokens.deleteOne({ _id: id, sessionId })).deletedCount === 1
}
