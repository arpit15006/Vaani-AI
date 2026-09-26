import type { Db } from "mongodb"
import { collections } from "./mongo"
import type { RunDoc } from "./schema"

const RUN_TTL_MS = 30 * 24 * 60 * 60 * 1000

export async function recordRun(db: Db, run: Omit<RunDoc, "_id" | "createdAt" | "expiresAt">, now = new Date()): Promise<void> {
  await collections(db).runs.insertOne({ ...run, createdAt: now, expiresAt: new Date(now.getTime() + RUN_TTL_MS) })
}
