import type { Db } from "mongodb"
import { collections } from "./mongo"

/**
 * Read-through cache for idempotent tool calls. The same weather or search
 * question from many visitors costs one upstream call (and one Tavily credit)
 * per TTL window. Cache failures never break the tool: they just fall through.
 */
export async function cached<T>(db: Db, key: string, ttlMs: number, load: () => Promise<T>, now = Date.now()): Promise<T> {
  const c = collections(db).toolCache
  try {
    const hit = await c.findOne({ _id: key, expiresAt: { $gt: new Date(now) } })
    if (hit) return hit.value as T
  } catch {}
  const value = await load()
  c.updateOne({ _id: key }, { $set: { value, expiresAt: new Date(now + ttlMs) } }, { upsert: true }).catch(() => {})
  return value
}

export const cacheKey = (tool: string, input: Record<string, unknown>) =>
  `${tool}:${JSON.stringify(Object.keys(input).sort().map((k) => [k, typeof input[k] === "string" ? String(input[k]).trim().toLowerCase() : input[k]]))}`
