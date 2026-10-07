import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { describeProposal } from "@/lib/agent/describe"
import { selectToolsForText } from "@/lib/agent/router"
import { DemoWorkspace } from "@/lib/workspace/demo"
import { agentContext } from "./agent-context"
import { addFocusRule, bestSlot, describeFocus, focusRule, planFocusDay, stopFocusRule } from "./focus"

const pushes = vi.hoisted(() => ({ sent: [] as { title: string; body: string }[] }))
vi.mock("./push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./push")>()),
  pushConfigured: () => true,
  sendToSession: async (_db: unknown, _id: string, p: { title: string; body: string }) => {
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
let ws: DemoWorkspace
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true })
  vi.setSystemTime(ist("09:00"))
  db = client.db(`t_${crypto.randomUUID().slice(0, 8)}`)
  await ensureIndexes(db)
  pushes.sent.splice(0)
  // Thursday: standup 10:00-10:15, design review 16:00-17:00.
  me = await createSession(db, TZ, ist("09:00"))
  ws = new DemoWorkspace(me.workspace, TZ)
})
afterEach(() => vi.useRealTimers())

describe("the rule", () => {
  it("is checked, and said plainly (on the card too)", () => {
    expect(() => focusRule({ title: "Study", minutes: 5 })).toThrow(/15 minutes and 8 hours/)
    expect(() => focusRule({ title: "Study", minutes: 180, from: "20:00", to: "22:00" })).toThrow(/too short/)
    const r = focusRule({ title: " Study ", minutes: 120, days: [5, 1, 2, 3, 4, 4], prefer: "morning" })
    expect(r).toMatchObject({ title: "Study", minutes: 120, days: [1, 2, 3, 4, 5], from: "08:00", to: "21:00", prefer: "morning" })
    expect(describeFocus(r)).toBe("2 hours for Study, weekdays, between 08:00 and 21:00, mornings preferred")
    expect(describeProposal("protect_time", { title: "Study", minutes: 120, days: [], prefer: "any" })).toBe("Protect 2 hours for Study every day, between 08:00 and 21:00: added to your calendar each day, and moved if a meeting lands on it")
  })

  it("the best free time: in the preferred part of the day if it fits", async () => {
    const events = await ws.listEvents({ from: "2026-10-01T00:00", to: "2026-10-01T23:59" })
    const base = { minutes: 120, from: "08:00", to: "21:00" }
    expect(bestSlot(events, { ...base, prefer: "morning" }, "2026-10-01", "2026-10-01T09:00")).toEqual({ start: "2026-10-01T10:15", end: "2026-10-01T12:15" })
    expect(bestSlot(events, { ...base, prefer: "evening" }, "2026-10-01", "2026-10-01T09:00")).toEqual({ start: "2026-10-01T17:00", end: "2026-10-01T19:00" })
    expect(bestSlot(events, { ...base, minutes: 8 * 60, prefer: "any" }, "2026-10-01", "2026-10-01T09:00")).toBeNull()
  })
})

describe("each day", () => {
  it("put in once, moved when a meeting lands on it, and the user hears where", async () => {
    const rule = await addFocusRule(db, me, { title: "Study", minutes: 60, prefer: "afternoon" })
    expect(await planFocusDay(db, me, rule, "2026-10-01", ws, { now: ist("09:00") })).toBe("placed")
    expect(await planFocusDay(db, me, rule, "2026-10-01", ws, { now: ist("09:15") })).toBe("kept")
    const block = (await ws.listEvents({ from: "2026-10-01T00:00", to: "2026-10-01T23:59" })).find((e) => e.title === "Focus: Study")!
    expect(block).toMatchObject({ start: "2026-10-01T12:00", end: "2026-10-01T13:00" })
    await ws.createEvent({ title: "Client call", start: "2026-10-01T12:30", end: "2026-10-01T13:30" })
    expect(await planFocusDay(db, me, rule, "2026-10-01", ws, { now: ist("10:00") })).toBe("moved")
    expect((await ws.getEvent(block.id)).start).toBe("2026-10-01T13:30")
    expect(pushes.sent.at(-1)).toMatchObject({ title: "Study moved to 13:30" })
    expect((await ws.listEvents({ from: "2026-10-01T00:00", to: "2026-10-01T23:59" })).filter((e) => e.title === "Focus: Study")).toHaveLength(1)
  })

  it("deleted by the user: not put back that day; a day it doesn't apply to: nothing", async () => {
    const rule = await addFocusRule(db, me, { title: "Study", minutes: 60, days: [1, 2, 3, 4, 5] })
    await planFocusDay(db, me, rule, "2026-10-01", ws, { now: ist("09:00") })
    const block = (await ws.listEvents({ from: "2026-10-01T00:00", to: "2026-10-01T23:59" })).find((e) => e.title === "Focus: Study")!
    await ws.deleteEvent(block.id)
    expect(await planFocusDay(db, me, rule, "2026-10-01", ws, { now: ist("11:00") })).toBe("skipped")
    expect(await planFocusDay(db, me, rule, "2026-10-01", ws, { now: ist("12:00") })).toBe("skipped")
    expect(await planFocusDay(db, me, rule, "2026-10-03", ws, { now: ist("12:00") })).toBe("off") // Saturday
  })

  it("no room left: said once, nothing double-booked", async () => {
    const rule = await addFocusRule(db, me, { title: "Deep work", minutes: 180, from: "09:00", to: "13:00" })
    expect(await planFocusDay(db, me, rule, "2026-10-05", ws, { now: ist("09:00") })).toBe("placed")
    await ws.createEvent({ title: "Offsite", start: "2026-10-05T09:00", end: "2026-10-05T12:30" })
    expect(await planFocusDay(db, me, rule, "2026-10-05", ws, { now: ist("10:00") })).toBe("no-room")
    expect(await planFocusDay(db, me, rule, "2026-10-05", ws, { now: ist("10:15") })).toBe("no-room")
    expect(pushes.sent.map((p) => p.title)).toEqual(["No room for Deep work today"])
  })

  it("set up from chat: today and tomorrow at once (each undoable); stopping takes the blocks out", async () => {
    const ctx = agentContext(db, me, TZ)
    const out = await ctx.deps.focus!.add({ title: "Study", minutes: 120, prefer: "evening" })
    expect(out.rule).toBe("2 hours for Study, every day, between 08:00 and 21:00, evenings preferred")
    expect(out.placed.map((p) => [p.date, p.start, p.result])).toEqual([
      ["2026-10-01", "2026-10-01T17:00", "placed"],
      ["2026-10-02", "2026-10-02T17:00", "placed"],
    ])
    expect(await collections(db).actions.countDocuments({ sessionId: me._id, tool: "create_event" })).toBe(2)
    const saved = new DemoWorkspace((await collections(db).sessions.findOne({ _id: me._id }))!.workspace, TZ)
    expect((await saved.listEvents({ from: "2026-10-01T00:00", to: "2026-10-02T23:59" })).filter((e) => e.title === "Focus: Study")).toHaveLength(2)
    expect(await stopFocusRule(db, me, out.id, saved, ist("09:00"))).toBe(true)
    expect((await saved.listEvents({ from: "2026-10-01T00:00", to: "2026-10-02T23:59" })).filter((e) => e.title === "Focus: Study")).toHaveLength(0)
  })

  it("is routed", () => {
    const all = ["create_event", "protect_time", "list_protected_time", "stop_protected_time"]
    for (const text of ["Keep 2 hours for study every day", "Block an hour of deep work on weekday mornings", "रोज़ 2 घंटे पढ़ाई के लिए रखो"]) expect(selectToolsForText(text, all), text).toContain("protect_time")
    expect(selectToolsForText("Create a meeting with Rahul at 4", all)).not.toContain("protect_time")
  })
})
