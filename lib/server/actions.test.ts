import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { recordAction, scheduleEmail, TOO_LATE } from "@/lib/db/actions"
import { createSession, saveWorkspace, touchSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { DemoWorkspace } from "@/lib/workspace/demo"
import type { CalendarEvent } from "@/lib/workspace/types"
import { ActionError, cancelEmail, commitEmail, sendAllDueEmails, sendDueEmails, undoAction } from "./actions"

// A connected account's undo talks to a fake Google (see the "undo on a connected account" tests), never the real one.
vi.mock("@/lib/google/oauth", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/google/oauth")>()), googleAccessToken: async () => "token" }))
vi.mock("./calendar-cache", () => ({ calendarCache: () => ({ get: async () => null, set: async () => {}, invalidate: async () => {} }) }))
afterEach(() => {
  vi.unstubAllGlobals()
})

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

describe("undo of a meeting with invited guests", () => {
  it("in the sandbox, brings a deleted meeting back invited and with a Meet link", async () => {
    const s = await createSession(db, "UTC")
    const id = await act(s, async (ws) => {
      const made = await ws.createEvent({ title: "Sync", start: "2026-10-01T10:00", end: "2026-10-01T11:00", attendees: ["priya@acme.example"], meet: true, invite: true })
      return { tool: "delete_event", before: await ws.deleteEvent(made.id) }
    })
    await undoAction(db, await fresh(s._id), id)
    const back = (await fresh(s._id)).workspace.events.find((e) => e.title === "Sync")
    expect(back).toMatchObject({ attendees: ["priya@acme.example"], invited: true })
    expect(back?.joinUrl).toMatch(/^https:\/\/meet\.google\.com\//)
  })
})

describe("undo on a connected account", () => {
  const google = { sub: "sub-a", email: "arpit@gmail.example", name: "Arpit", refreshToken: "sealed", scopes: [], connectedAt: new Date() }
  const meeting = (invited: boolean) => ({
    id: "ev1",
    summary: "Sync",
    start: { dateTime: "2026-10-01T10:00:00Z" },
    end: { dateTime: "2026-10-01T11:00:00Z" },
    attendees: [{ email: "priya@acme.example" }],
    ...(invited && { extendedProperties: { private: { vaaniInvites: "sent" } } }),
  })

  /** A fake Google Calendar: records every request, answers with `event`. */
  function fakeGoogle(event: object) {
    const calls: { method: string; url: URL; body?: Record<string, unknown> }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init: RequestInit = {}) => {
        const method = init.method ?? "GET"
        calls.push({ method, url: new URL(String(input)), ...(init.body ? { body: JSON.parse(String(init.body)) } : {}) })
        if (method === "DELETE") return new Response(null, { status: 204 })
        return Response.json(method === "POST" ? { ...event, id: "ev2", ...(calls.at(-1)!.body!.conferenceData ? { hangoutLink: "https://meet.google.com/new-link-abc" } : {}) } : event)
      }),
    )
    return calls
  }

  async function connected(tool: "create_event" | "delete_event", event: CalendarEvent) {
    const s = await createSession(db, "UTC")
    await collections(db).sessions.updateOne({ _id: s._id }, { $set: { google } })
    const id = await recordAction(db, { sessionId: s._id, mode: "google", account: google.sub, tool, ...(tool === "create_event" ? { after: event } : { before: event }) })
    return { session: await fresh(s._id), id }
  }

  const event: CalendarEvent = { id: "ev1", title: "Sync", start: "2026-10-01T10:00", end: "2026-10-01T11:00", attendees: ["priya@acme.example"] }

  it("undoing a meeting Google invited guests to cancels it for them", async () => {
    const calls = fakeGoogle(meeting(true))
    const { session, id } = await connected("create_event", { ...event, invited: true })
    expect((await undoAction(db, session, id)).status).toBe("undone")
    const del = calls.find((c) => c.method === "DELETE")!
    expect(del.url.pathname).toMatch(/\/events\/ev1$/)
    expect(del.url.searchParams.get("sendUpdates")).toBe("all")
  })

  it("undoing one without invitations emails no one", async () => {
    const calls = fakeGoogle(meeting(false))
    const { session, id } = await connected("create_event", event)
    await undoAction(db, session, id)
    expect(calls.find((c) => c.method === "DELETE")!.url.searchParams.get("sendUpdates")).toBe("none")
  })

  it("bringing back a deleted invited meeting invites the guests again, with a new Meet link", async () => {
    const calls = fakeGoogle(meeting(true))
    const { session, id } = await connected("delete_event", { ...event, invited: true, joinUrl: "https://meet.google.com/old-link-xyz" })
    await undoAction(db, session, id)
    const post = calls.find((c) => c.method === "POST")!
    expect(post.url.searchParams.get("sendUpdates")).toBe("all")
    expect(post.url.searchParams.get("conferenceDataVersion")).toBe("1")
    expect(post.body).toMatchObject({ attendees: [{ email: "priya@acme.example" }], conferenceData: { createRequest: { conferenceSolutionKey: { type: "hangoutsMeet" } } } })
  })

  it("bringing back one that had no invitations stays quiet, as before", async () => {
    const calls = fakeGoogle(meeting(false))
    const { session, id } = await connected("delete_event", event)
    await undoAction(db, session, id)
    const post = calls.find((c) => c.method === "POST")!
    expect(post.url.searchParams.get("sendUpdates")).toBe("none")
    expect(post.body).not.toHaveProperty("conferenceData")
    expect(post.body).toMatchObject({ attendees: [{ email: "priya@acme.example" }] })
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

  it("an email about a meeting goes out with the meeting's invite, as it was when approved", async () => {
    const s = await createSession(db, "UTC")
    const meeting = s.workspace.events.find((e) => e.id === "evt_design")!
    const { actionId } = await scheduleEmail(db, { sessionId: s._id, mode: "demo", email: { to: "priya@acme.example", subject: "Agenda", body: "Hi", event: meeting }, delayMs: 0 })
    expect((await commitEmail(db, s._id, actionId)).status).toBe("sent")
    const [sent] = (await fresh(s._id)).workspace.sent
    expect(sent).not.toHaveProperty("event")
    expect(sent.invite?.ics).toContain("UID:evt_design@vaani")
    expect(sent.invite?.ics).toContain("SUMMARY:Design review with Priya")
  })
})

describe("scheduled email sweep", () => {
  const email = { to: "rahul@mentors.example", subject: "Resume", body: "Here it is" }

  it("sends due emails for every session from the cron, and drops ones more than 10 minutes late", async () => {
    const a = await createSession(db, "UTC")
    const b = await createSession(db, "UTC")
    const t0 = new Date()
    const due = await scheduleEmail(db, { sessionId: a._id, mode: "demo", email }, new Date(t0.getTime() - 60_000))
    const stale = await scheduleEmail(db, { sessionId: b._id, mode: "demo", email }, new Date(t0.getTime() - 30 * 60_000))
    const notYet = await scheduleEmail(db, { sessionId: b._id, mode: "demo", email, delayMs: 60_000 }, t0)

    expect(await sendAllDueEmails(db, { now: t0 })).toEqual({ sent: 1, expired: 1 })
    const status = async (id: string) => (await collections(db).actions.findOne({ _id: id }))?.status
    expect(await status(due.actionId)).toBe("sent")
    expect(await collections(db).actions.findOne({ _id: stale.actionId })).toMatchObject({ status: "failed", error: TOO_LATE })
    expect(await status(notYet.actionId)).toBe("scheduled")
    expect((await fresh(a._id)).workspace.sent).toHaveLength(1)
    expect((await fresh(b._id)).workspace.sent).toHaveLength(0)
  })

  it("the in-request path drops a long-overdue email too", async () => {
    const s = await createSession(db, "UTC")
    const t0 = new Date()
    const { actionId } = await scheduleEmail(db, { sessionId: s._id, mode: "demo", email }, new Date(t0.getTime() - 20 * 60_000))
    expect(await sendDueEmails(db, s._id, t0)).toBe(0)
    expect((await commitEmail(db, s._id, actionId, t0)).status).toBe("failed")
  })
})

describe("Google account switches", () => {
  const google = (sub: string) => ({ sub, email: `${sub}@gmail.example`, name: sub, refreshToken: "x", scopes: [], connectedAt: new Date() })

  it("won't send or undo in another Google account than the one it was made in", async () => {
    const s = await createSession(db, "UTC")
    await collections(db).sessions.updateOne({ _id: s._id }, { $set: { google: google("sub-b") } })
    const { actionId } = await scheduleEmail(db, { sessionId: s._id, mode: "google", account: "sub-a", email: { to: "x@y.example", subject: "s", body: "b" }, delayMs: 0 })
    expect(await sendDueEmails(db, s._id)).toBe(0)
    expect(await collections(db).actions.findOne({ _id: actionId })).toMatchObject({ status: "failed", error: "Workspace changed before sending" })

    const id = await recordAction(db, { sessionId: s._id, mode: "google", account: "sub-a", tool: "create_event", after: { id: "e1", title: "X", start: "2026-10-01T10:00", end: "2026-10-01T11:00" } })
    await expect(undoAction(db, { ...s, google: google("sub-b") }, id)).rejects.toMatchObject({ status: 409 })
  })
})

describe("an email cut off while sending", () => {
  const email = { to: "rahul@mentors.example", subject: "Resume", body: "Here it is" }

  it("is never left 'sending' forever: past a few minutes it's settled as unconfirmed, and the model is told so honestly", async () => {
    const s = await createSession(db, "UTC")
    const t0 = new Date()
    const { actionId } = await scheduleEmail(db, { sessionId: s._id, mode: "demo", email, delayMs: 0 }, t0)
    // A worker claimed it, then died before it could say how it went.
    await collections(db).actions.updateOne({ _id: actionId }, { $set: { status: "sending", updatedAt: t0 } })
    await sendAllDueEmails(db, { now: new Date(t0.getTime() + 60_000) })
    expect((await collections(db).actions.findOne({ _id: actionId }))?.status).toBe("sending") // still may be going
    await sendAllDueEmails(db, { now: new Date(t0.getTime() + 10 * 60_000) })
    const after = await collections(db).actions.findOne({ _id: actionId })
    expect(after?.status).toBe("failed")
    expect(after?.error).toMatch(/may not have gone out/)
    const { annotateReversals } = await import("./agent-context")
    const [m] = await annotateReversals(db, s._id, [{ id: "a", role: "assistant", parts: [{ type: "tool-send_email", toolCallId: "c", state: "output-available", input: email, output: { scheduled: { actionId } } }] } as never])
    expect(JSON.stringify(m)).toMatch(/may not have been sent/)
  })

  it("an email that went out is never marked failed because the bookkeeping after it failed", async () => {
    const s = await createSession(db, "UTC")
    const { actionId } = await scheduleEmail(db, { sessionId: s._id, mode: "demo", email, delayMs: 0 })
    const proto = Object.getPrototypeOf(collections(db).sessions) as { updateOne: (...a: unknown[]) => Promise<unknown> }
    const original = proto.updateOne
    let broke = false
    const spy = (await import("vitest")).vi.spyOn(proto, "updateOne").mockImplementation(function (this: { collectionName: string }, ...args: unknown[]) {
      // appendSentEmail: the sandbox's "sent" folder can't be written.
      if (!broke && this.collectionName === "sessions" && JSON.stringify(args[1]).includes("workspace.sent")) {
        broke = true
        return Promise.reject(new Error("connection reset"))
      }
      return original.apply(this, args)
    })
    await sendDueEmails(db, s._id)
    spy.mockRestore()
    expect((await collections(db).actions.findOne({ _id: actionId }))?.status).toBe("sent")
  })
})
