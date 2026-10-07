import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { partsOf } from "@/lib/agent/meeting-notes"
import { scriptedGenerateModel } from "@/lib/test/mock-model"
import { recall } from "./notes"
import { addPiece, finishRecording, startRecording } from "./recordings"

vi.mock("./push", async (importOriginal) => ({ ...(await importOriginal<typeof import("./push")>()), pushConfigured: () => false }))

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
let me: SessionDoc
beforeEach(async () => {
  db = client.db(`t_${crypto.randomUUID().slice(0, 8)}`)
  await ensureIndexes(db)
  me = await createSession(db, "Asia/Kolkata", new Date("2026-10-01T10:00:00+05:30"))
})
const audio = new Uint8Array(5000)
const said = (text: string) => async () => text
const NOTES = { summary: "The team agreed the launch plan.", decisions: ["Launch on the 20th"], actions: [{ who: "me", person: null, what: "Send the revised deck", when: "Friday" }, { who: "them", person: "Priya", what: "Share the onboarding copy", when: "tomorrow" }] }
const now = new Date("2026-10-01T11:00:00+05:30")

describe("recording a meeting", () => {
  it("pieces are transcribed in order, a piece sent twice is kept once, and nothing is added after it ends", async () => {
    const r = await startRecording(db, me, "Launch sync", now)
    await addPiece(db, me, r._id, { n: 1, audio, filename: "p.m4a", type: "audio/mp4" }, said("second part"))
    await addPiece(db, me, r._id, { n: 0, audio, filename: "p.m4a", type: "audio/mp4" }, said("first part"))
    await addPiece(db, me, r._id, { n: 0, audio, filename: "p.m4a", type: "audio/mp4" }, said("again"))
    const doc = (await collections(db).recordings.findOne({ _id: r._id }))!
    expect(doc.pieces.sort((a, b) => a.n - b.n).map((p) => p.text)).toEqual(["first part", "second part"])
    await expect(addPiece(db, { ...me, _id: "someone-else" } as SessionDoc, r._id, { n: 2, audio, filename: "p.m4a", type: "audio/mp4" }, said("x"))).rejects.toThrow(/No such recording/)
    await expect(addPiece(db, me, r._id, { n: 99, audio, filename: "p.m4a", type: "audio/mp4" }, said("x"))).rejects.toThrow(/90 minutes/)
  })

  it("the notes: a summary and decisions kept for 'what did we decide?', action items as promises with days", async () => {
    const r = await startRecording(db, me, "Launch sync", now)
    await addPiece(db, me, r._id, { n: 0, audio, filename: "p.m4a", type: "audio/mp4" }, said("We discussed the launch. We will launch on the 20th. I'll send the revised deck by Friday. Priya will share the onboarding copy tomorrow."))
    const { model, calls } = scriptedGenerateModel([{ text: JSON.stringify(NOTES) }])
    const done = await finishRecording(db, me, r._id, { model, now })
    expect(calls()).toBe(1)
    expect(done).toMatchObject({ status: "done", summary: "The team agreed the launch plan.", decisions: ["Launch on the 20th"] })
    const promises = await collections(db).promises.find({ sessionId: me._id }).sort({ who: 1 }).toArray()
    expect(promises.map((p) => [p.who, p.what, p.due])).toEqual([
      ["me", "Send the revised deck", "2026-10-02"],
      ["them", "Share the onboarding copy", "2026-10-02"],
    ])
    expect((await recall(db, me._id, "what did we decide about the launch?"))[0]).toMatchObject({ about: "Launch sync", from: "your notes" })
    // Finished twice: once.
    expect((await finishRecording(db, me, r._id, { model, now })).status).toBe("done")
    expect(calls()).toBe(1)
  })

  it("a long meeting is condensed part by part first; too little said makes no notes", async () => {
    const long = Array.from({ length: 500 }, (_, i) => `Point number ${i} was discussed at length today.`).join(" ")
    expect(partsOf(long).length).toBeGreaterThan(1)
    const r = await startRecording(db, me, "Long one", now)
    await addPiece(db, me, r._id, { n: 0, audio, filename: "p.m4a", type: "audio/mp4" }, said(long))
    const parts = partsOf(long).length
    const { model, calls } = scriptedGenerateModel([...Array.from({ length: parts }, () => ({ text: "- a point" })), { text: JSON.stringify({ ...NOTES, actions: [] }) }])
    expect((await finishRecording(db, me, r._id, { model, now })).status).toBe("done")
    expect(calls()).toBe(parts + 1)
    const short = await startRecording(db, me, "Quiet", now)
    await addPiece(db, me, short._id, { n: 0, audio, filename: "p.m4a", type: "audio/mp4" }, said("Hello there."))
    expect(await finishRecording(db, me, short._id, { model: scriptedGenerateModel([]).model, now })).toMatchObject({ status: "failed", error: "Not enough was said to make notes." })
  })
})
