import { MongoClient, type Db, type MongoClientOptions } from "mongodb"
import type { ActionDoc, ChatDoc, EvalRunDoc, MemoryDoc, RateLimitDoc, RunDoc, SessionDoc, ToolCacheDoc } from "./schema"

// One client per server instance. In dev, HMR re-evaluates modules, so the
// client lives on globalThis to avoid leaking connections on every edit.
const globalForMongo = globalThis as unknown as {
  __vaaniMongo?: Promise<MongoClient>
  __vaaniIndexes?: Promise<void>
}

export const CLIENT_OPTIONS: MongoClientOptions = {
  maxPoolSize: 10, // Atlas M0 allows 500 connections shared by all instances
  serverSelectionTimeoutMS: 8000,
  appName: "vaani",
  // AI SDK messages use optional (undefined) fields. The driver's default turns
  // them into null, which then fails validateUIMessages on the next turn.
  ignoreUndefined: true,
}

function clientPromise(): Promise<MongoClient> {
  const uri = process.env.MONGODB_URI
  if (!uri) throw new Error("MONGODB_URI is not set")
  globalForMongo.__vaaniMongo ??= new MongoClient(uri, CLIENT_OPTIONS).connect()
  return globalForMongo.__vaaniMongo
}

export function collections(db: Db) {
  return {
    sessions: db.collection<SessionDoc>("sessions"),
    chats: db.collection<ChatDoc>("chats"),
    runs: db.collection<RunDoc>("agent_runs"),
    rateLimits: db.collection<RateLimitDoc>("rate_limits"),
    toolCache: db.collection<ToolCacheDoc>("tool_cache"),
    actions: db.collection<ActionDoc>("actions"),
    memories: db.collection<MemoryDoc>("memories"),
    evalRuns: db.collection<EvalRunDoc>("eval_runs"),
  }
}

export async function ensureIndexes(db: Db): Promise<void> {
  const c = collections(db)
  // expireAfterSeconds: 0 means "delete when the expiresAt date passes".
  await Promise.all([
    c.sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.chats.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.chats.createIndex({ sessionId: 1, updatedAt: -1 }),
    c.runs.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.runs.createIndex({ createdAt: -1 }),
    c.rateLimits.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.toolCache.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.actions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.actions.createIndex({ sessionId: 1, status: 1, sendAt: 1 }),
    c.memories.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.memories.createIndex({ owner: 1, createdAt: 1 }),
  ])
}

export async function getDb(): Promise<Db> {
  const client = await clientPromise()
  const db = client.db(process.env.MONGODB_DB || "vaani")
  globalForMongo.__vaaniIndexes ??= ensureIndexes(db).catch((err) => {
    globalForMongo.__vaaniIndexes = undefined // retry on the next request
    throw err
  })
  await globalForMongo.__vaaniIndexes
  return db
}
