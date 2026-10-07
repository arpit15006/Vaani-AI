import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { selectToolsForText } from "@/lib/agent/router"
import { DemoWorkspace } from "@/lib/workspace/demo"
import { askedCheckin, keepCheckinAnswer } from "./checkins"
import { addNote, recall } from "./notes"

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
  me = await createSession(db, "Asia/Kolkata")
})
const day = (d: string) => new Date(`${d}T12:00:00+05:30`)

describe("what did we decide?", () => {
  it("finds the note by topic and person, newest first on a tie; nothing matching is nothing", async () => {
    await addNote(db, me, { about: "Design review with Priya", people: ["priya@acme.example"], text: "We'll launch on the 20th; Priya owns the onboarding copy.", source: "checkin" }, day("2026-09-28"))
    await addNote(db, me, { about: "Budget sync", people: ["Rahul"], text: "Marketing budget stays at 2 lakh.", source: "chat" }, day("2026-09-30"))
    await addNote(db, me, { about: "Launch prep", people: ["Neha"], text: "Launch checklist moved to Notion.", source: "chat" }, day("2026-10-01"))
    const found = await recall(db, me._id, "What did Priya and I decide about the launch?")
    expect(found[0]).toMatchObject({ day: "2026-09-28", about: "Design review with Priya", from: "your notes" })
    expect(found.map((f) => f.about)).toEqual(["Design review with Priya", "Launch prep"])
    expect(await recall(db, me._id, "what did we decide about the offsite?")).toEqual([])
  })

  it("what people said to Vaani in conversations counts too", async () => {
    await collections(db).outboundCalls.insertOne({ _id: "oc_000000000001", sessionId: me._id, status: "done", timeZone: "Asia/Kolkata", contact: { name: "Yagnik Shah", phone: "" }, message: "Arpit pushed the build.", outcome: { kind: "agreed", notes: "He'll test the build tonight; staging is down until 6." }, provider: "link", createdAt: day("2026-10-01") } as never)
    expect(await recall(db, me._id, "What did Yagnik say about staging?")).toEqual([{ day: "2026-10-01", about: "Arpit pushed the build.", with: ["Yagnik Shah"], what: "He'll test the build tonight; staging is down until 6.", from: "a conversation" }])
  })

  it("a check-in answer is kept on that meeting, with who was there; once", async () => {
    const ws = new DemoWorkspace(me.workspace, "Asia/Kolkata")
    await keepCheckinAnswer(db, me, ws, "evt_design", "Went well. We'll ship on Friday.")
    await keepCheckinAnswer(db, me, ws, "evt_design", "Went well. We'll ship on Friday.")
    await keepCheckinAnswer(db, me, ws, "evt_gone", "Whatever")
    const notes = await collections(db).notes.find({}).toArray()
    expect(notes.map((n) => [n.about, n.people, n.source])).toEqual([["Design review with Priya", ["priya@acme.example", "Priya"], "checkin"]])
  })

  it("the iPhone's question is read back: which meeting, who", () => {
    expect(askedCheckin("How did Design review with Priya go? You met priya@acme.example, Priya. Any follow-ups? Tell me and I'll set them up for your OK.")).toEqual({ about: "Design review with Priya", people: ["priya@acme.example", "Priya"] })
    expect(askedCheckin("How did Standup go? Any follow-ups?")).toEqual({ about: "Standup", people: [] })
    expect(askedCheckin("What's next?")).toBeNull()
  })

  it("is routed", () => {
    for (const text of ["What did Priya and I decide about the launch?", "Note that we're launching on the 20th", "What did Rahul say last time?"]) expect(selectToolsForText(text, ["list_events", "recall_decisions", "note_decision"]), text).toContain("recall_decisions")
  })
})
