// "I'm sick today, move everything": the plan by code, the tool that carries it out, and the card.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import { DemoWorkspace, seedDemoState } from "@/lib/workspace/demo"
import type { CalendarEvent, OutgoingEmail } from "@/lib/workspace/types"
import { approveProposal, propose, ProposalError } from "@/lib/server/proposals"
import { describeProposal, spokenSummary } from "./describe"
import { computeDayPlan, guestEmail, planDayChange, planLines, targetDays, type DayChangeInput } from "./day-plan"
import { selectToolsForText } from "./router"
import { createTools } from "./tools"

const TZ = "Asia/Kolkata"
const NINE = new Date("2026-10-01T09:00:00+05:30") // Thursday
const ev = (id: string, start: string, end: string, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({ id, title: id, start, end, ...extra })
const OWNER = "me@example.com"
const plan = (events: CalendarEvent[], input: Partial<DayChangeInput>, now = "2026-10-01T09:00") => planDayChange(events, { date: "2026-10-01", action: "move", ...input }, { now, owner: OWNER })

describe("the plan", () => {
  it("each meeting at its own time on the next working day when that's free; guests other than the user kept", () => {
    const p = plan([ev("standup", "2026-10-01T10:00", "2026-10-01T10:15"), ev("review", "2026-10-01T16:00", "2026-10-01T17:00", { attendees: ["Priya@acme.example", OWNER] })], {})
    expect(p.days).toEqual({ from: "2026-10-02", to: "2026-10-06" }) // Fri, then Mon and Tue (no weekend)
    expect(p.items.map((i) => [i.id, i.to?.start, i.guests])).toEqual([
      ["standup", "2026-10-02T10:00", []],
      ["review", "2026-10-02T16:00", ["priya@acme.example"]],
    ])
  })

  it("only what's still ahead, or in the part of the day asked about", () => {
    const day = [ev("a", "2026-10-01T10:00", "2026-10-01T10:30"), ev("b", "2026-10-01T14:00", "2026-10-01T15:00"), ev("c", "2026-10-01T17:00", "2026-10-01T17:30")]
    expect(plan(day, {}, "2026-10-01T12:00").items.map((i) => i.id)).toEqual(["b", "c"])
    expect(plan(day, { fromTime: "12:00", untilTime: "16:00" }).items.map((i) => i.id)).toEqual(["b"])
    // All-day entries and another day's meetings are never touched.
    expect(plan([...day, ev("holiday", "2026-10-01T00:00", "2026-10-02T00:00"), ev("fri", "2026-10-02T10:00", "2026-10-02T11:00")], {}).items.map((i) => i.id)).toEqual(["a", "b", "c"])
  })

  it("the same time taken: the next day at that time, else the first free time that fits; never double-booked", () => {
    const p = plan(
      [ev("a", "2026-10-01T11:00", "2026-10-01T12:00"), ev("b", "2026-10-01T11:00", "2026-10-01T11:30"), ev("fri", "2026-10-02T11:00", "2026-10-02T12:00"), ev("mon", "2026-10-05T11:00", "2026-10-05T12:00"), ev("tue", "2026-10-06T11:00", "2026-10-06T12:00")],
      {},
    )
    const [a, b] = p.items
    expect(a.to).toEqual({ start: "2026-10-02T09:00", end: "2026-10-02T10:00" })
    expect(b.to).toEqual({ start: "2026-10-02T10:00", end: "2026-10-02T10:30" })
  })

  it("no room in the days asked for: said, and that one stays", () => {
    const busy = ev("busy", "2026-10-02T09:00", "2026-10-02T18:00")
    const p = plan([ev("a", "2026-10-01T15:00", "2026-10-01T16:00"), busy], { moveFrom: "2026-10-02", moveTo: "2026-10-02" })
    expect(p.items[0]).toMatchObject({ problem: "No free time for it between 2026-10-02 and 2026-10-02" })
    expect(p.items[0].to).toBeUndefined()
    expect(planLines(p)).toBe('"a" at 15:00 → stays (no free time for it between 2026-10-02 and 2026-10-02)')
  })

  it("a weekend is skipped unless asked for by date; a long meeting keeps its length inside working hours", () => {
    expect(targetDays({ date: "2026-10-02", action: "move" })).toEqual({ from: "2026-10-05", to: "2026-10-07" })
    const p = plan([ev("workshop", "2026-10-01T14:00", "2026-10-01T17:00")], { moveFrom: "2026-10-03" })
    expect(p.items[0].to).toEqual({ start: "2026-10-03T14:00", end: "2026-10-03T17:00" })
  })

  it("cancelling: every meeting left, no new times", () => {
    const p = plan([ev("a", "2026-10-01T10:00", "2026-10-01T11:00", { attendees: ["x@y.example"] })], { action: "cancel" })
    expect(p.items).toEqual([{ id: "a", title: "a", start: "2026-10-01T10:00", end: "2026-10-01T11:00", guests: ["x@y.example"], invited: false }])
    expect(planLines(p)).toBe('"a" at 10:00 → cancelled, telling x@y.example')
  })

  it("the guests' email says what happened and why, never 'today'", () => {
    expect(guestEmail({ userName: "Aarav Shah", title: "Design review", start: "2026-10-01T16:00", to: "2026-10-02T16:00", reason: "Aarav is unwell." })).toEqual({
      subject: "Design review: moved to Friday 2 October at 4 PM",
      body: "Hi,\n\nAarav is unwell, so Aarav has moved Design review from Thursday 1 October at 4 PM to Friday 2 October at 4 PM. Sorry for the late change.\n\nThanks,\nVaani, Aarav's assistant",
    })
    expect(guestEmail({ userName: "Aarav", title: "Sync", start: "2026-10-01T10:30" }).subject).toBe("Sync on Thursday 1 October at 10:30 AM: cancelled")
  })
})

describe("the tool", () => {
  const setup = () => {
    const ws = new DemoWorkspace(seedDemoState(TZ, NINE), TZ)
    const sent: OutgoingEmail[] = []
    const actions: string[] = []
    const tools = createTools(ws, {
      timeZone: TZ,
      now: () => NINE,
      recordAction: async (a) => {
        actions.push(a.tool)
        return `act_${actions.length}`
      },
      scheduleEmail: async (e) => {
        sent.push(e)
        return { actionId: "em", sendAt: NINE }
      },
    })
    return { ws, sent, actions, tools }
  }
  type Out = { done: { title: string; to?: string; actionId?: string }[]; skipped: { title: string; why: string }[]; emailedGuests: number }
  const run = async (tools: ReturnType<typeof createTools>, input: Partial<DayChangeInput>) => (await tools.change_day.execute!({ date: "2026-10-01", action: "move", tellGuests: true, ...input } as DayChangeInput & { tellGuests: boolean }, { toolCallId: "t", messages: [], context: {} } as never)) as Out

  it("moves the day, each change undoable, and emails the guests the reason", async () => {
    const { ws, sent, actions, tools } = setup()
    const out = await run(tools, { reason: "Aarav is unwell" })
    expect(out.done.map((d) => [d.title, d.to])).toEqual([
      ["Daily standup", "2026-10-02T10:00"],
      ["Design review with Priya", "2026-10-02T16:00"],
    ])
    expect(actions).toEqual(["update_event", "update_event"])
    expect((await ws.getEvent("evt_design")).start).toBe("2026-10-02T16:00")
    expect(sent).toEqual([expect.objectContaining({ to: "priya@acme.example", subject: "Design review with Priya: moved to Friday 2 October at 4 PM" })])
    expect(sent[0].body).toContain("Aarav is unwell, so Aarav has moved")
    expect(out.emailedGuests).toBe(1)
  })

  it("guests Google already tells (Vaani invited them) aren't emailed twice; 'don't tell them' tells nobody", async () => {
    const { ws, sent, tools } = setup()
    await ws.deleteEvent("evt_design")
    await ws.createEvent({ title: "Design review with Priya", start: "2026-10-01T16:00", end: "2026-10-01T17:00", attendees: ["priya@acme.example"], invite: true })
    await run(tools, {})
    expect(sent).toEqual([])
    const b = setup()
    await run(b.tools, { tellGuests: false })
    expect(b.sent).toEqual([])
  })

  it("cancels: deleted (undoable), guests told it's cancelled", async () => {
    const { ws, sent, actions, tools } = setup()
    const out = await run(tools, { action: "cancel", reason: "Aarav has a family emergency" })
    expect(out.done.map((d) => d.title)).toEqual(["Daily standup", "Design review with Priya"])
    expect(actions).toEqual(["delete_event", "delete_event"])
    expect((await ws.listEvents({ from: "2026-10-01T00:00", to: "2026-10-01T23:59" })).length).toBe(0)
    expect(sent[0].subject).toBe("Design review with Priya on Thursday 1 October at 4 PM: cancelled")
  })

  it("the calendar changed after the card: a meeting moved or deleted meanwhile is left alone, a new clash isn't overwritten", async () => {
    const { ws, tools } = setup()
    const approved = await computeDayPlan(ws, { date: "2026-10-01", action: "move" }, TZ, NINE)
    await ws.updateEvent("evt_standup", { start: "2026-10-01T10:30", end: "2026-10-01T10:45" })
    await ws.createEvent({ title: "New thing", start: "2026-10-02T16:00", end: "2026-10-02T16:30" })
    const t = createTools(ws, { timeZone: TZ, now: () => NINE, dayPlan: async () => approved })
    const out = (await t.change_day.execute!({ date: "2026-10-01", action: "move", tellGuests: true }, { toolCallId: "t", messages: [], context: {} } as never)) as Out
    expect(out.done).toEqual([])
    expect(out.skipped).toEqual([
      { title: "Daily standup", why: "it was moved since" },
      { title: "Design review with Priya", why: "something else is there now" },
    ])
  })
})

describe("asking for it", () => {
  it("is offered when the day changes, not for one meeting", () => {
    const all = ["list_events", "update_event", "change_day"]
    for (const text of ["I'm sick today, move everything", "Clear my afternoon", "Cancel all my meetings tomorrow", "Aaj tabiyat theek nahi, sab shift kar do", "आज मेरी तबियत ठीक नहीं है"]) expect(selectToolsForText(text, all), text).toContain("change_day")
    expect(selectToolsForText("Move my 3 pm to 4", all)).not.toContain("change_day")
  })

  it("the card names the day, the part of it, where they go and what guests hear; said aloud as dates", () => {
    expect(describeProposal("change_day", { date: "2026-10-01", action: "move", fromTime: "12:00", reason: "Aarav is unwell", tellGuests: true })).toBe('Move the meetings on 2026-10-01 (from 12:00) to the next free times; guests are told: "Aarav is unwell"')
    expect(describeProposal("change_day", { date: "2026-10-01", action: "cancel", tellGuests: false })).toBe("Cancel the meetings on 2026-10-01; guests aren't told")
    expect(spokenSummary('Move the meetings on 2026-10-01 to the next free times: "Standup" at 10:00 → Fri 2026-10-02 10:00', { voice: true })).toBe('Move the meetings on Thursday 1 October to the next free times: "Standup" at 10 AM to Friday 2 October at 10 AM')
  })
})

describe("from the app", () => {
  let server: MongoMemoryServer
  let client: MongoClient
  let db: Db
  beforeAll(async () => {
    server = await MongoMemoryServer.create()
    client = await new MongoClient(server.getUri(), CLIENT_OPTIONS).connect()
    db = client.db("dayplan")
    await ensureIndexes(db)
  }, 120_000)
  afterAll(async () => {
    await client?.close()
    await server?.stop()
  }, 60_000)
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true })
    vi.setSystemTime(NINE)
  })
  afterEach(() => vi.useRealTimers())

  it("the plan is on the card, and approving it carries out that plan", async () => {
    const s = await createSession(db, TZ, NINE)
    const p = await propose(db, s, { source: "call", sourceLabel: "Talk", tool: "change_day", input: { date: "2026-10-01", reason: "Aarav is unwell" }, notify: false })
    expect(p.summary).toMatch(/^Move the meetings on 2026-10-01 to the next free times; guests are told: "Aarav is unwell": "Daily standup" at 10:00 → Fri 2026-10-02 10:00; "Design review with Priya" at 16:00 → Fri 2026-10-02 16:00, telling priya@acme.example$/)
    const done = await approveProposal(db, s, p._id, undefined, NINE)
    expect(done.status).toBe("approved")
    const events = (await collections(db).sessions.findOne({ _id: s._id }))!.workspace.events
    expect(events.find((e) => e.id === "evt_standup")!.start).toBe("2026-10-02T10:00")
  })

  it("nothing left that day: said before any card", async () => {
    const s = await createSession(db, TZ, NINE)
    await expect(propose(db, s, { source: "call", sourceLabel: "Talk", tool: "change_day", input: { date: "2026-10-04" }, notify: false })).rejects.toThrow(ProposalError)
  })
})
