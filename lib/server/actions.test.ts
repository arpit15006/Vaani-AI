import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { recordAction, scheduleEmail } from "@/lib/db/actions"
import { createSession, saveWorkspace, touchSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { DemoWorkspace } from "@/lib/workspace/demo"
import { ActionError, cancelEmail, commitEmail, sendDueEmails, undoAction } from "./actions"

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

const fresh = async (id: string) => (await touchSession(db, id)) as SessionDoc

/** Performs a change on the sandbox the way a tool would, and logs it. */
async function act(session: SessionDoc, change: (ws: DemoWorkspace) => Promise<{ tool: "create_event" | "update_event" | "delete_event"; before?: never; after?: never } | Record<string, unknown>>) {
  const ws = new DemoWorkspace(session.workspace, session.timeZone)
  const log = (await change(ws)) as Parameters<typeof recordAction>[1]
  await saveWorkspace(db, session._id, ws.snapshot())
  return recordAction(db, { ...log, sessionId: session._id, mode: "demo" })
}

describe("undo", () => {
  it("reverses a create, exactly once", async () => {
    const s = await createSession(db, "UTC")
    const id = await act(s, async (ws) => ({ tool: "create_event", after: await ws.createEvent({ title: "Focus", start: "2026-10-01T10:00", end: "2026-10-01T11:00" }) }))
    expect((await fresh(s._id)).workspace.events.some((e) => e.title === "Focus")).toBe(true)

    const [a, b] = await Promise.all([undoAction(db, await fresh(s._id), id), undoAction(db, await fresh(s._id), id)])
    expect([a.status, b.status].sort()).toEqual(["undone", "undone"])
    expect((await fresh(s._id)).workspace.events.some((e) => e.title === "Focus")).toBe(false)
  })

  it("restores the old time after an update, and brings back a deleted event", async () => {
    const s = await createSession(db, "UTC")
    const gym = s.workspace.events.find((e) => e.id === "evt_gym")!
    const upd = await act(s, async (ws) => ({ tool: "update_event", before: gym, after: await ws.updateEvent("evt_gym", { start: gym.start.replace("07:00", "18:00"), end: gym.end.replace("08:00", "19:00") }) }))
    await undoAction(db, await fresh(s._id), upd)
    expect((await fresh(s._id)).workspace.events.find((e) => e.id === "evt_gym")?.start).toBe(gym.start)

    const del = await act(await fresh(s._id), async (ws) => ({ tool: "delete_event", before: await ws.deleteEvent("evt_gym") }))
    expect((await fresh(s._id)).workspace.events.some((e) => e.title === gym.title)).toBe(false)
    await undoAction(db, await fresh(s._id), del)
    expect((await fresh(s._id)).workspace.events.find((e) => e.title === gym.title)).toMatchObject({ start: gym.start, end: gym.end })
  })

  it("refuses to undo across workspaces or another session's action", async () => {
    const s = await createSession(db, "UTC")
    const id = await act(s, async (ws) => ({ tool: "create_event", after: await ws.createEvent({ title: "X", start: "2026-10-01T10:00", end: "2026-10-01T11:00" }) }))
    const other = await createSession(db, "UTC")
    await expect(undoAction(db, other, id)).rejects.toMatchObject({ status: 404 })
    await collections(db).actions.updateOne({ _id: id }, { $set: { mode: "google" } })
    await expect(undoAction(db, await fresh(s._id), id)).rejects.toBeInstanceOf(ActionError)
  })
})

describe("undo racing a turn", () => {
  it("a turn that finishes after an Undo doesn't bring the undone event back", async () => {
    const s = await createSession(db, "UTC")
    const version0 = s.workspaceVersion ?? 0
    // The turn creates an event and saves immediately (as the chat route does)...
    const ws = new DemoWorkspace(s.workspace, "UTC")
    const created = await ws.createEvent({ title: "Focus", start: "2026-10-01T10:00", end: "2026-10-01T11:00" })
    const v1 = await saveWorkspace(db, s._id, ws.snapshot(), new Date(), version0)
    expect(v1).toBe(version0 + 1)
    const id = await recordAction(db, { sessionId: s._id, mode: "demo", tool: "create_event", after: created })
    // ...the user clicks Undo while Vaani is still talking...
    await undoAction(db, await fresh(s._id), id)
    // ...then the turn ends and tries to save its (stale) snapshot.
    expect(await saveWorkspace(db, s._id, ws.snapshot(), new Date(), v1!)).toBeNull()
    expect((await fresh(s._id)).workspace.events.some((e) => e.title === "Focus")).toBe(false)
  })
})

describe("delayed send", () => {
  const email = { to: "rahul@mentors.example", subject: "Resume", body: "Here it is" }

  it("can be cancelled inside the window and is then never sent", async () => {
    const s = await createSession(db, "UTC")
    const { actionId } = await scheduleEmail(db, { sessionId: s._id, mode: "demo", email, delayMs: 30 })
    expect((await cancelEmail(db, s._id, actionId)).status).toBe("cancelled")
    await new Promise((r) => setTimeout(r, 60))
    expect(await sendDueEmails(db, s._id)).toBe(0)
    expect((await commitEmail(db, s._id, actionId)).status).toBe("cancelled")
    expect((await fresh(s._id)).workspace.sent).toHaveLength(0)
  })

  it("isn't sent early, then is sent exactly once even with racing commits", async () => {
    // Clock injected: the test doesn't depend on how fast the machine is.
    const s = await createSession(db, "UTC")
    const t0 = new Date()
    const { actionId } = await scheduleEmail(db, { sessionId: s._id, mode: "demo", email, delayMs: 10_000 }, t0)
    expect((await commitEmail(db, s._id, actionId, new Date(t0.getTime() + 9_000))).status).toBe("scheduled")
    const later = new Date(t0.getTime() + 11_000)
    const [a, b] = await Promise.all([commitEmail(db, s._id, actionId, later), commitEmail(db, s._id, actionId, later), sendDueEmails(db, s._id, later)])
    // Whichever worker wins, both clients get the final answer and it went out once.
    expect([a.status, b.status]).toEqual(["sent", "sent"])
    expect((await fresh(s._id)).workspace.sent.map((m) => m.subject)).toEqual(["Resume"])
    expect((await cancelEmail(db, s._id, actionId)).status).toBe("sent") // too late
  })

  it("survives a turn saving the sandbox after the email went out", async () => {
    const s = await createSession(db, "UTC")
    const { actionId } = await scheduleEmail(db, { sessionId: s._id, mode: "demo", email, delayMs: 0 })
    await commitEmail(db, s._id, actionId)
    await saveWorkspace(db, s._id, s.workspace) // stale snapshot with no sent mail
    expect((await fresh(s._id)).workspace.sent).toHaveLength(1)
  })
})
