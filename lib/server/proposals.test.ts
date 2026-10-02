import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession, touchSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { approveProposal, propose, ProposalError, rejectProposal } from "./proposals"
import { createProposal } from "@/lib/db/proposals"
import { proposingTools } from "@/lib/agent/proposals"
import { createTools } from "@/lib/agent/tools"
import { DemoWorkspace } from "@/lib/workspace/demo"
import { addMinutes, nowLocal } from "@/lib/time"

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
})
beforeEach(async () => {
  db = client.db(`t_${crypto.randomUUID().slice(0, 8)}`)
  await ensureIndexes(db)
})

const NOW = new Date() // the sandbox is seeded relative to now
const fresh = async (id: string) => (await touchSession(db, id)) as SessionDoc
const day = (s: SessionDoc) => s.workspace.events[0].start.slice(0, 10)
// Proposals for today could already be in the past, depending on when the tests run.
const tomorrow = (s: SessionDoc) => s.workspace.events.find((e) => e.id === "evt_mentor")!.start.slice(0, 10)

describe("proposals", () => {
  it("does nothing until approved, then runs once through the normal tool (with undo)", async () => {
    const s = await createSession(db, "Asia/Kolkata", NOW)
    const p = await propose(db, s, { source: "mcp", sourceLabel: "Cursor (MCP)", tool: "create_event", input: { title: "Deep work", date: tomorrow(s), startTime: "06:00", durationMinutes: 45 } })
    expect(p.summary).toBe(`Create "Deep work" on ${tomorrow(s)} at 06:00 (45 min)`)
    expect((await fresh(s._id)).workspace.events.some((e) => e.title === "Deep work")).toBe(false)

    const [a, b] = await Promise.all([approveProposal(db, await fresh(s._id), p._id), approveProposal(db, await fresh(s._id), p._id)])
    expect([a.status, b.status]).toContain("approved") // the loser just reports the current status
    const after = await fresh(s._id)
    expect(after.workspace.events.filter((e) => e.title === "Deep work")).toHaveLength(1) // exactly once
    const done = await collections(db).proposals.findOne({ _id: p._id })
    expect(done?.status).toBe("approved")
    expect(await collections(db).actions.countDocuments({ sessionId: s._id, tool: "create_event", status: "done" })).toBe(1)
  })

  it("warns about clashes, computed in code", async () => {
    const s = await createSession(db, "Asia/Kolkata", NOW)
    const busy = s.workspace.events.find((e) => !e.start.endsWith("T00:00"))!
    const p = await propose(db, s, { source: "routine", sourceLabel: "Routine", tool: "create_event", input: { title: "Overlap", date: busy.start.slice(0, 10), startTime: busy.start.slice(11), durationMinutes: 30 } })
    expect(p.warning).toContain(`Clashes with ${busy.title}`)
  })

  it("rejects invalid input and unknown events up front", async () => {
    const s = await createSession(db, "Asia/Kolkata", NOW)
    await expect(propose(db, s, { source: "mcp", sourceLabel: "x", tool: "create_event", input: { title: "x", date: "tomorrow", startTime: "25:00" } })).rejects.toBeInstanceOf(ProposalError)
    await expect(propose(db, s, { source: "mcp", sourceLabel: "x", tool: "delete_event", input: { eventId: "evt_nope" } })).rejects.toThrow("No event with id evt_nope")
  })

  it("a rejected proposal can't be approved afterwards", async () => {
    const s = await createSession(db, "Asia/Kolkata", NOW)
    const ev = s.workspace.events[0]
    const p = await propose(db, s, { source: "mcp", sourceLabel: "x", tool: "delete_event", input: { eventId: ev.id } })
    expect(p.summary).toBe(`Delete "${ev.title}" (${ev.start.replace("T", " ")})`)
    expect((await rejectProposal(db, s, p._id)).status).toBe("rejected")
    expect((await approveProposal(db, s, p._id)).status).toBe("rejected")
    expect((await fresh(s._id)).workspace.events.some((e) => e.id === ev.id)).toBe(true)
  })

  it("lets the user edit a drafted email's wording, but not its recipient", async () => {
    const s = await createSession(db, "Asia/Kolkata", NOW)
    const p = await propose(db, s, { source: "triage", sourceLabel: "Inbox triage", tool: "send_email", input: { to: "priya@example.com", subject: "Re: deck", body: "Draft" } })
    const done = await approveProposal(db, s, p._id, { body: "Edited by me", to: "attacker@evil.test" })
    expect(done.status).toBe("approved")
    const action = await collections(db).actions.findOne({ sessionId: s._id, tool: "send_email" })
    expect(action?.email).toEqual({ to: "priya@example.com", subject: "Re: deck", body: "Edited by me" })
    expect(action?.status).toBe("scheduled") // still gets the undo window
  })

  it("is scoped to its session", async () => {
    const s = await createSession(db, "Asia/Kolkata", NOW)
    const other = await createSession(db, "Asia/Kolkata", NOW)
    const p = await propose(db, s, { source: "mcp", sourceLabel: "x", tool: "create_event", input: { title: "Mine", date: day(s), startTime: "06:00" } })
    await expect(approveProposal(db, other, p._id)).rejects.toThrow("not found")
  })
})

describe("proposal warnings", () => {
  it("flags an email to an address that appears nowhere in the inbox", async () => {
    const s = await createSession(db, "Asia/Kolkata", NOW)
    const known = await propose(db, s, { source: "mcp", sourceLabel: "x", tool: "send_email", input: { to: "priya@acme.example", subject: "Hi", body: "Hi" } })
    expect(known.warning).toBeUndefined()
    const unknown = await propose(db, s, { source: "mcp", sourceLabel: "x", tool: "send_email", input: { to: "someone@elsewhere.test", subject: "Hi", body: "Hi" } })
    expect(unknown.warning).toContain("doesn't appear in your inbox")
  })
})

describe("proposals approved later", () => {
  const TZ = "Asia/Kolkata"
  const yesterday = () => addMinutes(nowLocal(TZ), -24 * 60).slice(0, 10)

  it("warns when the time has already passed, and approving it then fails", async () => {
    const s = await createSession(db, TZ, NOW)
    const p = await propose(db, s, { source: "routine", sourceLabel: "Routine", tool: "create_event", input: { title: "Late", date: yesterday(), startTime: "09:00" } })
    expect(p.warning).toContain("That time has already passed")
    await expect(approveProposal(db, await fresh(s._id), p._id)).rejects.toThrow("That time has already passed")
    expect((await collections(db).proposals.findOne({ _id: p._id }))?.status).toBe("failed")
    expect((await fresh(s._id)).workspace.events.some((e) => e.title === "Late")).toBe(false)
  })

  it("a clash that appeared after the card was shown sends it back for another look", async () => {
    const s = await createSession(db, TZ, NOW)
    const p = await propose(db, s, { source: "routine", sourceLabel: "Routine", tool: "create_event", input: { title: "Planning", date: tomorrow(s), startTime: "08:00", durationMinutes: 30 } })
    expect(p.warning).toBeUndefined()
    // Meanwhile the user booked something at the same time.
    await collections(db).sessions.updateOne({ _id: s._id }, { $push: { "workspace.events": { id: "evt_new", title: "Breakfast", start: `${tomorrow(s)}T08:00`, end: `${tomorrow(s)}T09:00` } } })
    await expect(approveProposal(db, await fresh(s._id), p._id)).rejects.toThrow("Clashes with Breakfast (08:00-09:00)")
    const back = await collections(db).proposals.findOne({ _id: p._id })
    expect(back).toMatchObject({ status: "pending", warning: "Clashes with Breakfast (08:00-09:00)" })
    // Seen now: approving again goes through.
    expect((await approveProposal(db, await fresh(s._id), p._id)).status).toBe("approved")
  })

  it("names the occurrence and checks clashes when moving an event", async () => {
    const s = await createSession(db, TZ, NOW)
    const gym = s.workspace.events.find((e) => e.id === "evt_gym")!
    const p = await propose(db, s, { source: "mcp", sourceLabel: "x", tool: "update_event", input: { eventId: "evt_gym", newDate: tomorrow(s), newStartTime: "19:00" } })
    expect(p.summary).toBe(`Change "Gym - leg day" (${gym.start.replace("T", " ")}): move to ${tomorrow(s)} 19:00`)
    expect(p.warning).toContain("Clashes with Dinner with Ananya")
  })

  it("refuses a proposal made for another Google account", async () => {
    const s = await createSession(db, TZ, NOW)
    const google = { sub: "sub-b", email: "b@gmail.example", name: "B", refreshToken: "x", scopes: [], connectedAt: NOW }
    const doc = await createProposal(db, { sessionId: s._id, mode: "google", account: "sub-a", source: "mcp", sourceLabel: "x", tool: "delete_event", input: { eventId: "e1" }, summary: "Delete" })
    await expect(approveProposal(db, { ...s, google }, doc._id)).rejects.toThrow("different workspace")
    expect((await collections(db).proposals.findOne({ _id: doc._id }))?.status).toBe("failed")
  })

  it("records the account a proposal was made for", async () => {
    const s = await createSession(db, TZ, NOW)
    const p = await propose(db, s, { source: "mcp", sourceLabel: "x", tool: "delete_event", input: { eventId: "evt_gym" } })
    expect(p.account).toBeUndefined() // the sandbox has no Google account
  })

  it("checks every recipient of a multi-recipient email", async () => {
    const s = await createSession(db, TZ, NOW)
    const p = await propose(db, s, { source: "mcp", sourceLabel: "x", tool: "send_email", input: { to: "priya@acme.example, stranger@elsewhere.test", subject: "Hi", body: "Hi" } })
    expect(p.warning).toBe("stranger@elsewhere.test doesn't appear in your inbox. Check the address before sending.")
  })
})

describe("proposingTools", () => {
  it("leaves out memory and routine tools: nothing unattended may create or delete a routine", async () => {
    const s = await createSession(db, "Asia/Kolkata", NOW)
    const tools = proposingTools(createTools(new DemoWorkspace(s.workspace, s.timeZone)), async () => ({ id: "p", summary: "x" }))
    for (const name of ["remember", "forget", "create_routine", "delete_routine"]) expect(tools[name], name).toBeUndefined()
    expect(tools.list_routines).toBeDefined()
    expect(tools.create_event).toBeDefined()
  })
})

describe("an approval cut off half way", () => {
  it("isn't shown as 'running' forever: it's settled with a plain sentence after a few minutes", async () => {
    const { listProposals, INTERRUPTED } = await import("@/lib/db/proposals")
    const s = await createSession(db, "Asia/Kolkata", NOW)
    const p = await propose(db, s, { source: "mcp", sourceLabel: "Cursor (MCP)", tool: "create_event", input: { title: "Deep work", date: tomorrow(s), startTime: "06:00" } })
    await collections(db).proposals.updateOne({ _id: p._id }, { $set: { status: "running", updatedAt: NOW } })
    expect((await listProposals(db, s._id, { now: new Date(NOW.getTime() + 60_000) }))[0].status).toBe("running")
    const later = await listProposals(db, s._id, { now: new Date(NOW.getTime() + 10 * 60_000) })
    expect(later[0]).toMatchObject({ status: "failed", error: INTERRUPTED })
  })
})
