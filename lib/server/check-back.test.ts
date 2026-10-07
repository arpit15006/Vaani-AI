// Checking back: "tell Yagnik the build is pushed, and check back tomorrow at 11 if he hasn't got back".
// The whole journey: the check-back is vetted with the request, shown on the card, kept with the
// conversation, and at its time the sweep reaches them again, unless there's nothing left to ask.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { describeProposal, spokenSummary } from "@/lib/agent/describe"
import type { DemoWorkspace } from "@/lib/workspace/demo"
import type { Email } from "@/lib/workspace/types"
import type { Conversation } from "@/lib/voice/eleven-agents"
import { cancelCheckBacks, checkReach, finishCall, publicCall, reachOuts, runCheckBacks, startCall, syncCalls, type CallInput } from "./outbound"
import { propose } from "./proposals"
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

describe("asking for a check-back", () => {
  it("is vetted with the request: a passed time, too soon, too far, not a time, or nothing to ask goes back to the model", async () => {
    const me = await owner()
    const check = async (checkBack: CallInput["checkBack"]) => (await checkReach(db, me, { ...YAGNIK, purpose: "message", message: "The build is pushed.", checkBack } as CallInput, { workspace: await wsOf(me), timeZone: TZ, now: ist("10:00") })).problem
    expect(await check({ at: "2026-10-01 09:00", ask: "Any problems?" })).toMatch(/already passed/)
    expect(await check({ at: "2026-10-01 10:10", ask: "Any problems?" })).toMatch(/too soon/)
    expect(await check({ at: "2026-10-20 10:00", ask: "Any problems?" })).toMatch(/two weeks/)
    expect(await check({ at: "tomorrow 11", ask: "Any problems?" })).toMatch(/date and a time/)
    expect(await check({ at: "2026-10-02 11:00", ask: "  " })).toMatch(/What should I ask/)
    expect(await check({ at: "2026-10-02 11:00", ask: "Any problems?" })).toBeUndefined()
    // "4pm" style and a T are fine too.
    expect(await check({ at: "2026-10-02T16:00", ask: "Any problems?" })).toBeUndefined()
  })

  it("goes back to the model from the app's approval card too", async () => {
    const me = await owner()
    await expect(propose(db, me, { source: "call", sourceLabel: "Talk", tool: "call_contact", input: { ...YAGNIK, purpose: "message", message: "The build is pushed.", checkBack: { at: "2026-10-01 08:00", ask: "Any problems?" } }, notify: false })).rejects.toThrow(/already passed/)
    const ok = await propose(db, me, { source: "call", sourceLabel: "Talk", tool: "call_contact", input: { ...YAGNIK, purpose: "message", message: "The build is pushed.", checkBack: ASK }, notify: false })
    expect(ok.summary).toContain('checks back on Fri 2026-10-02 11:00 unless Yagnik gets back first, asking: "Did the build work, any problems?"')
  })

  it("is on the card, said with the day named once", () => {
    const summary = describeProposal("call_contact", { name: "Yagnik", purpose: "ask", message: "Can you test the build?", checkBack: { ...ASK, onlyIfUnanswered: true } })
    expect(summary).toContain("checks back on Fri 2026-10-02 11:00 if there's no answer")
    expect(spokenSummary(summary, { voice: true })).toContain("checks back on Friday 2 October at 11 AM if there's no answer")
    expect(describeProposal("call_contact", { name: "Yagnik", purpose: "message", message: "Hi there." })).not.toContain("checks back")
  })

  it("is kept with the conversation, due at the right instant in UTC, and shown to the apps", async () => {
    const me = await owner()
    const c = await link(me)
    expect(c.checkBack).toMatchObject({ at: "2026-10-02T11:00", ask: ASK.ask, onlyIfUnanswered: false, status: "scheduled" })
    expect((await callOf(c._id)).checkBack!.dueAt.toISOString()).toBe("2026-10-02T05:30:00.000Z")
    expect(publicCall(await callOf(c._id)).checkBack).toEqual({ at: "2026-10-02T11:00", ask: ASK.ask, status: "scheduled", note: null, callId: null })
  })

  it("the link's email is followed for a reply (the person may answer by writing back)", async () => {
    const me = await owner()
    const c = await link(me)
    expect(await collections(db).awaitingReplies.findOne({ callId: c._id })).toMatchObject({ to: YAGNIK.email, name: "Yagnik Shah", status: "waiting" })
  })

  it("isn't kept when the first message never went", async () => {
    const me = await owner()
    const ws = await wsOf(me)
    ws.sendEmail = async () => {
      throw new Error("Gmail said no")
    }
    await expect(startCall(db, me, { ...YAGNIK, channels: ["email"], purpose: "message", message: "The build is pushed.", checkBack: ASK } as CallInput, { workspace: ws, timeZone: TZ, now: ist("10:00") })).rejects.toThrow()
    const failed = await collections(db).outboundCalls.findOne({ sessionId: me._id })
    expect(failed!.checkBack).toMatchObject({ status: "skipped" })
    expect(await runCheckBacks(db, { now: ist("11:05", "2026-10-02") })).toBe(0)
  })
})

describe("when it's due", () => {
  it("does nothing early", async () => {
    const me = await owner()
    await link(me)
    expect(await runCheckBacks(db, { now: ist("10:55", "2026-10-02") })).toBe(0)
    expect(mail.sent).toHaveLength(1)
  })

  it("after a talk: asks the follow-up, by the same channel, and tells the user", async () => {
    const me = await owner()
    const c = await link(me)
    await talk(c._id, "agreed", "He'll test it tonight.")
    clock("11:00", "2026-10-02")
    expect(await runCheckBacks(db, { now: ist("11:00", "2026-10-02") })).toBe(1)
    const [next] = await checkBacksOf(c._id)
    expect(next).toBeDefined()
    expect(next.purpose).toBe("ask")
    expect(next.message).toBe(`Following up on Arpit's message from yesterday ("Arpit has pushed the new build; he'd like you to test it."): Did the build work, any problems?`)
    expect(next.talk?.channels).toEqual(["email"])
    expect(mail.sent.at(-1)!.to).toBe(YAGNIK.email)
    expect((await callOf(c._id)).checkBack).toMatchObject({ status: "sent", callId: next._id })
    expect(pushes.sent.at(-1)).toMatchObject({ title: "Checking back with Yagnik", body: "I emailed Yagnik a link to talk to me." })
    // Only once, however many sweeps run.
    expect(await runCheckBacks(db, { now: ist("11:01", "2026-10-02") })).toBe(0)
    expect(await checkBacksOf(c._id)).toHaveLength(1)
  })

  it("a link never opened: sends the message again with the question, and the old link goes quietly", async () => {
    const me = await owner()
    const c = await link(me, { checkBack: { at: "2026-10-01 18:00", ask: "Did you see my message about the build?" } })
    clock("18:00")
    await runCheckBacks(db, { now: ist("18:00") })
    const [next] = await checkBacksOf(c._id)
    expect(next.message).toBe("Arpit has pushed the new build; he'd like you to test it. Did you see my message about the build?")
    const old = await callOf(c._id)
    expect(old).toMatchObject({ status: "no_answer", supersededBy: next._id })
    expect(publicCall(old).superseded).toBe(true)
    // The old link is closed, and no "they didn't open it" call-back follows for it.
    await syncCalls(db, { now: ist("18:01") })
    expect(await collections(db).callBriefings.countDocuments({ "callback.callId": c._id })).toBe(0)
    expect(pushes.sent.map((p) => p.title)).toEqual(["Checking back with Yagnik"])
  })

  it("'if he doesn't answer': skipped once the conversation got an answer", async () => {
    const me = await owner()
    const c = await link(me, { purpose: "ask", message: "Can Yagnik test the build today?", checkBack: { ...ASK, onlyIfUnanswered: true } })
    await talk(c._id, "agreed", "Yes, by 6 pm.")
    await runCheckBacks(db, { now: ist("11:00", "2026-10-02") })
    expect(await checkBacksOf(c._id)).toHaveLength(0)
    expect((await callOf(c._id)).checkBack).toMatchObject({ status: "skipped", note: "Yagnik already answered, so I didn't check back." })
  })

  it("'if he doesn't answer' and he couldn't talk: still checks back", async () => {
    const me = await owner()
    const c = await link(me, { purpose: "ask", message: "Can Yagnik test the build today?", checkBack: { ...ASK, onlyIfUnanswered: true } })
    await talk(c._id, "callback_later", "Busy right now.")
    await runCheckBacks(db, { now: ist("11:00", "2026-10-02") })
    expect(await checkBacksOf(c._id)).toHaveLength(1)
  })

  it("skipped when they've emailed the user since the message went", async () => {
    const me = await owner()
    const c = await link(me)
    // An older email doesn't count; one after the message does.
    mail.inbox.push({ from: YAGNIK.email, subject: "Old thread", at: ist("08:00") }, { from: YAGNIK.email, subject: "Re: build tested, all good", at: ist("21:00") })
    await runCheckBacks(db, { now: ist("11:00", "2026-10-02") })
    expect(mail.queries[0]).toBe(`from:${YAGNIK.email} after:${Math.floor(ist("10:00").getTime() / 1000)}`)
    expect(await checkBacksOf(c._id)).toHaveLength(0)
    expect((await callOf(c._id)).checkBack!.note).toBe('Yagnik emailed you since ("Re: build tested, all good"), so I didn\'t check back.')
  })

  it("skipped when they've talked to Vaani again since, about anything", async () => {
    const me = await owner()
    const c = await link(me)
    const other = await link(me, { message: "Arpit says the demo is at 5.", checkBack: undefined }, ist("15:00"))
    await talk(other._id, "agreed", "", ist("15:30"))
    await runCheckBacks(db, { now: ist("11:00", "2026-10-02") })
    expect((await callOf(c._id)).checkBack).toMatchObject({ status: "skipped", note: "Yagnik talked to me again since, so I didn't check back." })
  })

  it("still talking when it's due: tried again a little later", async () => {
    const me = await owner()
    const c = await link(me, { checkBack: { at: "2026-10-01 11:00", ask: "Any problems?" } })
    await collections(db).outboundCalls.updateOne({ _id: c._id }, { $set: { conversationId: "conv_live0001", "talk.openedAt": ist("10:58") } })
    await runCheckBacks(db, { now: ist("11:00") })
    const cb = (await callOf(c._id)).checkBack!
    expect(cb.status).toBe("scheduled")
    expect(cb.dueAt.toISOString()).toBe(ist("11:15").toISOString())
    expect(await checkBacksOf(c._id)).toHaveLength(0)
  })

  it("a worker that died after reaching them: marked sent, never reached twice", async () => {
    const me = await owner()
    const c = await link(me)
    await talk(c._id, "agreed")
    const next = await link(me, { message: "Following up.", checkBack: undefined, checksBackOn: c._id }, ist("11:00", "2026-10-02"))
    await collections(db).outboundCalls.updateOne({ _id: c._id }, { $set: { "checkBack.status": "starting", "checkBack.leaseUntil": ist("11:01", "2026-10-02") } })
    // Still leased: left alone.
    expect(await runCheckBacks(db, { now: ist("11:00", "2026-10-02") })).toBe(0)
    await runCheckBacks(db, { now: ist("11:05", "2026-10-02") })
    expect((await callOf(c._id)).checkBack).toMatchObject({ status: "sent", callId: next._id })
    expect(await checkBacksOf(c._id)).toHaveLength(1)
  })

  it("two sweeps at once reach them once", async () => {
    const me = await owner()
    const c = await link(me)
    await talk(c._id, "agreed")
    await Promise.all([runCheckBacks(db, { now: ist("11:00", "2026-10-02") }), runCheckBacks(db, { now: ist("11:00", "2026-10-02") })])
    expect(await checkBacksOf(c._id)).toHaveLength(1)
  })

  it("a day's limit for them: not sent, and the user hears why", async () => {
    const me = await owner()
    const c = await link(me, { checkBack: { at: "2026-10-01 18:00", ask: "Any problems?" } })
    await talk(c._id, "agreed")
    await link(me, { message: "One more thing from Arpit.", checkBack: undefined }, ist("12:00"))
    await runCheckBacks(db, { now: ist("18:00") })
    expect(await checkBacksOf(c._id)).toHaveLength(0)
    expect((await callOf(c._id)).checkBack).toMatchObject({ status: "failed", note: expect.stringMatching(/^I couldn't check back with Yagnik: I've already sent them a link 2 times today/) })
    expect(pushes.sent.at(-1)!.title).toBe("Couldn't check back with Yagnik")
  })

  it("Google disconnected since: not sent, and the user hears why", async () => {
    const me = await owner()
    const c = await link(me)
    await collections(db).sessions.updateOne({ _id: me._id }, { $unset: { google: "" } })
    await runCheckBacks(db, { now: ist("11:00", "2026-10-02") })
    expect((await callOf(c._id)).checkBack).toMatchObject({ status: "failed", note: "I couldn't check back with Yagnik: Phone calls are for connected Google accounts." })
  })

  it("WhatsApp only: the fresh link waits for the user to tap Send", async () => {
    const me = await owner()
    const c = await link(me, { channels: ["whatsapp"] })
    await talk(c._id, "agreed")
    await runCheckBacks(db, { now: ist("11:00", "2026-10-02") })
    const [next] = await checkBacksOf(c._id)
    expect(publicCall(next).whatsappUrl).toMatch(/^https:\/\/wa\.me\/919812345678\?text=/)
    expect(pushes.sent.at(-1)).toMatchObject({ title: "Checking back with Yagnik", body: "Tap Send on WhatsApp so Yagnik gets my message." })
  })

  it("the check-back's own report says it checked back, with what they said", async () => {
    const me = await owner()
    const c = await link(me)
    await talk(c._id, "agreed")
    clock("11:00", "2026-10-02")
    await runCheckBacks(db, { now: ist("11:00", "2026-10-02") })
    const [next] = await checkBacksOf(c._id)
    await talk(next._id, "agreed", "Tests passed; one bug in login.", ist("12:00", "2026-10-02"))
    const cb = await collections(db).callBriefings.findOne({ "callback.callId": next._id })
    expect(cb!.callback!.say).toBe("I checked back with Yagnik. Tests passed; one bug in login.")
    // A yes with nothing more to it.
    expect((await import("@/lib/voice/outbound-rules")).callbackFor({ ...next, status: "done", outcome: { kind: "agreed" } }, "2026-10-02").say).toBe("I spoke to Yagnik. They said yes.")
  })

  it("runs from the every-minute sweep", async () => {
    const me = await owner()
    const c = await link(me)
    await talk(c._id, "agreed")
    await syncCalls(db, { now: ist("11:00", "2026-10-02") })
    expect(await checkBacksOf(c._id)).toHaveLength(1)
  })
})

describe("calling it off and asking about it", () => {
  it("by name, however it's said: only theirs, only once", async () => {
    const me = await owner()
    const y = await link(me)
    const p = await link(me, { name: "Priya Sharma", email: "priya@acme.example", phone: undefined, checkBack: { at: "2026-10-03 10:00", ask: "Any news?" } })
    expect(await cancelCheckBacks(db, me, { name: "yagnik" })).toEqual([{ name: "Yagnik Shah", at: "2026-10-02T11:00" }])
    expect(await cancelCheckBacks(db, me, { name: "Yagnik" })).toEqual([])
    expect((await callOf(y._id)).checkBack).toMatchObject({ status: "cancelled", note: "You called it off." })
    expect((await callOf(p._id)).checkBack!.status).toBe("scheduled")
    await runCheckBacks(db, { now: ist("11:00", "2026-10-02") })
    expect(await checkBacksOf(y._id)).toHaveLength(0)
  })

  it("by id from the apps, and never another user's", async () => {
    const me = await owner()
    const y = await link(me)
    const someoneElse = { ...me, _id: "other-session" } as SessionDoc
    expect(await cancelCheckBacks(db, someoneElse, { id: y._id })).toEqual([])
    expect(await cancelCheckBacks(db, me, { id: y._id })).toHaveLength(1)
  })

  it("the model's look-up: what they said, links not opened, and check-backs to come", async () => {
    const me = await owner()
    const y = await link(me)
    await talk(y._id, "agreed", "He'll test it tonight.")
    await link(me, { name: "Priya Sharma", email: "priya@acme.example", phone: undefined, checkBack: undefined, message: "Arpit says hi." }, ist("10:45"))
    const all = await reachOuts(db, me)
    expect(all.map((c) => c.name)).toEqual(["Priya Sharma", "Yagnik Shah"])
    expect(all[0]).toMatchObject({ status: "link sent, not opened yet" })
    expect(all[1]).toMatchObject({ status: "talked", said: "He'll test it tonight. They talked.", checkBack: { at: "2026-10-02 11:00", status: "scheduled" } })
    expect(all[1].outcome).toMatch(/^I spoke to Yagnik/)
    expect((await reachOuts(db, me, "yagnik")).map((c) => c.name)).toEqual(["Yagnik Shah"])
    expect(await reachOuts(db, me, "Neha")).toEqual([])
  })
})
