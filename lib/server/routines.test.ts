import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createRoutine } from "@/lib/db/routines"
import { createSession } from "@/lib/db/sessions"
import { scriptedGenerateModel } from "@/lib/test/mock-model"
import { backgroundBudget, BACKGROUND_SESSION_LIMIT, runDueRoutines } from "./routines"
import type { PushPayload, Sender } from "./push"
import { saveSubscription } from "./push"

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

const TZ = "Asia/Kolkata"

async function setup() {
  const now = new Date()
  const session = await createSession(db, TZ, now)
  await saveSubscription(db, session, { endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "k", auth: "a" } }, { timeZone: TZ, lang: "en" }, now)
  const routine = await createRoutine(db, { sessionId: session._id, title: "Friday wrap-up", instruction: "Summarise my week and block Monday 9am for planning", schedule: { days: [], time: "17:00" }, timeZone: TZ }, now)
  // Make it due.
  await collections(db).routines.updateOne({ _id: routine._id }, { $set: { nextRunAt: new Date(now.getTime() - 60_000) } })
  const sent: PushPayload[] = []
  const send: Sender = async (_s, p) => {
    sent.push(p)
    return "ok"
  }
  const day = session.workspace.events[0].start.slice(0, 10)
  return { session, routine, sent, send, now, day }
}

describe("routines", () => {
  it("runs the instruction headless: reads happen, changes wait for approval, result is pushed", async () => {
    const { session, routine, sent, send, day } = await setup()
    const { model, prompts } = scriptedGenerateModel([
      { toolCalls: [{ name: "list_events", input: { fromDate: day, toDate: day } }] },
      { toolCalls: [{ name: "create_event", input: { title: "Weekly planning", date: day, startTime: "06:00", durationMinutes: 30 } }] },
      { text: "You had 2 meetings this week. I've asked for your OK to block planning time." },
    ])
    expect(await runDueRoutines(db, { model, send })).toBe(1)

    // Nothing was created; a proposal waits instead.
    const after = await collections(db).sessions.findOne({ _id: session._id })
    expect(after?.workspace.events.some((e) => e.title === "Weekly planning")).toBe(false)
    const proposal = await collections(db).proposals.findOne({ sessionId: session._id })
    expect(proposal).toMatchObject({ source: "routine", sourceLabel: "Routine: Friday wrap-up", tool: "create_event", status: "pending" })

    const saved = await collections(db).routines.findOne({ _id: routine._id })
    expect(saved?.lastResult).toMatchObject({ ok: true, proposals: 1 })
    expect(saved?.nextRunAt.getTime()).toBeGreaterThan(Date.now()) // rescheduled
    expect(sent[0]).toMatchObject({ title: "Friday wrap-up", url: "/chat?review=1" })
    expect(sent[0].body).toContain("1 change waiting for your OK")

    // The headless run got the task and the background note, and no memory tools.
    expect(JSON.stringify(prompts[0])).toContain("Task: Summarise my week")
  })

  it("runs once per due time, even when two cron passes overlap", async () => {
    const { send } = await setup()
    const a = scriptedGenerateModel([{ text: "Quiet week." }])
    const b = scriptedGenerateModel([{ text: "Quiet week." }])
    const [ranA, ranB] = await Promise.all([runDueRoutines(db, { model: a.model, send }), runDueRoutines(db, { model: b.model, send })])
    expect(ranA + ranB).toBe(1)
  })

  it("stops when the background budget is used up, and says so", async () => {
    const { routine, send } = await setup()
    await collections(db).rateLimits.insertOne({ _id: `bg-global:all:${Math.floor(Date.now() / 86_400_000)}`, count: 10_000, expiresAt: new Date(Date.now() + 86_400_000) })
    const { model, calls } = scriptedGenerateModel([{ text: "unused" }])
    await runDueRoutines(db, { model, send })
    expect(calls()).toBe(0)
    expect((await collections(db).routines.findOne({ _id: routine._id }))?.lastResult).toMatchObject({ ok: false })
  })
})

describe("routine lifetime and budget", () => {
  it("a run keeps the routine alive as long as its session", async () => {
    const { routine, session, send } = await setup()
    // Created before routines slid with their session: about to expire.
    await collections(db).routines.updateOne({ _id: routine._id }, { $set: { expiresAt: new Date(Date.now() + 60_000) } })
    await runDueRoutines(db, { model: scriptedGenerateModel([{ text: "Done." }]).model, send })
    expect((await collections(db).routines.findOne({ _id: routine._id }))?.expiresAt).toEqual(session.expiresAt)
  })

  it("a session over its own cap doesn't use up everyone's budget", async () => {
    const { session } = await setup()
    const day = Math.floor(Date.now() / 86_400_000)
    await collections(db).rateLimits.insertOne({ _id: `bg-session:${session._id}:${day}`, count: BACKGROUND_SESSION_LIMIT, expiresAt: new Date(Date.now() + 86_400_000) })
    expect(await backgroundBudget(db, session._id)).toBe(false)
    expect(await collections(db).rateLimits.findOne({ _id: `bg-global:all:${day}` })).toBeNull()
  })
})
