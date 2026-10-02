import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, ensureIndexes } from "@/lib/db/mongo"
import { sharedQuota } from "./quotas"

let server: MongoMemoryServer
let client: MongoClient
let db: Db
beforeAll(async () => {
  server = await MongoMemoryServer.create()
  client = await new MongoClient(server.getUri(), CLIENT_OPTIONS).connect()
  db = client.db("t_quotas")
  await ensureIndexes(db)
}, 120_000)
afterAll(async () => {
  await client?.close()
  await server?.stop()
})

describe("shared daily budgets", () => {
  it("demo traffic using up its share never locks out a connected account", async () => {
    const now = Date.UTC(2026, 9, 1, 12)
    const demo = {}
    const connected = { google: { sub: "1", email: "a@b.co", name: "A", refreshToken: "r", scopes: [], connectedAt: new Date() } }
    let ok = 0
    for (let i = 0; i < 40; i++) if ((await sharedQuota(db, "tavily", demo, now)).ok) ok++
    expect(ok).toBe(30)
    expect((await sharedQuota(db, "tavily", demo, now)).ok).toBe(false)
    expect((await sharedQuota(db, "tavily", connected, now)).ok).toBe(true)
  })
})
