// Calendar look-ups shared across requests for a short while: the prefetch, the model's own
// look-up, the briefing and the "anything changed?" check each asked Google for the same day.
// Every server instance sees the same cache (it's in the database), and every change Vaani makes
// bumps the account's version, so a cached list is never served after Vaani changed the calendar.
// Changes made in Google Calendar itself show within CALENDAR_TTL_MS.

import { createHash } from "node:crypto"
import { collections, getDb } from "@/lib/db/mongo"
import type { SharedReadCache } from "@/lib/workspace/google"

export const CALENDAR_TTL_MS = 45_000
const VERSION_TTL_MS = 30 * 24 * 60 * 60_000

export function calendarCache(account: string): SharedReadCache {
  const versionId = `calver:${account}`
  // Read once per request (one instance per request), so a request's reads agree with each other.
  let version: Promise<number> | null = null
  const current = () =>
    (version ??= getDb()
      .then((db) => collections(db).toolCache.findOne({ _id: versionId }))
      .then((d) => Number(d?.value ?? 0))
      .catch(() => -1))
  const id = (v: number, key: string) => `cal:${account}:${v}:${createHash("sha256").update(key).digest("base64url").slice(0, 32)}`
  return {
    async get(key) {
      const v = await current()
      if (v < 0) return null
      const db = await getDb()
      const hit = await collections(db).toolCache.findOne({ _id: id(v, key), expiresAt: { $gt: new Date() } })
      return hit?.value ?? null
    },
    async set(key, value) {
      const v = await current()
      if (v < 0) return
      const db = await getDb()
      await collections(db).toolCache.updateOne({ _id: id(v, key) }, { $set: { value, expiresAt: new Date(Date.now() + CALENDAR_TTL_MS) } }, { upsert: true })
    },
    async invalidate() {
      version = null
      const db = await getDb()
      await collections(db).toolCache.updateOne({ _id: versionId }, { $inc: { value: 1 } as never, $set: { expiresAt: new Date(Date.now() + VERSION_TTL_MS) } }, { upsert: true })
    },
  }
}
