import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { briefingForCaller } from "./calls"
import { addItems, checkOff } from "./lists"
import { addPromise } from "./promises"
import { runWrapUps, wrapFacts, wrapScript } from "./wrapup"

const pushes = vi.hoisted(() => ({ sent: [] as { title: string; url?: string }[] }))
vi.mock("./push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./push")>()),
  pushConfigured: () => true,
  sendToSession: async (_db: unknown, _id: string, p: { title: string; url?: string }) => {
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
const ist = (hhmm: string, date = "2026-10-01") => new Date(`${date}T${hhmm}:00+05:30`)
let me: SessionDoc
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true })
  vi.setSystemTime(ist("09:00"))
  db = client.db(`t_${crypto.randomUUID().slice(0, 8)}`)
  await ensureIndexes(db)
  pushes.sent.splice(0)
  // The sandbox: today standup 10:00 and "Design review with Priya" 16:00; tomorrow the mentor 1:1 at 11:00 and dinner.
  me = await createSession(db, TZ, ist("09:00"))
})
afterEach(() => vi.useRealTimers())

describe("what the wrap-up says", () => {
  it("today, what's still waiting, and tomorrow's start, from the facts alone", async () => {
    await addPromise(db, me, { who: "me", what: "Send Rahul the deck", due: "2026-10-02", source: "chat" }, ist("09:00"))
    const done = await addPromise(db, me, { who: "them", what: "Share the notes", source: "chat" }, ist("09:00"))
    await collections(db).promises.updateOne({ _id: done._id }, { $set: { status: "done", updatedAt: ist("18:00") } })
    await addItems(db, me._id, undefined, ["Call the bank", "Book tickets"])
    await addItems(db, me._id, "shopping", ["milk"])
    await checkOff(db, me._id, "shopping", ["milk"], ist("19:00"))
    const f = await wrapFacts(db, me, ist("21:00"))
    expect(f).toMatchObject({ firstName: "Aarav", met: ["Daily standup", "Design review with Priya"], promisesDone: 1, itemsDone: 1, todosLeft: 2, tomorrow: { first: { title: "1:1 with Rahul (mentor)", at: "11 AM" }, count: 2, birthdays: [] } })
    expect(wrapScript(f).map((s) => s.text)).toEqual([
      "Good evening, Aarav. Here's your wrap-up for today.",
      "You had 2 meetings: Daily standup and Design review with Priya. One promise marked done. One thing ticked off your lists.",
      "You: Send Rahul the deck, due tomorrow. 2 things still on your to-do list.",
      "Tomorrow starts with 1:1 with Rahul (mentor) at 11 AM, and you have 2 meetings in all. Anything worth keeping from today? Say “add to my journal” and tell me. Or ask me to move something for tomorrow.",
    ])
  })

  it("a quiet day says so, and nothing waiting means no waiting section", () => {
    const s = wrapScript({ firstName: "A", met: [], promisesDone: 0, itemsDone: 0, pending: [], todosLeft: 0, approvals: 0, unanswered: 0, tomorrow: { count: 0, birthdays: ["Priya"] } })
    expect(s.map((x) => x.id)).toEqual(["hello", "today", "close"])
    expect(s[1].text).toBe("No meetings today.")
    expect(s[2].text).toBe("Tomorrow's calendar is clear so far. It's Priya's birthday tomorrow. Anything worth keeping from today? Say “add to my journal” and tell me. Or ask me to move something for tomorrow.")
  })
})

describe("hearing it", () => {
  it("the call screen gets today's as a briefing; an old day's isn't kept", async () => {
    vi.setSystemTime(ist("21:05"))
    const b = await briefingForCaller(db, me, { timeZone: TZ, date: "wrap-2026-10-01", now: ist("21:05") })
    expect(b).toMatchObject({ id: "wrap-2026-10-01", by: "template" })
    expect(b.sections[0].text).toBe("Good evening, Aarav. Here's your wrap-up for today.")
    await expect(briefingForCaller(db, me, { timeZone: TZ, date: "wrap-2026-09-30", now: ist("21:05") })).rejects.toThrow(/isn't kept/)
  })

  it("browsers get a notification at the time, once; off or another time means none", async () => {
    await collections(db).pushSubs.insertOne({ _id: "sub1", sessionId: me._id, subscription: { endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "p", auth: "a" } }, timeZone: TZ, lang: "en", city: null, createdAt: ist("09:00"), expiresAt: ist("09:00", "2026-12-01") } as never)
    expect(await runWrapUps(db, { now: ist("20:50") })).toEqual({ sent: 0 })
    expect(await runWrapUps(db, { now: ist("21:05") })).toEqual({ sent: 1 })
    expect(await runWrapUps(db, { now: ist("21:20") })).toEqual({ sent: 0 })
    expect(pushes.sent).toEqual([expect.objectContaining({ title: "Your evening wrap-up", url: "/call?id=wrap-2026-10-01" })])
    await collections(db).sessions.updateOne({ _id: me._id }, { $set: { wrapUp: { enabled: false, time: "21:00" } } })
    expect(await runWrapUps(db, { now: ist("21:05", "2026-10-02") })).toEqual({ sent: 0 })
  })
})
