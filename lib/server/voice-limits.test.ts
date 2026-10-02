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
    // The real limits are 40 a minute and 600 a day; the same logic with small numbers keeps this fast.
    expect([VOICE_LLM_PER_MINUTE, VOICE_LLM_PER_DAY]).toEqual([40, 600])
    const limits = { perMinute: 3, perDay: 10 }
    const day = Date.UTC(2026, 9, 1)
    let allowed = 0
    for (let i = 0; i < limits.perMinute + 2; i++) if (await voiceLlmAllowed(db, day, limits)) allowed++
    expect(allowed).toBe(limits.perMinute)
    // Spread over the day, the daily cap holds.
    let total = allowed
    for (let m = 1; m < 10; m++) for (let i = 0; i < limits.perMinute; i++) if (await voiceLlmAllowed(db, day + m * 60_000, limits)) total++
    expect(total).toBe(limits.perDay)
    // The next day starts fresh.
    expect(await voiceLlmAllowed(db, day + 24 * 60 * 60_000, limits)).toBe(true)
  })

})
