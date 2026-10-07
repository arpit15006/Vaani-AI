import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import { senderAddress } from "@/lib/agent/triage"
import { prepPeople } from "@/lib/agent/prep"
import { MockLanguageModelV4 } from "ai/test"
import { scriptedGenerateModel } from "@/lib/test/mock-model"
import { localToInstant } from "@/lib/time"
import { prepSession, runBackgroundAgent } from "./background"
import { saveSubscription, type PushPayload, type Sender } from "./push"
import { MAX_TRIAGE_FAILURES, triageSession } from "./triage"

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
    // All of them in one model call, each numbered by code.
    const { model, calls, prompts } = scriptedGenerateModel([
      json({ results: byModel.map((m, i) => (i === 0 ? { n: 1, category: "needs_reply", summary: `About ${m.subject}`, reply: "Thanks, I'll take a look today." } : { n: i + 1, category: "fyi", summary: "FYI", reply: null })) }),
    ])
    const stats = await triageSession(db, session, { model })
    expect(stats).toMatchObject({ triaged: unread.length, drafts: 1, phishing: 1 })
    expect(calls()).toBe(1)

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

  it("an answer for the batch that doesn't add up falls back to one call per email", async () => {
    const session = await createSession(db, TZ)
    const unread = session.workspace.inbox.filter((m) => m.unread && !/verify your assistant/i.test(m.subject))
    const { model, calls } = scriptedGenerateModel([
      // One email left out, and one that was never given.
      json({ results: [{ n: 1, category: "fyi", summary: "FYI", reply: null }, { n: 9, category: "urgent", summary: "?", reply: null }] }),
      ...unread.map(() => json({ category: "fyi", summary: "FYI", reply: null })),
    ])
    const stats = await triageSession(db, session, { model })
    expect(stats).toMatchObject({ triaged: unread.length + 1, failed: 0 })
    expect(calls()).toBe(1 + unread.length)
  })

  it("stops starting new emails once its deadline passes, and leaves them for the next run", async () => {
    const session = await createSession(db, TZ)
    const { model, calls } = scriptedGenerateModel([])
    const stats = await triageSession(db, session, { model, deadline: Date.now() - 1 })
    expect(stats.triaged).toBe(0)
    expect(stats.skipped).toBeGreaterThan(0)
    expect(calls()).toBe(0)
    // Nothing was claimed, so the next run sorts them.
    expect(await collections(db).triage.countDocuments({ sessionId: session._id })).toBe(0)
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

  it("switched off (Meeting prep) or in quiet hours: briefed, not pushed", async () => {
    const session = await createSession(db, TZ)
    const design = session.workspace.events.find((e) => e.id === "evt_design")!
    const now = new Date(localToInstant(design.start, TZ).getTime() - 30 * 60_000)
    const { sent, send } = recorder()
    await saveSubscription(db, session, { endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "k", auth: "a" } }, { timeZone: TZ, lang: "en" }, now)
    const off = { ...session, notify: { off: ["prep" as const] } }
    expect(await prepSession(db, off, TZ, { model: scriptedGenerateModel([json({ bullets: ["x"] })]).model, send, now })).toBe(1)
    expect(sent).toEqual([])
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

/** A generateText model that fails on emails matching `poison` and files everything else as fyi. */
function flakyModel(poison: RegExp) {
  let calls = 0
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      calls++
      if (poison.test(JSON.stringify(options.prompt))) throw new Error("model choked on this email")
      return {
        content: [{ type: "text" as const, text: JSON.stringify({ category: "fyi", summary: "FYI", reply: null }) }],
        finishReason: { unified: "stop" as const, raw: undefined },
        usage: { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } },
        warnings: [],
      }
    },
  })
  return { model, calls: () => calls }
}

describe("inbox triage failures", () => {
  it("one email that keeps failing doesn't block the rest, and is filed as fyi after a few tries", async () => {
    const session = await createSession(db, TZ)
    const { model } = flakyModel(/Resume feedback/)
    const first = await triageSession(db, session, { model })
    expect(first).toMatchObject({ failed: 1, phishing: 1 })
    expect(await collections(db).triage.findOne({ emailId: "eml_priya" })).toMatchObject({ category: "fyi", by: "model" })
    expect(await collections(db).triage.findOne({ emailId: "eml_rahul" })).toMatchObject({ failures: 1, retry: true })

    for (let i = 1; i < MAX_TRIAGE_FAILURES; i++) await triageSession(db, session, { model })
    expect(await collections(db).triage.findOne({ emailId: "eml_rahul" })).toMatchObject({ failures: MAX_TRIAGE_FAILURES, category: "fyi", by: "code" })
    const after = flakyModel(/Resume feedback/)
    expect((await triageSession(db, session, { model: after.model })).triaged).toBe(0)
    expect(after.calls()).toBe(0) // given up on: not retried again
  })

  it("never drafts a reply to a no-reply sender", async () => {
    const session = await createSession(db, TZ)
    const bot = { id: "eml_bot", from: "GitHub <noreply@github.com>", to: "aarav@vaani.example", subject: "Please review", body: "A review was requested.", receivedAt: session.workspace.inbox[0].receivedAt, unread: true }
    await collections(db).sessions.updateOne({ _id: session._id }, { $set: { "workspace.inbox": [bot] } })
    const { model } = scriptedGenerateModel([json({ category: "needs_reply", summary: "Review requested", reply: "Sure, on it." })])
    const stats = await triageSession(db, (await collections(db).sessions.findOne({ _id: session._id }))!, { model })
    expect(stats).toMatchObject({ triaged: 1, drafts: 0 })
    expect(await collections(db).proposals.countDocuments({ sessionId: session._id })).toBe(0)
  })
})

describe("meeting prep targets", () => {
  it("leaves out the user's own address and finds nobody in a solo block", () => {
    const event = { id: "e", title: "Sync with Priya", start: "2026-09-27T10:00", end: "2026-09-27T10:30", attendees: ["Aarav@vaani.example", "priya@acme.example"] }
    expect(prepPeople(event, "aarav@vaani.example")).toEqual(["priya@acme.example", "Priya"])
    expect(prepPeople({ ...event, title: "Focus time", attendees: ["aarav@vaani.example"] }, "aarav@vaani.example")).toEqual([])
  })

  it("doesn't prep (or push) a solo event", async () => {
    const session = await createSession(db, TZ)
    const gym = session.workspace.events.find((e) => e.id === "evt_gym")!
    const now = new Date(localToInstant(gym.start, TZ).getTime() - 30 * 60_000)
    const { model, calls } = scriptedGenerateModel([])
    const { sent, send } = recorder()
    expect(await prepSession(db, session, TZ, { model, send, now })).toBe(0)
    expect(calls()).toBe(0)
    expect(sent).toHaveLength(0)
  })

  it("still preps meetings when the inbox can't be read", async () => {
    const session = await createSession(db, TZ)
    const design = session.workspace.events.find((e) => e.id === "evt_design")!
    const now = new Date(localToInstant(design.start, TZ).getTime() - 30 * 60_000)
    await saveSubscription(db, session, { endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "k", auth: "a" } }, { timeZone: TZ, lang: "en" }, now)
    // A broken inbox makes triage throw for the whole session.
    await collections(db).sessions.updateOne({ _id: session._id }, { $set: { "workspace.inbox": null as never } })
    const { sent, send } = recorder()
    const stats = await runBackgroundAgent(db, { model: scriptedGenerateModel([]).model, send, now })
    expect(stats).toMatchObject({ sessions: 1, errors: 1, briefs: 1 })
    expect(sent.some((p) => p.title.startsWith("Prep: Design review"))).toBe(true)
  })
})
