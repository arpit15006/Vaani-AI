import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import { glance } from "./glance"
import { addItems } from "./lists"
import { addPromise } from "./promises"

let server: MongoMemoryServer
let client: MongoClient
let db: Db
beforeAll(async () => {
  server = await MongoMemoryServer.create()
  client = await new MongoClient(server.getUri(), CLIENT_OPTIONS).connect()
  db = client.db("glance")
  await ensureIndexes(db)
}, 120_000)
afterAll(async () => {
  await client?.close()
  await server?.stop()
}, 60_000)

const ist = (hhmm: string) => new Date(`2026-10-01T${hhmm}:00+05:30`)

describe("what's next", () => {
  it("the next meeting, how many after, what's due and the to-dos, in a sentence", async () => {
    const me = await createSession(db, "Asia/Kolkata", ist("09:00"))
    await addPromise(db, me, { who: "me", what: "Send Rahul the deck", due: "2026-10-01", source: "chat" }, ist("09:00"))
    await addItems(db, me._id, undefined, ["Call the bank"])
    const g = await glance(db, me, ist("09:30"))
    expect(g.next).toMatchObject({ title: "Daily standup", at: "10 AM" })
    expect(g.say).toBe("Next is Daily standup at 10 AM. 1 more after that. Due: Send Rahul the deck. 1 thing on your to-do list.")
    const evening = await glance(db, me, ist("18:00"))
    expect(evening.say).toMatch(/^Nothing else on your calendar today\./)
  })
})
