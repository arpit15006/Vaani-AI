// The topics for headlines on the morning call ("AI", "cricket", "Bengaluru"), at most three.

import type { Db } from "mongodb"
import { collections } from "@/lib/db/mongo"
import { MAX_NEWS_TOPICS } from "./calls"

export function cleanTopics(topics: unknown[]): string[] {
  return [...new Set(topics.filter((t): t is string => typeof t === "string").map((t) => t.trim().replace(/\s+/g, " ").slice(0, 40)).filter((t) => t.length >= 2))].slice(0, MAX_NEWS_TOPICS)
}

export async function getTopics(db: Db, sessionId: string): Promise<string[]> {
  return (await collections(db).callSettings.findOne({ _id: sessionId }, { projection: { newsTopics: 1 } }))?.newsTopics ?? []
}

/** Saved with the call's settings (made with defaults if there are none yet). */
export async function setTopics(db: Db, sessionId: string, topics: unknown[], timeZone: string, now = new Date()): Promise<string[]> {
  const clean = cleanTopics(topics)
  await collections(db).callSettings.updateOne(
    { _id: sessionId },
    { $set: { newsTopics: clean, updatedAt: now }, $setOnInsert: { enabled: false, time: "07:00", days: [1, 2, 3, 4, 5], timeZone, webPush: false, expiresAt: new Date(now.getTime() + 180 * 86_400_000) } },
    { upsert: true },
  )
  return clean
}
