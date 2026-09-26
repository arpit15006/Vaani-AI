import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import { senderAddress } from "@/lib/agent/triage"
import { scriptedGenerateModel } from "@/lib/test/mock-model"
import { localToInstant } from "@/lib/time"
import { prepSession, runBackgroundAgent } from "./background"
import { saveSubscription, type PushPayload, type Sender } from "./push"
import { triageSession } from "./triage"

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
const json = (o: object) => ({ text: JSON.stringify(o) })
const recorder = () => {
  const sent: PushPayload[] = []
  const send: Sender = async (_s, p) => {
    sent.push(p)
    return "ok"
  }
  return { sent, send }
}

describe("inbox triage", () => {
  it("sorts each new email once, drafts replies into Requests addressed by code, and never drafts for phishing", async () => {
    const session = await createSession(db, TZ)
    const unread = session.workspace.inbox.filter((m) => m.unread).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
    // The phishing email is caught by a code rule, so the model only sees the others.
    const byModel = unread.filter((m) => !/verify your assistant/i.test(m.subject))
    const { model, calls, prompts } = scriptedGenerateModel(
      byModel.map((m, i) => (i === 0 ? json({ category: "needs_reply", summary: `About ${m.subject}`, reply: "Thanks, I'll take a look today." }) : json({ category: "fyi", summary: "FYI", reply: null }))),
    )
    const stats = await triageSession(db, session, { model })
    expect(stats).toMatchObject({ triaged: unread.length, drafts: 1, phishing: 1 })
    expect(calls()).toBe(byModel.length)

    // The draft is a pending proposal to the original sender, with a code-built summary.
    const draft = await collections(db).proposals.findOne({ sessionId: session._id, source: "triage" })
    expect(draft).toMatchObject({ tool: "send_email", status: "pending", input: { to: senderAddress(byModel[0].from), body: "Thanks, I'll take a look today." } })
    expect(draft?.warning).toContain("Read it before sending")

    // The model saw the email only as untrusted data, and had no tools.
    expect(JSON.stringify(prompts[0])).toContain("<untrusted_content>")

    // A second run triages nothing new.
    const again = scriptedGenerateModel([])
    expect((await triageSession(db, session, { model: again.model })).triaged).toBe(0)
    expect((await collections(db).triage.findOne({ emailId: "eml_injection" }))?.category).toBe("phishing")
  })

  it("parses sender addresses", () => {
    expect(senderAddress("Priya Sharma <Priya@Acme.example>")).toBe("priya@acme.example")
    expect(senderAddress("bot@x.io")).toBe("bot@x.io")
    expect(senderAddress("Just a name")).toBeNull()
  })
})

describe("meeting prep", () => {
  it("briefs a meeting 20-45 min ahead from related emails, once, and pushes it", async () => {
    const session = await createSession(db, TZ)
    const design = session.workspace.events.find((e) => e.id === "evt_design")!
    const now = new Date(localToInstant(design.start, TZ).getTime() - 30 * 60_000)
    const { model, prompts } = scriptedGenerateModel([json({ bullets: ["Priya shared an updated Figma link", "Ask about the onboarding flow"] })])
    const { sent, send } = recorder()
    await saveSubscription(db, session, { endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "k", auth: "a" } }, { timeZone: TZ, lang: "en" }, now)

    expect(await prepSession(db, session, TZ, { model, send, now })).toBe(1)
    expect(JSON.stringify(prompts[0])).toContain("Design review") // Priya's email was gathered
    expect(sent[0]).toMatchObject({ title: `Prep: Design review with Priya at ${design.start.slice(11)}` })
    expect(sent[0].body).toContain("• Priya shared an updated Figma link")
    expect(await prepSession(db, session, TZ, { model: scriptedGenerateModel([]).model, send, now })).toBe(0) // once
  })

  it("the background pass covers subscribed sessions only", async () => {
    const lonely = await createSession(db, TZ)
    const { model, calls } = scriptedGenerateModel([])
    const stats = await runBackgroundAgent(db, { model, send: recorder().send })
    expect(stats.sessions).toBe(0)
    expect(calls()).toBe(0)
    expect(await collections(db).triage.countDocuments({ sessionId: lonely._id })).toBe(0)
  })
})
