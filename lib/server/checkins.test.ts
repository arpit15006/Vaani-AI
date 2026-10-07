// After-meeting check-ins: asked once, a few minutes after a meeting with other people ends, never
// for a solo block or at night; the answer goes with the meeting's details.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { DemoWorkspace } from "@/lib/workspace/demo"
import { checkinNote, checkinQuestion, justEnded, runCheckins, upcomingCheckins } from "./checkins"

const pushes = vi.hoisted(() => ({ sent: [] as { title: string; body: string; url?: string }[] }))
vi.mock("./push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./push")>()),
  pushConfigured: () => true,
  sendToSession: async (_db: unknown, _id: string, p: { title: string; body: string; url?: string }) => {
    pushes.sent.push(p)
    return 1
  },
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

const TZ = "Asia/Kolkata"
const ist = (hhmm: string) => new Date(`2026-10-01T${hhmm}:00+05:30`)
let me: SessionDoc
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true })
  vi.setSystemTime(ist("09:00"))
  db = client.db(`t_${crypto.randomUUID().slice(0, 8)}`)
  await ensureIndexes(db)
  pushes.sent.splice(0)
  // The sandbox: standup 10:00-10:15 (alone), "Design review with Priya" 16:00-17:00 (priya@acme.example).
  me = await createSession(db, TZ, ist("09:00"))
  await collections(db).deviceTokens.insertOne({ _id: "dev1", sessionId: me._id, name: "iPhone", prefix: "abcd", createdAt: ist("09:00"), expiresAt: ist("23:00") })
})
afterEach(() => vi.useRealTimers())
const ws = () => new DemoWorkspace(me.workspace, TZ)

describe("which meetings", () => {
  it("only ones with someone else, ended a few minutes ago (not just now, not long ago)", () => {
    const events = me.workspace.events
    const owner = me.workspace.owner.email
    expect(justEnded(events, owner, "2026-10-01T17:03").map((e) => e.id)).toEqual([])
    expect(justEnded(events, owner, "2026-10-01T17:10").map((e) => e.id)).toEqual(["evt_design"])
    expect(justEnded(events, owner, "2026-10-01T18:00").map((e) => e.id)).toEqual([])
    // The standup is a solo block.
    expect(justEnded(events, owner, "2026-10-01T10:25")).toEqual([])
  })
})

describe("the sweep", () => {
  it("asks once, with a link that opens the chat on it", async () => {
    expect(await runCheckins(db, { now: ist("17:10") })).toEqual({ sessions: 1, asked: 1 })
    expect(await runCheckins(db, { now: ist("17:25") })).toEqual({ sessions: 1, asked: 0 })
    expect(pushes.sent).toEqual([{ title: "How did Design review with Priya go?", body: "Any follow-ups? Tell me and I'll set them up for your OK.", url: "/chat?checkin=evt_design", tag: "checkin" }])
  })

  it("never at night, not when turned off, and not for someone with no phone or browser to tell", async () => {
    await collections(db).sessions.updateOne({ _id: me._id }, { $set: { "workspace.events": [{ id: "late", title: "Call with Rahul", start: "2026-10-01T22:00", end: "2026-10-01T22:30", attendees: ["rahul@x.example"] }] } })
    expect((await runCheckins(db, { now: ist("22:40") })).asked).toBe(0)
    await collections(db).sessions.updateOne({ _id: me._id }, { $set: { checkins: false } })
    expect((await runCheckins(db, { now: ist("17:10") })).asked).toBe(0)
    await collections(db).sessions.updateOne({ _id: me._id }, { $unset: { checkins: "" } })
    await collections(db).deviceTokens.deleteMany({})
    expect(await runCheckins(db, { now: ist("17:10") })).toEqual({ sessions: 0, asked: 0 })
  })
})

describe("the answer", () => {
  it("goes with which meeting it was and who was there; a meeting gone since is left out", async () => {
    const note = await checkinNote(ws(), "evt_design")
    expect(note).toContain('[Check-in] You asked the user how "Design review with Priya" went (event evt_design, 2026-10-01 16:00 to 17:00, with priya@acme.example, Priya)')
    expect(note).toContain("track_promise")
    expect(await checkinNote(ws(), "evt_gone")).toBeNull()
    expect(await checkinNote(ws(), "../bad id")).toBeNull()
  })

  it("the iPhone schedules its own for today's meetings with others still to end", async () => {
    expect(await upcomingCheckins(ws(), TZ, ist("12:00"))).toEqual([{ id: "evt_design", title: "Design review with Priya", end: "2026-10-01T17:00", people: ["priya@acme.example", "Priya"] }])
    expect(await upcomingCheckins(ws(), TZ, ist("17:30"))).toEqual([])
    expect(checkinQuestion({ title: "Design review with Priya" }).title).toBe("How did Design review with Priya go?")
  })
})
