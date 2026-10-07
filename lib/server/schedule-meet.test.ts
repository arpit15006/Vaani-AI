// Finding a time: "find a time with Priya next week". She offers the user's open times (or checks the
// one Priya suggests), nothing is booked until the user's yes, and then Priya gets the invitation.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { describeProposal } from "@/lib/agent/describe"
import { selectToolsForText } from "@/lib/agent/router"
import type { DemoWorkspace } from "@/lib/workspace/demo"
import type { Email } from "@/lib/workspace/types"
import type { Conversation } from "@/lib/voice/eleven-agents"
import { checkReach, finishCall, publicCall, startCall, startTalk, talkCallRef, toolCheckTime, type CallInput } from "./outbound"
import { approveProposal, rejectProposal } from "./proposals"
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


const PRIYA = { name: "Priya Sharma", email: "priya@acme.example" }
const FIND: Partial<CallInput> = { purpose: "schedule", message: "Arpit would like to meet about the launch plan. When works for you?", meetingTitle: "Launch plan", durationMinutes: 45, between: { from: "2026-10-05", to: "2026-10-09" } }
async function find(s: SessionDoc, input: Partial<CallInput> = {}, now = ist("10:00")) {
  return startCall(db, s, { ...PRIYA, channels: ["email"], ...FIND, ...input } as CallInput, { workspace: await wsOf(s), timeZone: TZ, now })
}
/** Priya picked a time (or didn't) in the conversation. */
async function picked(id: string, outcome: string, time = "", at = ist("11:00")) {
  const conv = { ...talked(`conv_${id.slice(3)}abc`), analysis: { transcript_summary: "", data_collection_results: { outcome: { value: outcome }, ...(time && { proposed_time: { value: time } }) } } } as Conversation
  await collections(db).outboundCalls.updateOne({ _id: id }, { $set: { conversationId: conv.conversation_id, "talk.openedAt": at } })
  await finishCall(db, await callOf(id), conv, at)
  return callOf(id)
}
const cbOf = async (id: string) => (await collections(db).callBriefings.findOne({ "callback.callId": id }))?.callback

describe("asking to find a time", () => {
  it("is vetted: the days must be real, ahead, in order and within two weeks", async () => {
    const me = await owner()
    const check = async (between: CallInput["between"]) => (await checkReach(db, me, { ...PRIYA, ...FIND, between } as CallInput, { workspace: await wsOf(me), timeZone: TZ, now: ist("10:00") })).problem
    expect(await check({ from: "2026-09-21", to: "2026-09-25" })).toMatch(/already passed/)
    expect(await check({ from: "2026-10-09", to: "2026-10-05" })).toMatch(/comes after/)
    expect(await check({ from: "2026-10-20", to: "2026-10-23" })).toMatch(/two weeks/)
    expect(await check({ from: "next week", to: "2026-10-09" })).toMatch(/as dates/)
    expect(await check({ from: "2026-10-05", to: "2026-10-09" })).toBeUndefined()
  })

  it("offers the user's open times in those days, one a day, as long as asked; and books nothing", async () => {
    const me = await owner()
    const c = await find(me)
    expect(c.schedule).toEqual({ title: "Launch plan", durationMinutes: 45, from: "2026-10-05", to: "2026-10-09" })
    expect(c.options.length).toBeGreaterThan(0)
    expect(c.options.length).toBeLessThanOrEqual(4)
    expect(new Set(c.options.map((o) => o.start.slice(0, 10))).size).toBe(c.options.length)
    for (const o of c.options) {
      expect(o.start >= "2026-10-05" && o.start <= "2026-10-09T23:59").toBe(true)
      expect(o.end.slice(11)).toBe(`${String(Number(o.start.slice(11, 13)) + (Number(o.start.slice(14)) + 45 >= 60 ? 1 : 0)).padStart(2, "0")}:${String((Number(o.start.slice(14)) + 45) % 60).padStart(2, "0")}`)
    }
    expect(c.script.ifAsked).toMatch(/^She offers Monday 5 October at .*Nothing is booked until you say yes; then Priya gets the invite\.$/)
    const v = c.initiation!.variables
    expect(v.purpose).toMatch(/^find a time for a 45-minute meeting \(Launch plan\)/)
    expect(v.meeting).toBe("none yet: you're finding a time for the Launch plan (45 minutes)")
    expect(v.reschedule_rule).toMatch(/report it as reschedule with that time/)
    expect(await collections(db).proposals.countDocuments()).toBe(0)
  })

  it("no days given: the coming week from today; a window that started already starts today", async () => {
    const me = await owner()
    expect((await find(me, { between: undefined })).schedule).toMatchObject({ from: "2026-10-01", to: "2026-10-07" })
    expect((await find(me, { name: "Rahul Verma", email: "rahul@acme.example", between: { from: "2026-09-28", to: "2026-10-02" } })).schedule).toMatchObject({ from: "2026-10-01", to: "2026-10-02" })
  })

  it("the card says what's being found, for how long, which days, and that nothing is booked yet", () => {
    expect(describeProposal("call_contact", { name: "Priya", purpose: "schedule", message: "When works?", meetingTitle: "Launch plan", durationMinutes: 45, between: { from: "2026-10-05", to: "2026-10-09" } })).toBe(
      'Find a time with Priya for "Launch plan" (45 min) between Mon 2026-10-05 and Fri 2026-10-09 and say: "When works?"; books nothing until you say yes',
    )
  })

  it("is routed to reaching out", () => {
    for (const text of ["Find a time with Priya next week", "When is Rahul free to meet?", "Set up a meeting with Neha sometime next week", "प्रिया के साथ अगले हफ्ते मिलने का समय निकालो"]) expect(selectToolsForText(text, ["list_events", "call_contact"]), text).toContain("call_contact")
  })
})

describe("in the conversation", () => {
  it("a time Priya suggests is checked for the meeting's own length", async () => {
    const me = await owner()
    const c = await find(me)
    const s = await startTalk(db, c.talk!.token, { signed: async () => ({ signed_url: "wss://x" }) }, ist("10:30"))
    expect(s.dynamicVariables.meeting).toBe("none yet: you're finding a time for the Launch plan (45 minutes)")
    await toolCheckTime(db, { call_id: talkCallRef(c._id, c.talk!.token, 1), date: "2026-10-06", time: "15:00" }, ist("10:31"))
    expect((await callOf(c._id)).outcome).toMatchObject({ proposedStart: "2026-10-06T15:00", proposedEnd: "2026-10-06T15:45", free: true })
  })
})

describe("what came of it", () => {
  it("a time picked: a booking with Priya invited and a Meet link waits for the user's yes, asked once", async () => {
    const me = await owner()
    const c = await picked((await find(me))._id, "reschedule", "2026-10-06 15:00")
    const p = (await collections(db).proposals.findOne({ _id: c.followUp!.proposalId }))!
    expect(p).toMatchObject({ tool: "create_event", input: { title: "Launch plan", date: "2026-10-06", startTime: "15:00", durationMinutes: 45, attendees: [PRIYA.email], meet: true } })
    expect(await cbOf(c._id)).toMatchObject({ say: "I spoke to Priya. They can do Tuesday at 3 pm for the Launch plan. You're free then.", question: "Shall I book it and send Priya the invite?" })
    expect(pushes.sent.at(-1)!.title).toBe("Priya picked a time")
    expect(publicCall(c).schedule).toMatchObject({ title: "Launch plan" })
  })

  it("yes: it's booked with her invited, and Google's invitation is how she's told", async () => {
    const me = await owner()
    const c = await picked((await find(me))._id, "reschedule", "2026-10-06 15:00")
    const done = await approveProposal(db, me, c.followUp!.proposalId!, undefined, ist("11:05"))
    expect(done.status).toBe("approved")
    expect(done.followUp).toBe("Google is sending Priya the invitation with the Meet link.")
    const event = (await collections(db).sessions.findOne({ _id: me._id }))!.workspace.events.find((e) => e.title === "Launch plan")!
    expect(event).toMatchObject({ start: "2026-10-06T15:00", end: "2026-10-06T15:45", attendees: [PRIYA.email] })
    expect((await callOf(c._id)).followUp).toMatchObject({ status: "told", toldBy: "invite" })
  })

  it("WhatsApp only: booked without an invite, and a message with the time waits for the user to send", async () => {
    const me = await owner()
    const c0 = await find(me, { name: "Kabir Rao", email: undefined, phone: "+919812345678", channels: ["whatsapp"] })
    const c = await picked(c0._id, "reschedule", "2026-10-06 15:00")
    expect((await cbOf(c._id))!.question).toBe("Shall I book it?")
    const p = (await collections(db).proposals.findOne({ _id: c.followUp!.proposalId }))!
    expect(p.input.attendees).toBeUndefined()
    const done = await approveProposal(db, me, p._id, undefined, ist("11:05"))
    expect(done.followUp).toBe("A WhatsApp message for Kabir is ready on screen: tap Send to let them know.")
    expect(decodeURIComponent((await callOf(c._id)).followUp!.whatsappUrl!)).toContain("is fine with Tuesday 6 October at 3 pm, so the Launch plan is booked.")
  })

  it("no: nothing is booked, and nobody is told", async () => {
    const me = await owner()
    const c = await picked((await find(me))._id, "reschedule", "2026-10-06 15:00")
    const r = await rejectProposal(db, me, c.followUp!.proposalId!)
    expect(r.followUp).toBe("Priya hasn't been told; tell me what to say to them.")
    expect((await collections(db).sessions.findOne({ _id: me._id }))!.workspace.events.some((e) => e.title === "Launch plan")).toBe(false)
  })

  it("none of the times work, or they'd meet but no time came of it: said plainly, nothing to approve", async () => {
    const me = await owner()
    const a = await picked((await find(me))._id, "declined")
    expect((await cbOf(a._id))!.say).toBe("I spoke to Priya. None of those times work for them. Want me to ask about other days?")
    const b = await picked((await find(me, { name: "Rahul Verma", email: "rahul@acme.example" }))._id, "agreed")
    expect((await cbOf(b._id))!.say).toBe("I spoke to Rahul. They're happy to meet for the Launch plan, but we didn't settle on a time. Want me to ask again with other times?")
    expect(await collections(db).proposals.countDocuments()).toBe(0)
  })

  it("a time that's passed by the end: reported, never booked", async () => {
    const me = await owner()
    const c = await picked((await find(me))._id, "reschedule", "2026-10-01 09:00")
    expect((await cbOf(c._id))!.say).toMatch(/already passed, so nothing is booked/)
    expect(await collections(db).proposals.countDocuments()).toBe(0)
  })
})
