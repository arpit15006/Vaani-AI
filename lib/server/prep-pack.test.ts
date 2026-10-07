// Prep packs: today's meetings with others, read by code. Who's coming, the last email, open promises.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { DemoWorkspace } from "@/lib/workspace/demo"
import { nameOf, packLine, todaysPacks } from "./prep-pack"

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

const TZ = "Asia/Kolkata"
const ist = (hhmm: string) => new Date(`2026-10-01T${hhmm}:00+05:30`)
let me: SessionDoc
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true })
  vi.setSystemTime(ist("09:00"))
  db = client.db(`t_${crypto.randomUUID().slice(0, 8)}`)
  await ensureIndexes(db)
  // The sandbox: standup 10:00 (alone), "Design review with Priya" 16:00 (priya@acme.example).
  me = await createSession(db, TZ, ist("09:00"))
})
afterEach(() => vi.useRealTimers())
const ws = () => new DemoWorkspace(me.workspace, TZ)

describe("prep packs", () => {
  it("today's meetings with someone, not solo blocks; who, the last email, and open promises with them", async () => {
    await collections(db).promises.insertMany([
      { _id: "pr1", sessionId: me._id, who: "me", person: { name: "Priya Sharma", email: "priya@acme.example" }, what: "Send the deck", due: "2026-10-01", source: "chat", status: "open", createdAt: ist("08:00"), updatedAt: ist("08:00") },
      { _id: "pr2", sessionId: me._id, who: "them", person: { name: "Rahul Verma" }, what: "Share the designs", source: "chat", status: "open", createdAt: ist("08:00"), updatedAt: ist("08:00") },
      { _id: "pr3", sessionId: me._id, who: "me", person: { name: "Priya Sharma" }, what: "Book the room", source: "chat", status: "done", createdAt: ist("08:00"), updatedAt: ist("08:00") },
    ] as never)
    const packs = await todaysPacks(db, me, ws(), ist("09:00"))
    expect(packs.map((p) => p.title)).toEqual(["Design review with Priya"])
    const [p] = packs
    expect(p.people).toContain("Priya Sharma")
    expect(p.promises).toEqual(["You: Send the deck (for Priya), due today"])
    expect(p.line).toMatch(/^With Priya/)
    expect(p.line).toContain("Open: You: Send the deck (for Priya), due today.")
  })

  it("not a meeting that has already started, and nothing in the evening", async () => {
    expect(await todaysPacks(db, me, ws(), ist("16:05"))).toEqual([])
  })

  it("names from an address, and the line kept short", () => {
    expect(nameOf('"Priya Sharma" <priya@acme.example>')).toBe("Priya Sharma")
    expect(nameOf("rahul.verma@x.example")).toBe("Rahul")
    expect(packLine({ people: ["Priya Sharma", "Rahul Verma", "Ananya Rao", "Kabir"], lastEmails: [{ who: "Priya Sharma", subject: "Q3 deck", when: "2026-09-30T10:00" }], promises: ["Rahul: share the designs", "You: book the room"] })).toBe(
      'With Priya, Rahul and 2 more. Last: "Q3 deck" from Priya. Open: Rahul: share the designs (+1).',
    )
    expect(packLine({ people: [], lastEmails: [], promises: [] })).toBe("")
  })
})
