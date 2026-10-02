import type { Db } from "mongodb"
import { collections } from "./mongo"

export interface LimitResult {
  ok: boolean
  count: number
  retryAfterS: number
}

/** How many hits this window has had so far, without counting one. */
export async function peekLimit(db: Db, bucket: string, key: string, windowMs: number, now = Date.now()): Promise<number> {
  const doc = await collections(db).rateLimits.findOne({ _id: `${bucket}:${key}:${Math.floor(now / windowMs)}` })
  return doc?.count ?? 0
}

/**
 * Fixed-window counter with a single atomic upsert, so the limit holds across
 * every serverless instance. Old windows are removed by a TTL index.
 */
export async function hitLimit(db: Db, bucket: string, key: string, limit: number, windowMs: number, now = Date.now()): Promise<LimitResult> {
  const window = Math.floor(now / windowMs)
  const windowEnd = (window + 1) * windowMs
  const id = `${bucket}:${key}:${window}`
  const rateLimits = collections(db).rateLimits

  const increment = () =>
    rateLimits.findOneAndUpdate(
      { _id: id },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(windowEnd + 60_000) } },
      { upsert: true, returnDocument: "after" },
    )

  let doc
  try {
    doc = await increment()
  } catch (err) {
    // Two first-hits racing on the same new window: one upsert loses with E11000, retry as an update.
    if ((err as { code?: number }).code !== 11000) throw err
    doc = await increment()
  }

  const count = doc?.count ?? 1
  return { ok: count <= limit, count, retryAfterS: Math.ceil((windowEnd - now) / 1000) }
}
