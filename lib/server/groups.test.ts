// One message, many people: "tell the team the demo moved to 5 PM and ask who can make it". Each
// gets their own link; the user hears once, when they've all answered (or what's in after a while).

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { createTools } from "@/lib/agent/tools"
import { selectToolsForText } from "@/lib/agent/router"
import { groupSummary } from "@/lib/voice/outbound-rules"
import type { DemoWorkspace } from "@/lib/workspace/demo"
import type { Email } from "@/lib/workspace/types"
import type { Conversation } from "@/lib/voice/eleven-agents"
import { finishCall, GROUP_PARTIAL_MS, groupReachOuts, publicCall, startCall, syncCalls, type CallInput } from "./outbound"
import { propose } from "./proposals"
import { confirmOnCall } from "./call-agent"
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
const ASK = { at: "2026-10-02 11:00", ask: "Did the build work, any problems?" }
async function link(s: SessionDoc, input: Partial<CallInput> = {}, now = ist("10:00")) {
  return startCall(db, s, { ...YAGNIK, channels: ["email"], purpose: "message", message: "Arpit has pushed the new build; he'd like you to test it.", checkBack: ASK, ...input } as CallInput, { workspace: await wsOf(s), timeZone: TZ, now })
}
const callOf = async (id: string) => (await collections(db).outboundCalls.findOne({ _id: id }))!
const checkBacksOf = async (id: string) => collections(db).outboundCalls.find({ checksBackOn: id }).toArray()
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


const TEAM = [
  { name: "Priya Sharma", email: "priya@acme.example" },
  { name: "Rahul Verma", email: "rahul@acme.example" },
  { name: "Neha Kapoor", email: "neha@acme.example" },
]
/** The message to everyone, then grouped (as the approval does). */
async function team(s: SessionDoc, people = TEAM, now = ist("10:00")) {
  const calls = []
  for (const p of people) calls.push(await startCall(db, s, { ...p, channels: ["email"], purpose: "ask", message: "The demo moved to 5 PM today. Can you make it?" } as CallInput, { workspace: await wsOf(s), timeZone: TZ, now }))
  const groupId = await groupReachOuts(db, s, calls.map((c) => c._id), now)
  return { calls, groupId }
}
const reports = () => pushes.sent.filter((p) => /got back|said yes/.test(p.title))

describe("the report", () => {
  it("answers first, then who's still to come; a question counts its yeses", () => {
    const at = (kind: string, notes?: string, extra = {}) => ({ status: "done" as const, outcome: { kind: kind as never, ...(notes && { notes }) }, ...extra })
    const r = groupSummary(
      [
        { contact: { name: "Kabir Rao", phone: "" }, purpose: "ask", provider: "link", status: "calling", openedAt: null },
        { contact: { name: "Priya Sharma", phone: "" }, purpose: "ask", provider: "link", ...at("agreed") },
        { contact: { name: "Rahul Verma", phone: "" }, purpose: "ask", provider: "link", ...at("reschedule", "He's in a review till 6.", {}), outcome: { kind: "reschedule", proposedStart: "2026-10-01T18:00", notes: "He's in a review till 6." } },
        { contact: { name: "Neha Kapoor", phone: "" }, purpose: "ask", provider: "link", ...at("agreed", "She'll bring the slides.") },
      ] as never,
      "2026-10-01",
    )
    expect(r).toEqual({
      title: "3 of 4 got back, 2 yes",
      say: "3 of 4 got back, 2 yes. Priya: yes. Rahul: asked for today at 6 pm (He's in a review till 6). Neha: yes (She'll bring the slides). Kabir: hasn't opened the link yet.",
      done: false,
    })
    const all = groupSummary([{ contact: { name: "A B", phone: "" }, purpose: "message", provider: "link", ...at("agreed") }, { contact: { name: "C D", phone: "" }, purpose: "message", provider: "link", status: "no_answer", outcome: { kind: "no_answer" } }] as never, "2026-10-01")
    expect(all).toMatchObject({ title: "1 of 2 got back", done: true })
    expect(all.say).toBe("1 of 2 got back. A: got it. C: didn't open the link.")
  })
})

describe("grouping", () => {
  it("needs two or more of the user's own conversations, and groups each only once", async () => {
    const me = await owner()
    const one = await startCall(db, me, { ...TEAM[0], channels: ["email"], purpose: "message", message: "Hello from Arpit." } as CallInput, { workspace: await wsOf(me), timeZone: TZ, now: ist("10:00") })
    expect(await groupReachOuts(db, me, [one._id])).toBeNull()
    expect(await groupReachOuts(db, { ...me, _id: "someone-else" } as SessionDoc, [one._id, one._id])).toBeNull()
    const { calls, groupId } = await team(me, TEAM.slice(1))
    expect(groupId).toMatch(/^rg_/)
    expect(await groupReachOuts(db, me, calls.map((c) => c._id))).toBeNull()
    expect(publicCall((await collections(db).outboundCalls.findOne({ _id: calls[0]._id }))!).grouped).toBe(true)
  })
})

describe("answers coming in", () => {
  it("quiet one by one; one report when the last answers, once however it's delivered", async () => {
    const me = await owner()
    const { calls } = await team(me)
    await talk(calls[0]._id, "agreed", "", ist("10:20"))
    await talk(calls[1]._id, "declined", "She's travelling.", ist("10:40"))
    expect(pushes.sent.filter((p) => !/Checking/.test(p.title))).toEqual([])
    expect(await collections(db).callBriefings.countDocuments({})).toBe(0)
    await talk(calls[2]._id, "agreed", "She'll bring the slides.", ist("11:00"))
    expect(reports()).toEqual([expect.objectContaining({ title: "2 of 3 said yes", body: "Priya: yes. Rahul: can't (She's travelling). Neha: yes (She'll bring the slides)." })])
    await syncCalls(db, { now: ist("15:00") })
    expect(reports()).toHaveLength(1)
  })

  it("a few hours on with some answers: what's in so far; the rest when they come", async () => {
    const me = await owner()
    const { calls } = await team(me)
    await talk(calls[0]._id, "agreed", "", ist("10:20"))
    await syncCalls(db, { now: new Date(ist("10:00").getTime() + GROUP_PARTIAL_MS - 60_000) })
    expect(reports()).toEqual([])
    await syncCalls(db, { now: new Date(ist("10:00").getTime() + GROUP_PARTIAL_MS + 60_000) })
    await syncCalls(db, { now: new Date(ist("10:00").getTime() + GROUP_PARTIAL_MS + 120_000) })
    expect(reports().map((r) => r.title)).toEqual(["1 of 3 got back, 1 yes"])
    expect(reports()[0].body).toBe("Priya: yes. Rahul: hasn't opened the link yet. Neha: hasn't opened the link yet.")
    // Nobody else opens it: the links expire, and the final report says so.
    await syncCalls(db, { now: ist("10:30", "2026-10-02") })
    expect(reports().map((r) => r.title)).toEqual(["1 of 3 got back, 1 yes", "1 of 3 said yes"])
    expect(reports()[1].body).toContain("Rahul: didn't open the link")
  })

  it("nobody answered by then: no partial report (nothing to say yet)", async () => {
    const me = await owner()
    await team(me)
    await syncCalls(db, { now: new Date(ist("10:00").getTime() + GROUP_PARTIAL_MS + 60_000) })
    expect(reports()).toEqual([])
  })

  it("someone asks for another time: that one still asks the user's yes on its own, and the report says so", async () => {
    const me = await owner()
    const { calls } = await team(me, TEAM.slice(0, 2))
    const conv = { ...talked("conv_resched01abc"), analysis: { transcript_summary: "", data_collection_results: { outcome: { value: "reschedule" }, proposed_time: { value: "2026-10-01 18:00" } } } } as Conversation
    await collections(db).outboundCalls.updateOne({ _id: calls[0]._id }, { $set: { conversationId: conv.conversation_id } })
    await finishCall(db, (await collections(db).outboundCalls.findOne({ _id: calls[0]._id }))!, conv, ist("10:30"))
    await talk(calls[1]._id, "agreed", "", ist("10:40"))
    expect(reports().map((r) => r.body)).toEqual(["Priya: asked for today at 6 pm. Rahul: yes."])
  })
})

describe("asking for it", () => {
  it("is routed: several people get one card", () => {
    const all = ["list_events", "find_contact", "call_contact", "propose_changes", "make_plan"]
    for (const text of ["Tell the team the demo moved to 5 PM and ask who can make it", "Ask Priya and Rahul if 4 works", "Remind everyone about the offsite", "सबको बता दो कि डेमो 5 बजे है"]) expect(selectToolsForText(text, all), text).toEqual(expect.arrayContaining(["call_contact", "propose_changes"]))
    expect(selectToolsForText("Tell Priya I'm running late", all)).not.toContain("propose_changes")
  })

  it("on the web: approving the batch sends each and ties them together", async () => {
    const started: string[] = []
    const grouped: string[][] = []
    const tools = createTools((await import("@/lib/workspace/demo")).DemoWorkspace.prototype as never, {
      outbound: {
        start: async (input) => {
          started.push(input.name)
          return { id: `oc_00000000000${started.length}`, status: "calling", via: "link", emailed: true, whatsappUrl: null, script: { opening: "", says: "", ifAsked: "" } }
        },
        group: async (ids) => {
          grouped.push(ids)
          return "rg_x"
        },
      },
    })
    const changes = TEAM.map((p) => ({ tool: "call_contact" as const, input: { ...p, channels: ["email"], purpose: "ask", message: "The demo moved to 5 PM. Can you make it?" } }))
    const out = (await tools.propose_changes.execute!({ changes }, { toolCallId: "t", messages: [], context: {} } as never)) as { results: { ok: boolean }[]; reportBack?: string }
    expect(out.results.every((r) => r.ok)).toBe(true)
    expect(grouped).toEqual([["oc_000000000001", "oc_000000000002", "oc_000000000003"]])
    expect(out.reportBack).toMatch(/once, when the 3 of them have answered/)
  })

  it("in the app: a yes to several reach-outs groups them and says so", async () => {
    const me = await owner()
    const ids = []
    for (const p of TEAM.slice(0, 2)) ids.push((await propose(db, me, { source: "call", sourceLabel: "Talk", tool: "call_contact", input: { ...p, channels: ["email"], purpose: "ask", message: "The demo moved to 5 PM. Can you make it?" }, notify: false }))._id)
    const r = await confirmOnCall(db, me, ids, true)
    expect(r.say).toBe("Done. I've sent it to all 2. I'll tell you once they've answered.")
    const calls = await collections(db).outboundCalls.find({ sessionId: me._id }).toArray()
    expect(new Set(calls.map((c) => c.groupId)).size).toBe(1)
    expect(calls[0].groupId).toMatch(/^rg_/)
  })
})
