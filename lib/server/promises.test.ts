// Promises: noted from chat, conversations and emails; the user reminded on the day; someone else's,
// late, gets a nudge waiting for the user's OK; the morning call says what's due.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { scriptedGenerateModel } from "@/lib/test/mock-model"
import { buildCallFacts } from "@/lib/calls/facts"
import { checkScript, templateScript } from "@/lib/calls/script"
import { agentContext } from "./agent-context"
import { addPromise, listPromises, promisesForCall, runPromises, scanBills, setPromise } from "./promises"
import type { Workspace } from "@/lib/workspace/types"
import { triageSession } from "./triage"
import type { DemoWorkspace } from "@/lib/workspace/demo"
import type { Email } from "@/lib/workspace/types"
import type { Conversation } from "@/lib/voice/eleven-agents"
import { finishCall, startCall, type CallInput } from "./outbound"
import { approveProposal } from "./proposals"
import { buildWorkspace } from "./workspace"

// The user's Gmail is the demo sandbox; sent mail is kept, and emails "from" someone can be planted.
const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; body: string }[], inbox: [] as { from: string; subject: string; at: Date }[], queries: [] as string[] }))
vi.mock("./workspace", async () => {
  const { DemoWorkspace } = await import("@/lib/workspace/demo")
  return {
    buildWorkspace: (session: SessionDoc, tz?: string) => {
      const ws = new DemoWorkspace(session.workspace, tz ?? session.timeZone)
      ws.sendEmail = async (m) => {
        mail.sent.push(m)
        return { id: `m${mail.sent.length}`, ...m, sentAt: "2026-10-01T10:00" }
      }
      const list = ws.listEmails.bind(ws)
      // Gmail's "from:x after:<seconds>" search, over the planted mail.
      ws.listEmails = async (opts) => {
        const m = /^from:(\S+) after:(\d+)$/.exec(opts.query ?? "")
        if (!m) return list(opts)
        mail.queries.push(opts.query!)
        return mail.inbox
          .filter((e) => e.from === m[1] && e.at.getTime() / 1000 > Number(m[2]))
          .slice(0, opts.limit)
          .map((e, i) => ({ id: `in${i}`, from: e.from, to: "arpit@example.com", subject: e.subject, body: "", receivedAt: "2026-10-02T09:00", unread: true }) as Email)
      }
      return ws
    },
  }
})
const provider = vi.hoisted(() => ({ getConversation: vi.fn<(id: string) => Promise<Conversation>>() }))
vi.mock("@/lib/voice/eleven-agents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/voice/eleven-agents")>()),
  getConversation: provider.getConversation,
}))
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
  process.env.ELEVENLABS_API_KEY = "test-key"
  process.env.VOICE_TOOL_SECRET = "tool-secret-0123456789abcdefghijklmnop"
}, 120_000)
afterAll(async () => {
  await client?.close()
  await server?.stop()
}, 60_000)

const TZ = "Asia/Kolkata"
const ist = (hhmm: string, date = "2026-10-01") => new Date(`${date}T${hhmm}:00+05:30`)
const clock = (hhmm: string, date?: string) => {
  const d = ist(hhmm, date)
  vi.setSystemTime(d)
  return d
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true })
  clock("10:00")
  db = client.db(`t_${crypto.randomUUID().slice(0, 8)}`)
  await ensureIndexes(db)
  await collections(db).voiceSetup.insertOne({ _id: "eleven", agentId: "agent_1", toolIds: {}, secretIds: {}, baseUrl: "https://v.example", version: 1, updatedAt: new Date() })
  const { forgetSetupCache } = await import("./outbound")
  forgetSetupCache()
  delete process.env.VOICE_LINE
  provider.getConversation.mockReset()
  mail.sent.splice(0)
  mail.inbox.splice(0)
  mail.queries.splice(0)
  pushes.sent.splice(0)
})
afterEach(() => {
  vi.useRealTimers()
})

async function owner(): Promise<SessionDoc> {
  const s = await createSession(db, TZ, ist("09:00"))
  const google = { sub: "sub1", email: "arpit@example.com", name: "Arpit Patel", refreshToken: "r", scopes: [], connectedAt: ist("09:00") }
  await collections(db).sessions.updateOne({ _id: s._id }, { $set: { google } })
  return { ...s, google } as unknown as SessionDoc
}
const wsOf = async (s: SessionDoc) => buildWorkspace((await collections(db).sessions.findOne({ _id: s._id }))!, TZ) as DemoWorkspace

const YAGNIK = { name: "Yagnik Shah", email: "yagnik@example.com", phone: "+919812345678" }
const callOf = async (id: string) => (await collections(db).outboundCalls.findOne({ _id: id }))!
const talked = (id: string, over: Partial<Conversation> = {}): Conversation => ({
  conversation_id: id,
  status: "done",
  transcript: [
    { role: "agent", message: "Hi Yagnik, this is Vaani, Arpit's assistant.", time_in_call_secs: 0 },
    { role: "user", message: "Hi, sure, I'll test it.", time_in_call_secs: 4 },
  ],
  metadata: { call_duration_secs: 40 },
  ...over,
})
const analysis = (outcome: string, notes = "") => ({ transcript_summary: "They talked.", data_collection_results: { outcome: { value: outcome }, ...(notes && { notes: { value: notes } }) } })
/** The conversation took place, and is settled as the provider reports it. */
async function talk(id: string, outcome: string, notes = "", at = ist("10:30")) {
  const conv = { ...talked(`conv_${id.slice(3)}abc`), analysis: analysis(outcome, notes) } as Conversation
  await collections(db).outboundCalls.updateOne({ _id: id }, { $set: { conversationId: conv.conversation_id, "talk.openedAt": at } })
  await finishCall(db, await callOf(id), conv, at)
}


const mine = async (s: SessionDoc) => listPromises(db, s._id, { includeDone: true })

describe("noting promises", () => {
  it("from chat: the person's address is found when one person fits; said twice, noted once (a day said later is kept)", async () => {
    const me = await owner()
    const ctx = agentContext(db, me, TZ)
    await ctx.deps.promises!.add({ who: "them", person: "Priya", what: "Share the onboarding designs" })
    await ctx.deps.promises!.add({ who: "them", person: "Priya", what: "share the onboarding designs", due: "2026-10-02" })
    const [p] = await mine(me)
    expect(p).toMatchObject({ who: "them", what: "Share the onboarding designs", due: "2026-10-02", person: { name: "Priya Sharma", email: "priya@acme.example" }, source: "chat" })
    expect(await mine(me)).toHaveLength(1)
    expect((await ctx.deps.promises!.list()).map((x) => x.line)).toEqual(["Priya: Share the onboarding designs, due tomorrow"])
  })

  it("from a conversation: what they said they'd do, dated from that day", async () => {
    const me = await owner()
    const c = await startCall(db, me, { ...YAGNIK, channels: ["email"], purpose: "message", message: "Arpit pushed the build." } as CallInput, { workspace: await wsOf(me), timeZone: TZ, now: ist("10:00") })
    await talk(c._id, "agreed", "He'll test it tonight and send the report by Friday.")
    expect(await mine(me)).toEqual([expect.objectContaining({ who: "them", what: "He'll test it tonight and send the report by Friday", due: "2026-10-01", person: { name: "Yagnik Shah", email: YAGNIK.email, phone: YAGNIK.phone }, source: "conversation", sourceRef: c._id })])
  })

  it("not from a conversation where nothing was promised", async () => {
    const me = await owner()
    const c = await startCall(db, me, { ...YAGNIK, channels: ["email"], purpose: "message", message: "Arpit pushed the build." } as CallInput, { workspace: await wsOf(me), timeZone: TZ, now: ist("10:00") })
    await talk(c._id, "declined", "He can't test it this week.")
    expect(await mine(me)).toEqual([])
  })

  it("from an email triage reads, never from a newsletter", async () => {
    const me = await owner()
    const unread = me.workspace.inbox.filter((m) => m.unread).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)).filter((m) => !/verify your assistant/i.test(m.subject))
    const { model } = scriptedGenerateModel([
      { text: JSON.stringify({ results: unread.map((m, i) => ({ n: i + 1, category: i === 1 ? "newsletter" : "fyi", summary: "x", reply: null, promise: { who: i === 0 ? "me" : "them", what: i === 0 ? "Review the onboarding screens" : "Read our newsletter", when: "tomorrow" } })) }) },
    ])
    await triageSession(db, me, { model, now: ist("10:00") })
    const got = await mine(me)
    expect(got).toHaveLength(1)
    expect(got[0]).toMatchObject({ who: "me", what: "Review the onboarding screens", source: "email", sourceRef: unread[0].id })
    expect(got[0].due).toBe(new Date(Date.parse(`${unread[0].receivedAt.slice(0, 10)}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10))
  })
})

describe("on the day", () => {
  it("the user's own: told once that day, once more if it slips; never at night", async () => {
    const me = await owner()
    await addPromise(db, me, { who: "me", what: "Send Rahul the deck", due: "2026-10-01", person: { name: "Rahul Verma" }, source: "chat" }, ist("09:00"))
    expect(await runPromises(db, { now: ist("06:30") })).toEqual({ reminded: 0, nudges: 0 })
    expect(await runPromises(db, { now: ist("09:00") })).toEqual({ reminded: 1, nudges: 0 })
    expect(await runPromises(db, { now: ist("12:00") })).toEqual({ reminded: 0, nudges: 0 })
    expect(pushes.sent.map((p) => `${p.title}: ${p.body}`)).toEqual(["Due today: Send Rahul the deck (for Rahul), due today"])
    await runPromises(db, { now: ist("09:00", "2026-10-02") })
    expect(pushes.sent.at(-1)).toMatchObject({ title: "You said you'd do this", body: "Send Rahul the deck (for Rahul), was due yesterday" })
  })

  it("someone else's, late: one nudge waits for the user's OK, and approving it reaches them", async () => {
    const me = await owner()
    await addPromise(db, me, { who: "them", what: "Send the test report", due: "2026-10-01", person: { name: "Yagnik Shah", email: YAGNIK.email }, source: "conversation" }, ist("09:00"))
    expect(await runPromises(db, { now: ist("15:00") })).toEqual({ reminded: 0, nudges: 0 })
    expect(await runPromises(db, { now: ist("10:00", "2026-10-02") })).toEqual({ reminded: 0, nudges: 1 })
    expect(await runPromises(db, { now: ist("11:00", "2026-10-02") })).toEqual({ reminded: 0, nudges: 0 })
    const nudge = (await collections(db).proposals.findOne({ source: "promise" }))!
    expect(nudge).toMatchObject({ tool: "call_contact", sourceLabel: "Yagnik's promise", input: { name: "Yagnik Shah", email: YAGNIK.email, purpose: "ask", message: "Arpit asked me to check on something you said you'd do: Send the test report. It was due yesterday. How's it going?" } })
    expect(pushes.sent).toEqual([expect.objectContaining({ title: "Yagnik's promise is overdue", body: "Send the test report, was due yesterday. A nudge is ready for your OK." })])
    clock("10:05", "2026-10-02")
    expect((await approveProposal(db, me, nudge._id, undefined, ist("10:05", "2026-10-02"))).status).toBe("approved")
    expect(mail.sent.at(-1)!.to).toBe(YAGNIK.email)
  })

  it("someone late with no way to reach them, or a promise done: told, or left alone", async () => {
    const me = await owner()
    await addPromise(db, me, { who: "them", what: "Return the book", due: "2026-09-29", person: { name: "Kabir" }, source: "chat" }, ist("09:00"))
    const done = await addPromise(db, me, { who: "them", what: "Share the notes", due: "2026-09-29", person: { name: "Yagnik Shah", email: YAGNIK.email }, source: "chat" }, ist("09:00"))
    await setPromise(db, me._id, done._id, "done")
    expect(await runPromises(db, { now: ist("10:00") })).toEqual({ reminded: 0, nudges: 0 })
    expect(pushes.sent.map((p) => p.title)).toEqual(["Kabir's promise is overdue"])
    expect(await collections(db).proposals.countDocuments()).toBe(0)
  })

  it("on the morning call: what's due and late, said first-name first, and the script checks out", async () => {
    const me = await owner()
    await addPromise(db, me, { who: "me", what: "Send Rahul the deck", due: "2026-10-02", person: { name: "Rahul Verma" }, source: "chat" }, ist("09:00"))
    await addPromise(db, me, { who: "them", what: "Send the test report", due: "2026-10-01", person: { name: "Yagnik Shah" }, source: "chat" }, ist("09:00"))
    await addPromise(db, me, { who: "them", what: "Plan the offsite", due: "2026-10-09", source: "chat" }, ist("09:00"))
    const promises = await promisesForCall(db, me._id, "2026-10-02")
    expect(promises).toEqual([
      { who: "them", line: "Yagnik: Send the test report, was due yesterday" },
      { who: "me", line: "You: Send Rahul the deck (for Rahul), due today" },
    ])
    const facts = buildCallFacts({ ownerName: "Arpit Patel", callAt: "2026-10-02T08:00", events: [], unread: [], triage: new Map(), waiting: 0, promises })
    expect(facts.attention.map((a) => a.detail)).toEqual(["You: Send Rahul the deck (for Rahul), due today.", "Yagnik: Send the test report, was due yesterday."])
    expect(checkScript(templateScript(facts), facts)).toEqual([])
  })
})

describe("bills and deadlines from email", () => {
  const mail = (id: string, from: string, subject: string, body: string, at = "2026-10-01T08:00"): Email => ({ id, from, to: "arpit@example.com", subject, body, receivedAt: at, unread: true })
  const inbox = (emails: Email[]) =>
    ({
      listEmails: async () => emails,
      readEmail: async (id: string) => emails.find((e) => e.id === id)!,
    }) as unknown as Workspace
  const HDFC = mail("b1", '"HDFC Bank" <alerts@hdfcbank.example>', "Your credit card statement", "Total amount due Rs. 4,200.00. Payment due date: 03/10/2026.")

  it("a bill becomes a reminder the day before and on the day; each email once", async () => {
    const me = await owner()
    expect(await scanBills(db, me, inbox([HDFC, mail("x", "Rahul <rahul@x.example>", "Lunch?", "Free tomorrow?")]), ist("09:00"))).toEqual({ bills: 1, paid: 0, deliveries: 0 })
    expect(await scanBills(db, me, inbox([HDFC]), ist("15:00"))).toEqual({ bills: 0, paid: 0, deliveries: 0 })
    const [p] = await mine(me)
    expect(p).toMatchObject({ who: "me", kind: "bill", what: "Pay the HDFC Bank bill (₹4,200)", due: "2026-10-03", person: { name: "HDFC Bank", email: "alerts@hdfcbank.example" }, source: "email", sourceRef: "b1" })
    await runPromises(db, { now: ist("09:00") })
    expect(pushes.sent).toEqual([])
    await runPromises(db, { now: ist("09:00", "2026-10-02") })
    await runPromises(db, { now: ist("09:00", "2026-10-03") })
    expect(pushes.sent.map((x) => `${x.title}: ${x.body}`)).toEqual(["Due tomorrow: Pay the HDFC Bank bill (₹4,200), due tomorrow", "Due today: Pay the HDFC Bank bill (₹4,200), due today"])
    // The morning call a day ahead says it too, with no "for HDFC Bank".
    expect(await promisesForCall(db, me._id, "2026-10-02")).toEqual([{ who: "me", line: "You: Pay the HDFC Bank bill (₹4,200), due tomorrow" }])
  })

  it("'payment received' from the same sender settles it; no date or already past: no reminder", async () => {
    const me = await owner()
    await scanBills(db, me, inbox([HDFC, mail("b2", "billing@bescom.example", "Electricity bill", "Amount payable ₹1,240."), mail("b3", "fees@college.example", "Fee due", "Last date 20/09/2026")]), ist("09:00"))
    expect((await mine(me)).map((p) => p.what)).toEqual(["Pay the HDFC Bank bill (₹4,200)"])
    expect(await scanBills(db, me, inbox([mail("b4", '"HDFC Bank" <alerts@hdfcbank.example>', "Payment received", "Thank you for your payment of Rs 4,200.", "2026-10-02T10:00")]), ist("11:00", "2026-10-02"))).toEqual({ bills: 0, paid: 1, deliveries: 0 })
    expect((await mine(me))[0].status).toBe("done")
  })

  it("a parcel arriving today is told once; a subscription renewal is reminded the day before", async () => {
    const me = await owner()
    const parcel = mail("d1", "Amazon <ship@amazon.example>", "Out for delivery: your order", "Arriving today by 9 pm.", "2026-10-01T07:00")
    const netflix = mail("n1", '"Netflix" <info@netflix.example>', "Your membership", "Your plan renews on 05 Oct 2026 for ₹649.")
    expect(await scanBills(db, me, inbox([parcel, netflix]), ist("09:00"))).toEqual({ bills: 1, paid: 0, deliveries: 1 })
    expect(await scanBills(db, me, inbox([parcel, netflix]), ist("11:00"))).toEqual({ bills: 0, paid: 0, deliveries: 0 })
    expect(pushes.sent.map((x) => x.title)).toEqual(["Your Amazon parcel arrives today"])
    expect((await mine(me))[0]).toMatchObject({ kind: "bill", what: "Netflix renews (₹649): cancel before then if you don't want it", due: "2026-10-05" })
  })

  it("triage and the scan reading the same email note it once", async () => {
    const me = await owner()
    await addPromise(db, me, { who: "me", what: "Pay the credit card bill", due: "2026-10-03", source: "email", sourceRef: "b1" }, ist("08:30"))
    await scanBills(db, me, inbox([HDFC]), ist("09:00"))
    expect(await mine(me)).toHaveLength(1)
  })
})
