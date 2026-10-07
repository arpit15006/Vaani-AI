import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { selectToolsForText } from "@/lib/agent/router"
import { addTouch, runTouch } from "./touch"

const pushes = vi.hoisted(() => ({ sent: [] as { title: string; body: string; url?: string }[] }))
vi.mock("./push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./push")>()),
  pushConfigured: () => true,
  sendToSession: async (_db: unknown, _id: string, p: { title: string; body: string; url?: string }) => (pushes.sent.push(p), 1),
}))

let server: MongoMemoryServer
let client: MongoClient
let db: Db
beforeAll(async () => {
  server = await MongoMemoryServer.create()
  client = await new MongoClient(server.getUri(), CLIENT_OPTIONS).connect()
}, 120_000)
afterAll(async () => {
  await client?.close()
  await server?.stop()
}, 60_000)
let me: SessionDoc
beforeEach(async () => {
  db = client.db(`t_${crypto.randomUUID().slice(0, 8)}`)
  await ensureIndexes(db)
  pushes.sent.splice(0)
  me = await createSession(db, "Asia/Kolkata")
  await collections(db).sessions.updateOne({ _id: me._id }, { $set: { expiresAt: new Date("2027-01-01") } })
})
const ist = (date: string, hhmm = "11:00") => new Date(`${date}T${hhmm}:00+05:30`)

describe("staying in touch", () => {
  it("nudged once the stretch passes with no contact, with a hello ready; not again for a stretch", async () => {
    await addTouch(db, me, { name: "Mom", everyDays: 14, phone: "+919812345678" }, ist("2026-10-01"))
    expect(await runTouch(db, { now: ist("2026-10-10") })).toBe(0)
    expect(await runTouch(db, { now: ist("2026-10-16", "07:00") })).toBe(0) // too early in the day
    expect(await runTouch(db, { now: ist("2026-10-16") })).toBe(1)
    expect(pushes.sent[0]).toMatchObject({ title: "Say hi to Mom?", body: "You haven't been in touch for 2 weeks. A WhatsApp hello is ready: tap to send." })
    expect(pushes.sent[0].url).toMatch(/^https:\/\/wa\.me\/919812345678\?text=Hi%20Mom/)
    expect(await runTouch(db, { now: ist("2026-10-20") })).toBe(0)
  })

  it("a conversation through Vaani in that time counts as being in touch", async () => {
    await addTouch(db, me, { name: "Rahul Verma", everyDays: 7 }, ist("2026-10-01"))
    await collections(db).outboundCalls.insertOne({ _id: "oc_000000000001", sessionId: me._id, status: "done", contact: { name: "Rahul Verma", phone: "" }, createdAt: new Date() } as never)
    expect(await runTouch(db, { now: new Date(Date.now() + 8 * 86_400_000) })).toBe(0)
  })

  it("said again changes the stretch, not a second person; and it's routed", async () => {
    await addTouch(db, me, { name: "Mom", everyDays: 14 })
    await addTouch(db, me, { name: "mom", everyDays: 7 })
    expect(await collections(db).touch.find({}).toArray()).toEqual([expect.objectContaining({ name: "Mom", everyDays: 7 })])
    expect(selectToolsForText("Keep in touch with Mom every two weeks", ["list_events", "keep_in_touch"])).toContain("keep_in_touch")
  })
})
