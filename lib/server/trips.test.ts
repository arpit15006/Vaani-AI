import { takeList } from "@/lib/agent/tickets"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { checkTicket, looksLikeTicket, ticketLine } from "@/lib/agent/tickets"
import { selectToolsForText } from "@/lib/agent/router"
import { buildCallFacts } from "@/lib/calls/facts"
import { checkScript, templateScript } from "@/lib/calls/script"
import { scriptedGenerateModel } from "@/lib/test/mock-model"
import type { CalendarEvent, Email, Workspace } from "@/lib/workspace/types"
import { runTripReminders, scanTrips, tripsForCall, upcomingTrips } from "./trips"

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
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true })
  vi.setSystemTime(ist("09:00"))
  db = client.db(`t_${crypto.randomUUID().slice(0, 8)}`)
  await ensureIndexes(db)
  pushes.sent.splice(0)
  me = await createSession(db, TZ, ist("09:00"))
  await collections(db).sessions.updateOne({ _id: me._id }, { $set: { google: { sub: "s", email: "arpit@example.com", name: "Arpit Patel", refreshToken: "r", scopes: [], connectedAt: ist("09:00") } } })
  me = (await collections(db).sessions.findOne({ _id: me._id }))!
})
afterEach(() => vi.useRealTimers())

const IRCTC: Email = { id: "t1", from: "IRCTC <ticketadmin@irctc.example>", to: "arpit@example.com", subject: "Booking Confirmed, PNR 4567891234", body: "Train 12951 Mumbai Rajdhani. Boarding NDLS. Departure 09-Oct-2026 16:55. Coach B2 Berth 34.", receivedAt: "2026-10-01T08:00", unread: true }
const PROMO: Email = { id: "p1", from: "MakeMyTrip <deals@mmt.example>", to: "arpit@example.com", subject: "Flat 20% off on flights!", body: "Book your trip now", receivedAt: "2026-10-01T08:00", unread: true }
const ticket = { isBooking: true, kind: "train" as const, title: "Train 12951 to Mumbai", start: "2026-10-09 16:55", end: "2026-10-10 08:35", place: "New Delhi (NDLS)", reference: "4567891234", seat: "Coach B2, berth 34" }
function inbox(emails: Email[], events: CalendarEvent[] = []) {
  return { listEmails: async () => emails, readEmail: async (id: string) => emails.find((e) => e.id === id)!, listEvents: async () => events } as unknown as Workspace
}

describe("reading a ticket", () => {
  it("only booking emails are read, never a promotion", () => {
    expect(looksLikeTicket(IRCTC.subject, IRCTC.body)).toBe(true)
    expect(looksLikeTicket("Your e-ticket for Dune", "Screen 3, seats F11-F12, show time 7:30 PM")).toBe(true)
    expect(looksLikeTicket(PROMO.subject, PROMO.body)).toBe(false)
    expect(looksLikeTicket("Lunch?", "Are you free?")).toBe(false)
  })

  it("what the model says is checked: a real time, ahead, within the year", () => {
    expect(checkTicket(ticket, "2026-10-01T09:00")).toEqual({ kind: "train", title: "Train 12951 to Mumbai", start: "2026-10-09T16:55", end: "2026-10-10T08:35", place: "New Delhi (NDLS)", reference: "4567891234", seat: "Coach B2, berth 34" })
    expect(checkTicket({ ...ticket, start: "2026-09-20 10:00" }, "2026-10-01T09:00")).toBeNull()
    expect(checkTicket({ ...ticket, start: "2026-02-30 10:00" }, "2026-10-01T09:00")).toBeNull()
    expect(checkTicket({ ...ticket, start: "2028-01-01 10:00" }, "2026-10-01T09:00")).toBeNull()
    expect(checkTicket({ ...ticket, isBooking: false }, "2026-10-01T09:00")).toBeNull()
    expect(ticketLine(checkTicket(ticket, "2026-10-01T09:00")!)).toBe("Train 12951 to Mumbai leaves at 4:55 PM from New Delhi (NDLS). PNR 4567891234, Coach B2, berth 34.")
  })
})

describe("from the inbox", () => {
  it("a booking becomes a trip and a calendar entry for the user's OK; each email once", async () => {
    const { model, calls } = scriptedGenerateModel([{ text: JSON.stringify(ticket) }])
    expect(await scanTrips(db, me, inbox([PROMO, IRCTC]), { model, now: ist("09:00") })).toEqual({ trips: 1 })
    expect(await scanTrips(db, me, inbox([PROMO, IRCTC]), { model, now: ist("10:00") })).toEqual({ trips: 0 })
    expect(calls()).toBe(1)
    const p = await collections(db).proposals.findOne({ source: "tickets" })
    expect(p).toMatchObject({ tool: "create_event", input: { title: "Train 12951 to Mumbai", date: "2026-10-09", startTime: "16:55", durationMinutes: 940, location: "New Delhi (NDLS)", meet: false } })
    expect(pushes.sent[0]).toMatchObject({ title: "Found: Train 12951 to Mumbai" })
    expect((await upcomingTrips(db, me, ist("10:00"))).map((t) => t.reference)).toEqual(["4567891234"])
  })

  it("already in the calendar (Gmail adds flights itself): kept as a trip, nothing to approve", async () => {
    const { model } = scriptedGenerateModel([{ text: JSON.stringify(ticket) }])
    await scanTrips(db, me, inbox([IRCTC], [{ id: "e1", title: "Train to Mumbai (12951)", start: "2026-10-09T16:55", end: "2026-10-10T08:35" }]), { model, now: ist("09:00") })
    expect(await collections(db).proposals.countDocuments()).toBe(0)
    expect(await collections(db).trips.countDocuments()).toBe(1)
  })

  it("a reminder before it leaves (90 min for a train), once; the morning call says it with the PNR", async () => {
    const { model } = scriptedGenerateModel([{ text: JSON.stringify(ticket) }])
    await scanTrips(db, me, inbox([IRCTC]), { model, now: ist("09:00") })
    expect(await runTripReminders(db, { now: ist("15:00", "2026-10-09") })).toBe(0)
    expect(await runTripReminders(db, { now: ist("15:30", "2026-10-09") })).toBe(1)
    expect(await runTripReminders(db, { now: ist("15:45", "2026-10-09") })).toBe(0)
    expect(pushes.sent.at(-1)).toMatchObject({ title: "Your train is coming up", body: "Train 12951 to Mumbai leaves at 4:55 PM from New Delhi (NDLS). PNR 4567891234, Coach B2, berth 34. Take your photo ID, the ticket or PNR message and water." })
    const trips = await tripsForCall(db, me._id, "2026-10-09")
    const facts = buildCallFacts({ ownerName: "Arpit Patel", callAt: "2026-10-09T08:00", events: [], unread: [], triage: new Map(), waiting: 0, trips })
    expect(facts.attention[0]).toMatchObject({ kind: "travel", title: "Trip today" })
    expect(checkScript(templateScript(facts), facts)).toEqual([])
  })

  it("what to take, by kind of trip", () => {
    expect(takeList("flight")).toBe("Take your photo ID, boarding pass and phone charger.")
    expect(takeList("movie")).toBe("Take the tickets.")
    expect(takeList("other")).toBe("")
  })

  it("is asked about in chat", () => {
    for (const text of ["What's my PNR?", "When is my train?", "मेरी ट्रेन कब है?"]) expect(selectToolsForText(text, ["list_events", "upcoming_trips"]), text).toContain("upcoming_trips")
  })
})
