import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import { scriptedGenerateModel } from "@/lib/test/mock-model"
import { askOnCall } from "./call-ask"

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

describe("talking back on the call", () => {
  it("drafts the change for approval and answers in a spoken sentence", async () => {
    const session = await createSession(db, TZ)
    const { model, prompts } = scriptedGenerateModel([
      { toolCalls: [{ name: "send_email", input: { to: "priya@acme.example", subject: "Re: Onboarding screens", body: "I'll send it by noon." } }] },
      { text: "**Done.** I've drafted a reply to Priya for your OK." },
    ])
    const out = await askOnCall(db, session, { text: "Reply to Priya that I'll send it by noon", timeZone: TZ, model })
    expect(out.reply).toBe("Done. I've drafted a reply to Priya for your OK.")
    expect(out.proposals).toHaveLength(1)
    expect(out.proposals[0]).toMatchObject({ source: "call", sourceLabel: "Morning call", tool: "send_email", status: "pending" })
    // Nothing was sent: it waits for approval.
    const after = await collections(db).sessions.findOne({ _id: session._id })
    expect(after?.workspace.sent.some((m) => m.body.includes("by noon"))).toBe(false)
    expect(JSON.stringify(prompts[0])).toContain("on the morning phone call")
  })

  it("refuses an empty request", async () => {
    const session = await createSession(db, TZ)
    await expect(askOnCall(db, session, { text: "   ", timeZone: TZ, model: scriptedGenerateModel([]).model })).rejects.toThrow("didn't catch")
  })
})
