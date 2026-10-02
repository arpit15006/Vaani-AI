import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, ensureIndexes } from "@/lib/db/mongo"
import { VOICE_LLM_PER_DAY, VOICE_LLM_PER_MINUTE, voiceLlmAllowed } from "./voice-limits"

let server: MongoMemoryServer
let client: MongoClient
let db: Db
beforeAll(async () => {
  server = await MongoMemoryServer.create()
  client = await new MongoClient(server.getUri(), CLIENT_OPTIONS).connect()
  db = client.db("t_voice_limits")
  await ensureIndexes(db)
}, 120_000)
afterAll(async () => {
  await client?.close()
  await server?.stop()
})

describe("the phone agent's model endpoint budget", () => {
  it("caps a burst per minute and the whole day", async () => {
    const day = Date.UTC(2026, 9, 1)
    let minute = day
    let allowed = 0
    for (let i = 0; i < VOICE_LLM_PER_MINUTE + 5; i++) if (await voiceLlmAllowed(db, minute)) allowed++
    expect(allowed).toBe(VOICE_LLM_PER_MINUTE)
    // Spread over the day, the daily cap holds.
    let total = allowed
    for (let m = 1; total < VOICE_LLM_PER_DAY + 10 && m < 200; m++) {
      minute = day + m * 60_000
      for (let i = 0; i < VOICE_LLM_PER_MINUTE; i++) if (await voiceLlmAllowed(db, minute)) total++
    }
    expect(total).toBe(VOICE_LLM_PER_DAY)
  })
})
