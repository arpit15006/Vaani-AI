// The whole journey of a talk link, scenario by scenario: the model asks to reach someone, the user
// approves, the link goes by email and/or WhatsApp, the contact opens it and talks to Vaani, the outcome
// becomes a call-back (and a change to approve), the user decides, and the contact is told.
// Every case here is one a real user can hit; the clock is pinned so "today" and "passed" never drift.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import { cachedContacts } from "@/lib/db/people"
import { memoryOwner } from "@/lib/db/memories"
import type { OutboundCallDoc, SessionDoc } from "@/lib/db/schema"
import { DemoWorkspace } from "@/lib/workspace/demo"
import type { Contact } from "@/lib/workspace/types"
import type { Conversation } from "@/lib/voice/eleven-agents"
import { callbackFor } from "@/lib/voice/outbound-rules"
import { addContact, talkCallRef, checkCall, checkReach, finishCall, finishFromWebhook, listCalls, monthSeconds, publicCall, ringable, startCall, startTalk, syncCalls, talkFor, talkStarted, toolCheckTime, toolReportOutcome, type CallInput } from "./outbound"
import { approveProposal, propose, rejectProposal } from "./proposals"
import { confirmOnCall } from "./call-agent"
import { buildWorkspace } from "./workspace"

// The user's calendar and Gmail are the demo sandbox; every email "sent" is kept here (or refused, to test failures).
const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; body: string }[], fail: false }))
vi.mock("./workspace", async () => {
  const { DemoWorkspace } = await import("@/lib/workspace/demo")
  return {
    buildWorkspace: (session: SessionDoc, tz?: string) => {
      const ws = new DemoWorkspace(session.workspace, tz ?? session.timeZone)
      ws.sendEmail = async (m) => {
        if (mail.fail) throw new Error("Gmail said no")
        mail.sent.push(m)
        return { id: `m${mail.sent.length}`, ...m, sentAt: "2026-10-01T10:00" }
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
// Notifications to the user's phone, counted.
const pushes = vi.hoisted(() => ({ sent: [] as { title: string; body: string; tag?: string }[] }))
vi.mock("./push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./push")>()),
  pushConfigured: () => true,
  sendToSession: async (_db: unknown, _id: string, p: { title: string; body: string; tag?: string }) => {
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
/** Sets the clock (only Date is faked, so the database's own timers keep running). */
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
  // No phone line: every request takes the free link path.
  await collections(db).voiceSetup.insertOne({ _id: "eleven", agentId: "agent_1", toolIds: {}, secretIds: {}, baseUrl: "https://v.example", version: 1, updatedAt: new Date() })
  const { forgetSetupCache } = await import("./outbound")
  forgetSetupCache()
  delete process.env.VOICE_LINE
  provider.getConversation.mockReset()
  // A conversation the browser reports is checked to be with our agent.
  provider.getConversation.mockImplementation(async (id: string) => ({ conversation_id: id, status: "in-progress", agent_id: "agent_1" }))
  mail.sent.splice(0)
  mail.fail = false
  pushes.sent.splice(0)
})
afterEach(() => {
  vi.useRealTimers()
})

// The sandbox (seeded at 09:00 on Thu 1 Oct 2026): standup 10:00-10:15, "Design review with Priya" 16:00-17:00
// (priya@acme.example), tomorrow "1:1 with Rahul (mentor)" 11:00-11:45 and dinner 19:30-21:00. Its inbox knows
// Priya Sharma and Rahul Verma by email, so they count as Google contacts.
async function owner(): Promise<SessionDoc> {
  const s = await createSession(db, TZ, ist("09:00"))
  const google = { sub: "sub1", email: "arpit@example.com", name: "Arpit Patel", refreshToken: "r", scopes: [], connectedAt: ist("09:00") }
  await collections(db).sessions.updateOne({ _id: s._id }, { $set: { google } })
  return { ...s, google } as unknown as SessionDoc
}
const fresh = async (s: SessionDoc) => (await collections(db).sessions.findOne({ _id: s._id }))!
const wsOf = async (s: SessionDoc) => buildWorkspace(await fresh(s), TZ) as DemoWorkspace
async function changeCalendar(s: SessionDoc, change: (ws: DemoWorkspace) => Promise<unknown>) {
  const ws = await wsOf(s)
  await change(ws)
  await collections(db).sessions.updateOne({ _id: s._id }, { $set: { workspace: ws.snapshot() } })
}
const eventOf = async (s: SessionDoc, id: string) => (await fresh(s)).workspace.events.find((e) => e.id === id)
/** Google contacts as the cache holds them (seed before anything reads them). */
const googleContacts = async (s: SessionDoc, contacts: Contact[]) => cachedContacts(db, memoryOwner(s).owner, async () => contacts)

async function link(s: SessionDoc, input: Partial<CallInput> & { name: string }, now = ist("10:00")) {
  return startCall(db, s, { purpose: "message", message: "Arpit wanted to check in about Friday.", ...input } as CallInput, { workspace: await wsOf(s), timeZone: TZ, now })
}
const callOf = async (id: string) => (await collections(db).outboundCalls.findOne({ _id: id }))!
/** The signed call id the agent's tools carry in a talk-link conversation. */
const refOf = async (id: string) => {
  const c = await callOf(id)
  return talkCallRef(id, c.talk!.token, c.talk!.starts ?? 1)
}
const signed = async () => ({ signed_url: "wss://agent.example/one-time" })
const talked = (id: string, over: Partial<Conversation> = {}): Conversation => ({
  conversation_id: id,
  status: "done",
  transcript: [
    { role: "agent", message: "Hi, this is Vaani, Arpit's assistant. Is this Priya?", time_in_call_secs: 0 },
    { role: "user", message: "Yes, hi.", time_in_call_secs: 4 },
  ],
  metadata: { call_duration_secs: 40 },
  ...over,
})
const analysis = (outcome: string, extra: Record<string, string> = {}, summary = "They talked.") => ({
  transcript_summary: summary,
  data_collection_results: { outcome: { value: outcome }, ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, { value: v }])) },
})
/** The contact opens the link and talks: the browser starts and reports its conversation. */
async function open(call: OutboundCallDoc, conversationId: string, now = ist("10:05")) {
  await startTalk(db, call.talk!.token, { signed }, now)
  expect(await talkStarted(db, call.talk!.token, conversationId, now)).toBe(true)
}
async function finish(callId: string, conv: Conversation, now = ist("10:30")) {
  return finishCall(db, await callOf(callId), conv, now)
}
const callbackOf = async (callId: string) => (await collections(db).callBriefings.findOne({ "callback.callId": callId }))?.callback
const proposalOf = async (id: string) => (await collections(db).proposals.findOne({ _id: id }))!

/** A talk about the Design review with Priya (by WhatsApp and email), opened, ending with what she reported. */
async function priyaReports(s: SessionDoc, report: { outcome: string; proposed_time?: string; notes?: string }, input: Partial<CallInput> = {}) {
  const call = await link(s, { name: "Priya Sharma", phone: "+919876543210", purpose: "remind", message: "Arpit is running late.", meetingId: "evt_design", mayReschedule: true, ...input })
  await open(call, "conv_priyatalk1")
  await toolReportOutcome(db, { call_id: await refOf(call._id), ...report })
  return (await finish(call._id, talked("conv_priyatalk1")))!
}

describe("1. the model's mistakes when it asks", () => {
  it("no number: the email goes; WhatsApp asked for is said to be missing, never silently dropped", async () => {
    const me = await owner()
    const byDefault = await link(me, { name: "Meera Iyer", email: "meera@example.com" })
    expect(byDefault.talk!.channels).toEqual(["email"])
    expect(byDefault.talk!.note).toBeUndefined() // nothing was asked that didn't happen
    expect(mail.sent.map((m) => m.to)).toEqual(["meera@example.com"])

    const asked = await link(me, { name: "Meera Iyer", email: "meera@example.com", channels: ["email", "whatsapp"] }, ist("10:01"))
    expect(asked.talk!.channels).toEqual(["email"])
    expect(asked.talk!.whatsappUrl).toBeUndefined()
    expect(publicCall(asked).note).toBe("No WhatsApp: I don't have a number for Meera.")
  })

  it("no email: WhatsApp only, and an email asked for is said to be missing", async () => {
    const me = await owner()
    const byDefault = await link(me, { name: "Kabir", phone: "+919000000001" })
    expect(byDefault.talk!.channels).toEqual(["whatsapp"])
    expect(byDefault.talk!.whatsappUrl!.startsWith("https://wa.me/919000000001?text=")).toBe(true)
    expect(mail.sent).toHaveLength(0)
    const asked = await link(me, { name: "Kabir", phone: "+919000000001", channels: ["email", "whatsapp"] }, ist("10:01"))
    expect(asked.talk!.note).toBe("No email: I don't have an address for Kabir.")
  })

  it("neither a number nor an email: a clear sentence, nothing stored, nothing sent", async () => {
    const me = await owner()
    const neither = "I don't have an email address or a phone number for Kabir. Tell me one of them."
    await expect(link(me, { name: "Kabir" })).rejects.toThrow(neither)
    await expect(link(me, { name: "Kabir", channels: ["email"] })).rejects.toThrow(neither)
    await expect(link(me, { name: "Kabir", channels: ["whatsapp"] })).rejects.toThrow(neither)
    // One missing for the one channel asked: the other is offered only when it's possible.
    await expect(link(me, { name: "Kabir", phone: "+919000000001", channels: ["email"] })).rejects.toThrow("I don't have an email address for Kabir. Tell me the address, or I can use WhatsApp.")
    await expect(link(me, { name: "Kabir", email: "kabir@example.com", channels: ["whatsapp"] })).rejects.toThrow("I don't have a number for Kabir for WhatsApp. Tell me the number, or I can email them.")
    expect(await collections(db).outboundCalls.countDocuments()).toBe(0)
    expect(mail.sent).toHaveLength(0)
  })

  it("a number in a bad format is asked about (even with an email to fall back on); real formats are cleaned", async () => {
    const me = await owner()
    await expect(link(me, { name: "Kabir", phone: "12345" })).rejects.toThrow("That number doesn't look right. Tell me the number with its country code.")
    await expect(link(me, { name: "Kabir", phone: "98765", email: "kabir@example.com" })).rejects.toThrow(/number doesn't look right/)
    await expect(link(me, { name: "Kabir", phone: "+1 000 000 0000" })).rejects.toThrow("That isn't a real number.")
    await expect(link(me, { name: "Kabir", email: "kabir at example" })).rejects.toThrow("That email address doesn't look right.")
    expect((await link(me, { name: "Kabir", phone: "098765 43210" })).contact.phone).toBe("+919876543210")
    expect((await link(me, { name: "Kabir", phone: "0091 98111-22233" }, ist("10:01"))).contact.phone).toBe("+919811122233")
    expect((await link(me, { name: "Kabir", phone: "(+91) 90000 00009", email: "KABIR@Example.com" }, ist("10:02"))).contact).toMatchObject({ phone: "+919000000009", email: "kabir@example.com" })
  })

  it("no channels: both, as far as possible", async () => {
    const me = await owner()
    const call = await link(me, { name: "Kabir", phone: "+919000000001", email: "kabir@example.com" })
    expect(call.talk!.channels).toEqual(["email", "whatsapp"])
    expect(call.talk!.whatsappUrl).toBeTruthy()
    expect(mail.sent).toHaveLength(1)
  })

  it("WhatsApp with only an email: the number comes from contacts when one person clearly fits, else no guessing", async () => {
    const me = await owner()
    await expect(link(me, { name: "Kabir", email: "kabir@example.com", channels: ["whatsapp"] })).rejects.toThrow(/don't have a number for Kabir/)
    // A saved contact with that address: its number.
    await addContact(db, me, { name: "Kabir Mehta", phone: "+919000000001", email: "kabir@example.com", source: "iphone" })
    const byAddress = await link(me, { name: "Kabir", email: "kabir@example.com", channels: ["whatsapp"] })
    expect(byAddress.contact.phone).toBe("+919000000001")
    expect(byAddress.talk!.whatsappUrl!.startsWith("https://wa.me/919000000001")).toBe(true)
    // By name alone, one person: their number.
    await addContact(db, me, { name: "Zoya Khan", phone: "+919000000002", source: "iphone" })
    expect((await link(me, { name: "Zoya", email: "zoya@example.com", channels: ["whatsapp"] })).contact.phone).toBe("+919000000002")
    // Two people who fit: it asks which, by name.
    await addContact(db, me, { name: "Zoya Ali", phone: "+919000000003", source: "manual" })
    await expect(link(me, { name: "Zoya", email: "zoya@example.com", channels: ["whatsapp"] })).rejects.toThrow("I know more than one Zoya (Zoya Ali, Zoya Khan). Which one do you mean?")
    // Both asked for: the email goes, and the user hears why WhatsApp didn't.
    const both = await link(me, { name: "Zoya", email: "zoya@example.com", channels: ["email", "whatsapp"] }, ist("10:01"))
    expect(both.talk!.note).toBe("No WhatsApp: I know more than one Zoya, so I didn't guess the number.")
  })

  it("a placeholder or unknown meeting id goes without the meeting, or finds the one meeting with that person", async () => {
    const me = await owner()
    expect((await link(me, { name: "Kabir", phone: "+919000000001", meetingId: "<meetingId>" })).meeting).toBeUndefined()
    expect((await link(me, { name: "Kabir", phone: "+919000000001", meetingId: "evt_nope" }, ist("10:01"))).meeting).toBeUndefined()
    // A reminder for Priya: her one meeting this week is found.
    const remind = await link(me, { name: "Priya", phone: "+919876543210", purpose: "remind", message: "Arpit is running late.", meetingId: "{{meeting_id}}" })
    expect(remind.meeting).toMatchObject({ id: "evt_design", start: "2026-10-01T16:00" })
  })

  it("a reminder about a meeting that's already over is refused with a question; moving it is still allowed", async () => {
    const me = await owner()
    clock("11:00")
    await expect(link(me, { name: "Priya", phone: "+919876543210", purpose: "remind", message: "Arpit is running late.", meetingId: "evt_standup" }, ist("11:00"))).rejects.toThrow(
      "The Daily standup was today at 10 am, so it's already over. Which meeting should I remind Priya about?",
    )
    expect(await collections(db).outboundCalls.countDocuments()).toBe(0)
    // "We missed it, can we do tomorrow?" is a real request.
    const move = await link(me, { name: "Priya", phone: "+919876543210", purpose: "reschedule", message: "Arpit missed the standup; can we redo it?", meetingId: "evt_standup" }, ist("11:00"))
    expect(move.meeting?.id).toBe("evt_standup")
  })

  it("another person's meeting is kept (the user's call), and the approval card names it so they can catch it", async () => {
    const me = await owner()
    const call = await link(me, { name: "Priya", phone: "+919876543210", purpose: "remind", message: "Arpit's mentor meeting may run over.", meetingId: "evt_mentor" })
    expect(call.meeting?.id).toBe("evt_mentor")
    const p = await propose(db, await fresh(me), { source: "call", sourceLabel: "Talk", tool: "call_contact", input: { name: "Priya", phone: "+919876543210", purpose: "remind", message: "Arpit's mentor meeting may run over.", meetingId: "evt_mentor" }, notify: false })
    expect(p.summary).toContain('about "1:1 with Rahul (mentor)" (2026-10-02 11:00)')
  })

  it("a surname against a first-name-only contact, and the other way round", async () => {
    const me = await owner()
    await addContact(db, me, { name: "Ishaan", phone: "+919000000011", source: "iphone" })
    expect((await link(me, { name: "Ishaan Malhotra", channels: ["whatsapp"] })).contact.phone).toBe("+919000000011")
    await addContact(db, me, { name: "Tara Singh", phone: "+919000000012", source: "iphone" })
    expect((await link(me, { name: "Tara", channels: ["whatsapp"] })).contact.phone).toBe("+919000000012")
    // The surname decides between two of the same first name.
    await addContact(db, me, { name: "Tara Bose", phone: "+919000000013", source: "manual" })
    expect((await link(me, { name: "Tara Bose", channels: ["whatsapp"] }, ist("10:01"))).contact.phone).toBe("+919000000013")
  })

  it("two contacts with the same first name: no guessing, by name", async () => {
    const me = await owner()
    await addContact(db, me, { name: "Rohan Gupta", phone: "+919000000021", source: "iphone" })
    await addContact(db, me, { name: "Rohan Mehra", phone: "+919000000022", source: "iphone" })
    await expect(link(me, { name: "Rohan" })).rejects.toThrow("I know more than one Rohan (Rohan Gupta, Rohan Mehra). Which one do you mean?")
  })

  it("all of it is caught when the model asks, before the user approves anything; the card shows what will be used", async () => {
    const me = await owner()
    const ask = (input: Record<string, unknown>) => propose(db, me, { source: "call", sourceLabel: "Talk", tool: "call_contact", input: { purpose: "message", message: "Arpit wanted to check in.", ...input }, notify: false })
    await expect(ask({ name: "Kabir" })).rejects.toThrow("I don't have an email address or a phone number for Kabir. Tell me one of them.")
    // The standup (10:00-10:15) can be reminded about at 10:00, not at 11:00.
    expect((await ask({ name: "Priya", phone: "+919876543210", purpose: "remind", meetingId: "evt_standup", message: "Running late." })).status).toBe("pending")
    clock("11:00")
    await expect(ask({ name: "Priya", phone: "+919876543210", purpose: "remind", meetingId: "evt_standup", message: "Running late." })).rejects.toThrow(/already over/)
    expect(await collections(db).proposals.countDocuments()).toBe(1)
    // Filled in from contacts, on the card for the user to see.
    await addContact(db, me, { name: "Kabir Mehta", phone: "+919000000001", source: "iphone" })
    const p = await ask({ name: "Kabir", channels: ["email", "whatsapp"] })
    expect(p.input).toMatchObject({ phone: "+919000000001", channels: ["whatsapp"] })
    expect(p.summary).toContain("(+919000000001)")
    expect(p.warning).toBe("No email: I don't have an address for Kabir")
    expect(mail.sent).toHaveLength(0) // nothing goes until approved
    expect(await collections(db).outboundCalls.countDocuments()).toBe(0)
    // The same check on its own (the chat's approval card uses it).
    expect(await checkReach(db, me, { name: "Kabir", purpose: "message", message: "Hi there." }, { workspace: await wsOf(me), timeZone: TZ })).toEqual({ phone: "+919000000001", channels: ["whatsapp"] })
  })
})

describe("2. where the number and the address come from", () => {
  it("a number only in the iPhone contacts", async () => {
    const me = await owner()
    await addContact(db, me, { name: "Utkarsh", phone: "+919202773152", source: "iphone" })
    const call = await link(me, { name: "Utkarsh" })
    expect(call.contact.phone).toBe("+919202773152")
    expect(call.talk!.channels).toEqual(["whatsapp"])
  })

  it("a number and an email in the Google contacts", async () => {
    const me = await owner()
    await googleContacts(me, [{ name: "Neha Kapoor", email: "neha@example.com", source: "contacts", phones: ["98111 22233"] }])
    const call = await link(me, { name: "Neha" })
    expect(call.contact).toMatchObject({ phone: "+919811122233", email: "neha@example.com" })
    expect(call.talk!.channels).toEqual(["email", "whatsapp"])
    expect(mail.sent.map((m) => m.to)).toEqual(["neha@example.com"])
  })

  it("the email from Google and the number from the iPhone, for the same person", async () => {
    const me = await owner()
    await googleContacts(me, [{ name: "Neha Kapoor", email: "neha@example.com", source: "contacts" }])
    await addContact(db, me, { name: "Neha", phone: "+919811122233", source: "iphone" })
    const call = await link(me, { name: "Neha Kapoor" })
    expect(call.contact).toMatchObject({ phone: "+919811122233", email: "neha@example.com" })
    expect(call.talk!.channels).toEqual(["email", "whatsapp"])
    // And the approval card shows both before anything is sent.
    const p = await propose(db, me, { source: "call", sourceLabel: "Talk", tool: "call_contact", input: { name: "Neha Kapoor", purpose: "message", message: "Arpit says hi." }, notify: false })
    expect(p.summary).toContain("(neha@example.com, +919811122233)")
  })
})

describe("3. time", () => {
  it("a link goes at any hour: nobody's phone rings", async () => {
    const me = await owner()
    clock("03:00")
    expect((await link(me, { name: "Kabir", phone: "+919000000001" }, ist("03:00"))).status).toBe("calling")
    clock("21:05")
    expect((await link(me, { name: "Kabir", email: "kabir@example.com" }, ist("21:05"))).status).toBe("calling")
  })

  it("opened the next morning: 'tomorrow' becomes 'today', and a meeting that moved is told as it is now", async () => {
    const me = await owner()
    clock("22:00")
    const call = await link(me, { name: "Rahul", phone: "+919123456789", purpose: "remind", message: "Arpit will bring the resume.", meetingId: "evt_mentor", mayReschedule: true }, ist("22:00"))
    expect(call.initiation!.variables.meeting).toBe("1:1 with Rahul (mentor), tomorrow at 11 am")
    const next = clock("09:00", "2026-10-02")
    const s = await startTalk(db, call.talk!.token, { signed }, next)
    expect(s.dynamicVariables).toMatchObject({ meeting: "1:1 with Rahul (mentor), today at 11 am", purpose: "remind them about the 1:1 with Rahul (mentor) today at 11 am", today: "Friday 2026-10-02, 09:00", weekday: "Friday" })
    // Moved in the calendar since: the agent hears the new time, and the call keeps it.
    await changeCalendar(me, (ws) => ws.updateEvent("evt_mentor", { start: "2026-10-02T12:00", end: "2026-10-02T12:45" }))
    const again = await startTalk(db, call.talk!.token, { signed }, ist("09:05", "2026-10-02"))
    expect(again.dynamicVariables.meeting).toBe("1:1 with Rahul (mentor), today at 12 pm")
    expect((await callOf(call._id)).meeting).toMatchObject({ start: "2026-10-02T12:00", end: "2026-10-02T12:45" })
  })

  it("the meeting is over by the time the link is opened: the agent is told so, and past offers are dropped", async () => {
    const me = await owner()
    const call = await link(me, { name: "Priya", phone: "+919876543210", purpose: "remind", message: "Arpit is running late.", meetingId: "evt_design", mayReschedule: true })
    expect(call.options.length).toBeGreaterThan(0)
    const late = clock("17:30")
    const s = await startTalk(db, call.talk!.token, { signed }, late)
    expect(s.dynamicVariables.meeting).toBe("Design review with Priya, today at 4 pm (already over)")
    expect(call.options.some((o) => o.start.startsWith("2026-10-01"))).toBe(true)
    expect(s.dynamicVariables.options).not.toContain("today at")
  })

  it("check_time: past, clash, off-hours, garbage and free, each said plainly", async () => {
    const me = await owner()
    const call = await link(me, { name: "Priya", phone: "+919876543210", purpose: "remind", message: "Arpit is running late.", meetingId: "evt_design", mayReschedule: true })
    const check = async (date: string, time: string) => toolCheckTime(db, { call_id: await refOf(call._id), date, time })
    expect(await check("2026-10-01", "09:00")).toEqual({ free: false, say: "That time has already passed. Ask for a time later than now." })
    expect((await callOf(call._id)).outcome).toBeUndefined() // a passed time is never kept
    const clash = await check("2026-10-02", "11:00")
    expect(clash.free).toBe(false)
    expect(clash.say).toMatch(/^Friday 2 October at 11 am clashes with something in the calendar\./)
    expect((await check("2026-10-02", "22:00")).say).toMatch(/^Friday 2 October at 10 pm is outside working hours\./)
    expect(await check("next Friday", "4ish")).toEqual({ free: false, say: "That isn't a time I can check. Ask for the day and the time." })
    expect(await check("2026-10-02", "3pm")).toEqual({ free: true, say: "Friday 2 October at 3 pm looks open. Say the day and time back to them, and that you'll confirm with Arpit and get back." })
    expect((await callOf(call._id)).outcome).toMatchObject({ proposedStart: "2026-10-02T15:00", proposedEnd: "2026-10-02T16:00", free: true })
  })

  it("a suggested time that's already passed when the talk ends: reported, never proposed", async () => {
    const me = await owner()
    // The analysis put the wrong year on it.
    const done = await priyaReports(me, { outcome: "reschedule", proposed_time: "2025-10-02 16:00" })
    expect(done.followUp).toMatchObject({ status: "none" })
    expect(done.followUp!.proposalId).toBeUndefined()
    expect(await collections(db).proposals.countDocuments()).toBe(0)
    const cb = (await callbackOf(done._id))!
    expect(cb.say).toContain("but that time has already passed, so nothing has changed.")
    expect(cb.question).toBeUndefined()
    expect(cb.proposalIds).toEqual([])
  })

  it("a time on another day keeps the meeting's length; a clashing one says so (and the user still decides)", async () => {
    const me = await owner()
    const other = await priyaReports(me, { outcome: "reschedule", proposed_time: "2026-10-03 11:00" })
    expect(await proposalOf(other.followUp!.proposalId!)).toMatchObject({ input: { eventId: "evt_design", newDate: "2026-10-03", newStartTime: "11:00" } })
    expect(other.outcome).toMatchObject({ proposedStart: "2026-10-03T11:00", proposedEnd: "2026-10-03T12:00", free: true })
    expect((await callbackOf(other._id))!.say).toBe("I spoke to Priya. They'd like to move the Design review with Priya to Saturday at 11 am. You're free then.")

    const me2 = await owner()
    const clash = await priyaReports(me2, { outcome: "reschedule", proposed_time: "2026-10-02 11:15" })
    expect((await proposalOf(clash.followUp!.proposalId!)).warning).toContain("Clashes with 1:1 with Rahul (mentor) (11:00-11:45)")
    const cb = (await callbackOf(clash._id))!
    expect(cb.say).toBe("I spoke to Priya. They'd like to move the Design review with Priya to tomorrow at 11:15 am. That clashes with something in your calendar.")
    expect(cb.question).toBe("Shall I move it to tomorrow at 11:15 am and let Priya know?")
  })
})

describe("4. the talk page", () => {
  it("a link that isn't one", async () => {
    expect(await talkFor(db, "nope")).toBeNull()
    expect(await talkFor(db, "A".repeat(22))).toBeNull()
    await expect(startTalk(db, "A".repeat(22), { signed })).rejects.toMatchObject({ message: "This link isn't valid.", status: 404 })
  })

  it("expired: before the sweep and after it (never 'All done' for a talk that didn't happen)", async () => {
    const me = await owner()
    const call = await link(me, { name: "Kabir", phone: "+919000000001" })
    const later = clock("10:01", "2026-10-02")
    expect((await talkFor(db, call.talk!.token, later))!.state).toBe("expired")
    await expect(startTalk(db, call.talk!.token, { signed }, later)).rejects.toMatchObject({ message: "This link has expired.", status: 410 })
    expect((await checkCall(db, await callOf(call._id), later)).status).toBe("no_answer")
    expect((await talkFor(db, call.talk!.token, later))!.state).toBe("expired")
    await expect(startTalk(db, call.talk!.token, { signed }, later)).rejects.toThrow("This link has expired.")
  })

  it("opened in two tabs: the second waits while the first is live, and a race never swaps the conversation", async () => {
    const me = await owner()
    const call = await link(me, { name: "Kabir", phone: "+919000000001" })
    const token = call.talk!.token
    // Both tabs ask before either connects; the first to connect is the one followed.
    await startTalk(db, token, { signed }, ist("10:05"))
    await startTalk(db, token, { signed }, ist("10:05"))
    expect(await talkStarted(db, token, "conv_tabaaaaaa1")).toBe(true)
    expect(await talkStarted(db, token, "conv_tabbbbbbb2")).toBe(false)
    expect((await callOf(call._id)).conversationId).toBe("conv_tabaaaaaa1")
    expect(await talkStarted(db, token, "conv_tabaaaaaa1")).toBe(true) // the same one again is fine
    // A third tab while the first is talking.
    await expect(startTalk(db, token, { signed, conversation: async () => ({ conversation_id: "conv_tabaaaaaa1", status: "in-progress" }) }, ist("10:06"))).rejects.toMatchObject({ status: 409, message: "You're already talking to Vaani in another window." })
  })

  it("dropped before anyone spoke: the link opens again", async () => {
    const me = await owner()
    const call = await link(me, { name: "Kabir", phone: "+919000000001" })
    await open(call, "conv_dropped01")
    provider.getConversation.mockResolvedValueOnce({ conversation_id: "conv_dropped01", status: "done", transcript: [{ role: "agent", message: "Hi, this is Vaani.", time_in_call_secs: 0 }] })
    const after = await checkCall(db, await callOf(call._id), ist("10:07"))
    expect(after.status).toBe("calling")
    expect(after.conversationId).toBeUndefined()
    expect((await talkFor(db, call.talk!.token, ist("10:08")))!.state).toBe("open")
    await open(call, "conv_dropped02", ist("10:08"))
    expect((await callOf(call._id)).talk!.starts).toBe(2)
  })

  it("dropped after they spoke, with no report: the analysis settles it (a reschedule still becomes a change)", async () => {
    const me = await owner()
    const call = await link(me, { name: "Priya", phone: "+919876543210", purpose: "remind", message: "Arpit is running late.", meetingId: "evt_design", mayReschedule: true })
    await open(call, "conv_spoke0001")
    provider.getConversation.mockResolvedValueOnce(talked("conv_spoke0001", { analysis: analysis("reschedule", { proposed_time: "2026-10-02 16:00" }) }))
    const done = await checkCall(db, await callOf(call._id), ist("10:20"))
    expect(done.status).toBe("done")
    expect(done.followUp?.status).toBe("waiting")
    expect((await callbackOf(call._id))!.question).toBe("Shall I move it to tomorrow at 4 pm and let Priya know?")
  })

  it("a conversation that failed half-way keeps what was settled, and says so when nothing was", async () => {
    const me = await owner()
    const a = await link(me, { name: "Kabir", phone: "+919000000001" })
    await open(a, "conv_failedok01")
    await finish(a._id, talked("conv_failedok01", { status: "failed", analysis: analysis("agreed", { notes: "He'll be there." }) }))
    expect((await callbackOf(a._id))!.say).toBe("I spoke to Kabir. They've got the message. He'll be there.")
    const b = await link(me, { name: "Zoya", phone: "+919000000002" })
    await open(b, "conv_failednone1")
    await finish(b._id, talked("conv_failednone1", { status: "failed" }))
    expect((await callbackOf(b._id))!.say).toBe("Zoya opened my link, but the connection dropped before we could really talk. Want me to send it again?")
  })

  it("no analysis at all: an honest call-back, not a bare 'I spoke to them'", async () => {
    const me = await owner()
    const call = await link(me, { name: "Kabir", phone: "+919000000001" })
    await open(call, "conv_noanalysis")
    const done = await finish(call._id, talked("conv_noanalysis"))
    expect(done!.outcome).toEqual({ kind: "unknown" })
    expect((await callbackOf(call._id))!.say).toBe("I spoke to Kabir. I couldn't make out how it ended; what they said is in the app.")
  })

  it("report_outcome twice: the last word wins, and an old time doesn't hang on", async () => {
    const me = await owner()
    const call = await link(me, { name: "Priya", phone: "+919876543210", purpose: "remind", message: "Arpit is running late.", meetingId: "evt_design", mayReschedule: true })
    await open(call, "conv_twice00001")
    await toolCheckTime(db, { call_id: await refOf(call._id), date: "2026-10-02", time: "15:00" })
    await toolReportOutcome(db, { call_id: await refOf(call._id), outcome: "reschedule", proposed_time: "2026-10-02 15:00" })
    expect((await callOf(call._id)).outcome).toMatchObject({ kind: "reschedule", proposedStart: "2026-10-02T15:00", free: true })
    await toolReportOutcome(db, { call_id: await refOf(call._id), outcome: "reschedule", proposed_time: "2026-10-02 17:30" })
    expect((await callOf(call._id)).outcome).toEqual({ kind: "reschedule", proposedStart: "2026-10-02T17:30", proposedEnd: "2026-10-02T18:30" }) // not "free": that was another time
    await toolReportOutcome(db, { call_id: await refOf(call._id), outcome: "agreed", notes: "Actually 4 is fine." })
    expect((await callOf(call._id)).outcome).toEqual({ kind: "agreed", notes: "Actually 4 is fine." })
    const done = await finish(call._id, talked("conv_twice00001", { analysis: analysis("reschedule", { proposed_time: "2026-10-02 15:00" }) }))
    expect(done!.outcome?.kind).toBe("agreed") // what she reported beats the analysis
    expect(await collections(db).proposals.countDocuments()).toBe(0)
  })

  it("a report after the talk ended is refused, and changes nothing", async () => {
    const me = await owner()
    const call = await link(me, { name: "Kabir", phone: "+919000000001" })
    await open(call, "conv_lateport01")
    await finish(call._id, talked("conv_lateport01", { analysis: analysis("agreed") }))
    await expect(toolReportOutcome(db, { call_id: await refOf(call._id), outcome: "declined" })).rejects.toThrow("That call is over.")
    await expect(toolCheckTime(db, { call_id: await refOf(call._id), date: "2026-10-02", time: "15:00" })).rejects.toThrow("That call is over.")
    expect((await callOf(call._id)).outcome?.kind).toBe("agreed")
  })

  it("a link can be started only so many times", async () => {
    const me = await owner()
    const call = await link(me, { name: "Kabir", phone: "+919000000001" })
    for (let i = 0; i < 6; i++) await startTalk(db, call.talk!.token, { signed }, ist("10:05"))
    await expect(startTalk(db, call.talk!.token, { signed }, ist("10:06"))).rejects.toMatchObject({ status: 429, message: "This link has been used too many times." })
  })
})

describe("5. what came of it", () => {
  it("agreed, declined (with notes), call back later, unknown: each told plainly", async () => {
    const me = await owner()
    const say = async (report: { outcome: string; notes?: string }) => (await callbackOf((await priyaReports(await owner(), report))._id))!
    expect(await say({ outcome: "agreed" })).toEqual({ callId: expect.any(String), say: "I spoke to Priya. They're all set for it.", proposalIds: [] })
    expect((await say({ outcome: "declined", notes: "She's travelling" })).say).toBe("I spoke to Priya. They can't make the Design review with Priya. She's travelling. Want me to find another time?")
    expect((await say({ outcome: "callback_later" })).say).toBe("Priya opened my link but couldn't talk just now. They asked to talk later. Want me to send it again later?")
    expect((await say({ outcome: "nonsense" })).say).toBe("I spoke to Priya. I couldn't make out how it ended; what they said is in the app.")
    // Declined with no meeting involved: not "can't make it".
    const q = await link(me, { name: "Kabir", phone: "+919000000001", purpose: "ask", message: "Can you send the deck by Friday?" })
    await open(q, "conv_declined01")
    await toolReportOutcome(db, { call_id: await refOf(q._id), outcome: "declined", notes: "Not before Monday" })
    await finish(q._id, talked("conv_declined01"))
    expect((await callbackOf(q._id))!.say).toBe("I spoke to Kabir. They said no. Not before Monday.")
  })

  it("a reschedule with the meeting: a change to approve, and one question", async () => {
    const me = await owner()
    const done = await priyaReports(me, { outcome: "reschedule", proposed_time: "2026-10-02 16:00" })
    const cb = (await callbackOf(done._id))!
    expect(cb).toMatchObject({ say: "I spoke to Priya. They'd like to move the Design review with Priya to tomorrow at 4 pm. You're free then.", question: "Shall I move it to tomorrow at 4 pm and let Priya know?", proposalIds: [done.followUp!.proposalId] })
    expect(pushes.sent.filter((p) => p.tag === "outbound-call").map((p) => p.title)).toEqual(["Priya suggested another time"])
  })

  it("a reschedule with no meeting attached: the one meeting with them this week is found", async () => {
    const me = await owner()
    const call = await link(me, { name: "Priya", phone: "+919876543210", purpose: "ask", message: "Does Friday still work?" })
    expect(call.meeting).toBeUndefined()
    await open(call, "conv_findone001")
    await toolReportOutcome(db, { call_id: await refOf(call._id), outcome: "reschedule", proposed_time: "2026-10-02 16:00" })
    const done = await finish(call._id, talked("conv_findone001"))
    expect(done!.meeting?.id).toBe("evt_design")
    expect((await proposalOf(done!.followUp!.proposalId!)).input).toMatchObject({ eventId: "evt_design", newDate: "2026-10-02", newStartTime: "16:00" })
    expect((await callbackOf(call._id))!.question).toBe("Shall I move it to tomorrow at 4 pm and let Priya know?")
  })

  it("a reschedule when two meetings with them could be meant: the time is told, nothing is asked that a yes couldn't do", async () => {
    const me = await owner()
    await changeCalendar(me, (ws) => ws.createEvent({ title: "Sync with Priya", start: "2026-10-02T15:00", end: "2026-10-02T15:30" }))
    const call = await link(me, { name: "Priya", phone: "+919876543210", purpose: "ask", message: "Does Friday still work?" })
    await open(call, "conv_findtwo001")
    await toolReportOutcome(db, { call_id: await refOf(call._id), outcome: "reschedule", proposed_time: "2026-10-02 16:00" })
    const done = await finish(call._id, talked("conv_findtwo001"))
    expect(done!.meeting).toBeUndefined()
    expect(done!.followUp).toMatchObject({ status: "none" })
    expect(await collections(db).proposals.countDocuments()).toBe(0)
    const cb = (await callbackOf(call._id))!
    expect(cb.say).toBe("I spoke to Priya. They'd like to move a meeting with you to tomorrow at 4 pm, but I couldn't tell which one, so nothing has changed. Tell me which meeting and I'll set it up for you to approve.")
    expect(cb.question).toBeUndefined()
    expect(pushes.sent.filter((p) => p.tag === "outbound-call").map((p) => p.title)).toEqual(["Talked to Priya"])
  })

  it("a reschedule whose meeting was deleted meanwhile: no question a yes couldn't act on", async () => {
    const me = await owner()
    const call = await link(me, { name: "Priya", phone: "+919876543210", purpose: "remind", message: "Arpit is running late.", meetingId: "evt_design", mayReschedule: true })
    await changeCalendar(me, (ws) => ws.deleteEvent("evt_design"))
    await open(call, "conv_deleted001")
    await toolReportOutcome(db, { call_id: await refOf(call._id), outcome: "reschedule", proposed_time: "2026-10-02 16:00" })
    await finish(call._id, talked("conv_deleted001"))
    const cb = (await callbackOf(call._id))!
    expect(cb.question).toBeUndefined()
    expect(cb.proposalIds).toEqual([])
    expect(cb.say).toContain("it's no longer in your calendar, so nothing has changed. Want me to set it up again at that time?")
  })
})

describe("6. the user decides", () => {
  it("yes on the call-back: the meeting moves (same length) and the contact is emailed, once", async () => {
    const me = await owner()
    const done = await priyaReports(me, { outcome: "reschedule", proposed_time: "2026-10-02 16:00" }, { email: "priya@acme.example" })
    mail.sent.splice(0)
    const cb = (await callbackOf(done._id))!
    const yes = await confirmOnCall(db, await fresh(me), cb.proposalIds, true)
    expect(yes.say).toBe("Done. I've emailed Priya to confirm.")
    expect(await eventOf(me, "evt_design")).toMatchObject({ start: "2026-10-02T16:00", end: "2026-10-02T17:00" })
    expect(mail.sent).toHaveLength(1)
    expect(mail.sent[0]).toMatchObject({ to: "priya@acme.example", subject: "Design review with Priya: moved to Friday 2 October at 4 pm" })
    expect(mail.sent[0].body).toContain("As we discussed, Arpit is fine with Friday 2 October at 4 pm")
    expect(mail.sent[0].body).not.toContain("phone")
    expect((await callOf(done._id)).followUp).toMatchObject({ status: "told", toldBy: "email" })
    // Approving again (a double tap, the web after the call): nothing more happens.
    const twice = await approveProposal(db, await fresh(me), cb.proposalIds[0])
    expect(twice.status).toBe("approved")
    await confirmOnCall(db, await fresh(me), cb.proposalIds, true)
    expect(mail.sent).toHaveLength(1)
    expect(await collections(db).actions.countDocuments({ tool: "update_event" })).toBe(1)
  })

  it("approved in the app with only a number: a WhatsApp message is ready for the user to send", async () => {
    const me = await owner()
    const done = await priyaReports(me, { outcome: "reschedule", proposed_time: "2026-10-02 16:00" }, { channels: ["whatsapp"] })
    expect(done.contact.email).toBeUndefined()
    const approved = await approveProposal(db, await fresh(me), done.followUp!.proposalId!)
    expect(approved.followUp).toBe("A WhatsApp message for Priya is ready on screen: tap Send to let them know.")
    const f = (await callOf(done._id)).followUp!
    expect(f).toMatchObject({ status: "told", toldBy: "whatsapp" })
    expect(f.whatsappUrl!.startsWith("https://wa.me/919876543210?text=")).toBe(true)
    expect(decodeURIComponent(f.whatsappUrl!.split("text=")[1])).toContain("Arpit is fine with Friday 2 October at 4 pm, so the Design review with Priya is moved to then.")
    expect(await eventOf(me, "evt_design")).toMatchObject({ start: "2026-10-02T16:00", end: "2026-10-02T17:00" })
  })

  it("the email confirming fails and there's no number: the user is told plainly the contact doesn't know", async () => {
    const me = await owner()
    const call = await link(me, { name: "Meera", email: "meera@example.com", purpose: "reschedule", message: "Can the design review move?", meetingId: "evt_design" })
    await open(call, "conv_meeraconf1")
    await toolReportOutcome(db, { call_id: await refOf(call._id), outcome: "reschedule", proposed_time: "2026-10-02 16:00" })
    const done = await finish(call._id, talked("conv_meeraconf1"))
    mail.fail = true
    const approved = await approveProposal(db, await fresh(me), done!.followUp!.proposalId!)
    expect(approved.followUp).toBe("The meeting is moved, but my email to Meera didn't go through, so they don't know yet. You might want to tell them yourself.")
    expect((await callOf(call._id)).followUp?.status).toBe("approved")
  })

  it("no on the call-back: nothing moves, nobody is told, and the user hears that", async () => {
    const me = await owner()
    const done = await priyaReports(me, { outcome: "reschedule", proposed_time: "2026-10-02 16:00" }, { email: "priya@acme.example" })
    mail.sent.splice(0)
    const no = await confirmOnCall(db, await fresh(me), [done.followUp!.proposalId!], false)
    expect(no.say).toBe("Okay, I won't. Priya hasn't been told; tell me what to say to them.")
    expect(await eventOf(me, "evt_design")).toMatchObject({ start: "2026-10-01T16:00" })
    expect(mail.sent).toHaveLength(0)
    expect((await callOf(done._id)).followUp?.status).toBe("rejected")
    // A late yes after the no does nothing.
    expect((await approveProposal(db, await fresh(me), done.followUp!.proposalId!)).status).toBe("rejected")
    expect((await rejectProposal(db, await fresh(me), done.followUp!.proposalId!)).status).toBe("rejected")
  })

  it("yes after the meeting was deleted: fails with a sentence, the contact isn't told", async () => {
    const me = await owner()
    const done = await priyaReports(me, { outcome: "reschedule", proposed_time: "2026-10-02 16:00" }, { email: "priya@acme.example" })
    await changeCalendar(me, (ws) => ws.deleteEvent("evt_design"))
    mail.sent.splice(0)
    const yes = await confirmOnCall(db, await fresh(me), [done.followUp!.proposalId!], true)
    expect(yes.say).toBe("That didn't go through: That event isn't in your calendar any more, so nothing was changed.")
    expect(mail.sent).toHaveLength(0)
    expect((await callOf(done._id)).followUp?.status).toBe("waiting")
  })

  it("yes after the suggested time has passed: fails with a sentence, nothing moves, the contact isn't told", async () => {
    const me = await owner()
    const done = await priyaReports(me, { outcome: "reschedule", proposed_time: "2026-10-02 16:00" }, { email: "priya@acme.example" })
    mail.sent.splice(0)
    clock("17:00", "2026-10-02")
    const yes = await confirmOnCall(db, await fresh(me), [done.followUp!.proposalId!], true)
    expect(yes.say).toBe("That didn't go through: That time has already passed.")
    await expect(approveProposal(db, await fresh(me), done.followUp!.proposalId!)).resolves.toMatchObject({ status: "failed" })
    expect(await eventOf(me, "evt_design")).toMatchObject({ start: "2026-10-01T16:00" })
    expect(mail.sent).toHaveLength(0)
  })
})

describe("7. delivered twice", () => {
  it("the webhook and the sweep finishing the same talk at once: one outcome, one change, one call-back, one notification", async () => {
    const me = await owner()
    const call = await link(me, { name: "Priya", phone: "+919876543210", purpose: "remind", message: "Arpit is running late.", meetingId: "evt_design", mayReschedule: true })
    await open(call, "conv_bothways01")
    const conv = talked("conv_bothways01", { analysis: analysis("reschedule", { proposed_time: "2026-10-02 16:00" }) })
    provider.getConversation.mockResolvedValue(conv)
    const later = clock("10:30")
    await Promise.all([finishFromWebhook(db, conv, later), syncCalls(db, { now: later }), finishFromWebhook(db, conv, later)])
    expect((await callOf(call._id)).status).toBe("done")
    expect(await collections(db).proposals.countDocuments()).toBe(1)
    expect(await collections(db).callBriefings.countDocuments({ "callback.callId": call._id })).toBe(1)
    expect(pushes.sent.filter((p) => p.tag === "outbound-call")).toHaveLength(1)
    // And once more, by each route, later on.
    expect(await finishCall(db, await callOf(call._id), conv, ist("10:40"))).toBeNull()
    expect(await finishFromWebhook(db, conv, ist("10:41"))).toBe(true)
    await checkCall(db, await callOf(call._id), ist("10:42"))
    expect(await collections(db).proposals.countDocuments()).toBe(1)
    expect(await collections(db).callBriefings.countDocuments()).toBe(1)
    expect(pushes.sent.filter((p) => p.tag === "outbound-call")).toHaveLength(1)
  })
})

describe("8. budgets and caps", () => {
  it("the per-person cap counts links by email when there's no number, and by either when there are both", async () => {
    const me = await owner()
    await link(me, { name: "Meera", email: "meera@example.com" })
    await link(me, { name: "Meera", email: "meera@example.com" }, ist("10:01"))
    await expect(link(me, { name: "Meera", email: "meera@example.com" }, ist("10:02"))).rejects.toThrow("I've already sent them a link 2 times today. Once more would be a lot.")
  })

  it("the per-person cap knows the same person by number or by address", async () => {
    const me = await owner()
    // Reached once with both, then by email only: still the same person.
    await link(me, { name: "Kabir", phone: "+919000000001", email: "kabir@example.com" })
    await link(me, { name: "Kabir", email: "kabir@example.com" }, ist("10:01"))
    await expect(link(me, { name: "Kabir", phone: "+919000000001" }, ist("10:02"))).rejects.toThrow(/already sent them a link/)
  })

  it("an attempt that failed doesn't count", async () => {
    const me = await owner()
    mail.fail = true
    await expect(link(me, { name: "Meera", email: "meera@example.com" })).rejects.toThrow("The email to Meera couldn't be sent right now.")
    expect((await collections(db).outboundCalls.findOne({}))?.status).toBe("failed")
    mail.fail = false
    await link(me, { name: "Meera", email: "meera@example.com" }, ist("10:01"))
    await link(me, { name: "Meera", email: "meera@example.com" }, ist("10:02"))
    expect(await collections(db).outboundCalls.countDocuments({ status: "calling" })).toBe(2)
  })

  it("an unopened link holds three minutes until it expires, then gives them back", async () => {
    const me = await owner()
    for (const [i, name] of ["Asha", "Bela", "Chitra", "Dev"].entries()) await link(me, { name, phone: `+91900000010${i}` }, ist(`10:0${i}`))
    expect(await monthSeconds(db, ist("10:05"))).toBe(4 * 180)
    await expect(link(me, { name: "Esha", phone: "+919000000199" }, ist("10:05"))).rejects.toThrow("This month's talk minutes are used up. They reset next month.")
    const next = clock("10:10", "2026-10-02")
    for (const c of await collections(db).outboundCalls.find({ status: "calling" }).toArray()) await checkCall(db, c, next)
    const swept = await collections(db).outboundCalls.find().toArray()
    expect(swept.map((c) => [c.status, c.durationSecs])).toEqual(Array(4).fill(["no_answer", 0]))
    expect(await monthSeconds(db, next)).toBe(0)
    expect((await link(me, { name: "Esha", phone: "+919000000199" }, next)).status).toBe("calling")
  })
})

describe("9. what's said and shown", () => {
  const base = { contact: { name: "Priya Sharma", phone: "+919876543210" }, purpose: "remind" as const, meeting: { id: "e1", title: "Design review", start: "2026-10-01T16:00", end: "2026-10-01T17:00" }, summary: undefined, provider: "link" as const }

  it("the call-back for every ending of a link reads naturally: nobody was 'called', no voicemail", () => {
    const endings = [
      callbackFor({ ...base, status: "no_answer", outcome: { kind: "no_answer" } }, "2026-10-01"),
      callbackFor({ ...base, status: "failed", outcome: { kind: "unknown" } }, "2026-10-01"),
      callbackFor({ ...base, status: "done", outcome: { kind: "agreed" } }, "2026-10-01"),
      callbackFor({ ...base, status: "done", outcome: { kind: "declined" } }, "2026-10-01"),
      callbackFor({ ...base, status: "done", outcome: { kind: "callback_later" } }, "2026-10-01"),
      callbackFor({ ...base, status: "done", outcome: { kind: "unknown" } }, "2026-10-01"),
      callbackFor({ ...base, status: "done", outcome: { kind: "reschedule", proposedStart: "2026-10-02T16:00", free: true } }, "2026-10-01"),
      callbackFor({ ...base, status: "done", outcome: { kind: "reschedule" } }, "2026-10-01"),
      callbackFor({ ...base, status: "done", outcome: { kind: "reschedule", proposedStart: "2026-10-02T22:00" } }, "2026-10-01"),
    ]
    for (const e of endings) {
      expect(e.say).not.toMatch(/\bcall(ed)?\b|voicemail|pick(ed)? up|didn't connect/i)
      expect(e.say).toMatch(/^[A-Z].*[.?]$/)
    }
    expect(endings[0].say).toBe("I sent Priya a link to talk to me, but they haven't opened it. Want me to send it again?")
    expect(endings[7].say).toBe("I spoke to Priya. They'd like to move the Design review, but we didn't settle on a time.")
    expect(endings[8].say).toBe("I spoke to Priya. They'd like to move the Design review to tomorrow at 10 pm. That's outside working hours.")
  })

  it("approving the link says what went: email only, WhatsApp only, both, and what didn't", async () => {
    const me = await owner()
    const approve = async (input: Record<string, unknown>) => {
      const p = await propose(db, me, { source: "call", sourceLabel: "Talk", tool: "call_contact", input: { purpose: "message", message: "Arpit wanted to check in.", ...input }, notify: false })
      return (await confirmOnCall(db, await fresh(me), [p._id], true)).say
    }
    expect(await approve({ name: "Meera Iyer", email: "meera@example.com" })).toBe("Done. I've emailed Meera a link to talk to me. I'll let you know how it goes.")
    expect(await approve({ name: "Kabir", phone: "+919000000001" })).toBe("Done. The WhatsApp message for Kabir is on screen: tap Send. I'll let you know how it goes.")
    expect(await approve({ name: "Zoya", phone: "+919000000002", email: "zoya@example.com" })).toBe("Done. I've emailed Zoya a link to talk to me, and the WhatsApp message is on screen for you to send. I'll let you know how it goes.")
    mail.fail = true
    expect(await approve({ name: "Tara", phone: "+919000000003", email: "tara@example.com" })).toBe("Done. The WhatsApp message for Tara is on screen: tap Send. The email to Tara didn't go through, so it's WhatsApp only. I'll let you know how it goes.")
    // Nothing possible: it never reaches the card.
    await expect(approve({ name: "Nobody" })).rejects.toThrow(/don't have an email address or a phone number for Nobody/)
  })

  it("the screen never shows a provider's error, and shows the WhatsApp link only while it can be used", async () => {
    const me = await owner()
    const call = await link(me, { name: "Kabir", phone: "+919000000001" })
    expect(publicCall(call).whatsappUrl).toBe(call.talk!.whatsappUrl)
    expect(publicCall(call).via).toBe("link")
    await collections(db).outboundCalls.updateOne({ _id: call._id }, { $set: { error: "ContentSid Required (21656)" } })
    expect(publicCall(await callOf(call._id)).error).toBe("It didn't go through.")
    // Expired, before the sweep has caught up: no longer offered.
    clock("10:01", "2026-10-02")
    expect(publicCall(await callOf(call._id)).whatsappUrl).toBeNull()
    // Used: not offered either.
    clock("10:00")
    const used = await link(me, { name: "Zoya", phone: "+919000000002" })
    await open(used, "conv_usedlink01")
    await finish(used._id, talked("conv_usedlink01", { analysis: analysis("agreed") }))
    expect(publicCall(await callOf(used._id)).whatsappUrl).toBeNull()
    expect(publicCall(await callOf(used._id)).error).toBeNull()
  })
})

describe("10. production gaps", () => {
  it("the webhook for a talk dropped before anyone spoke leaves the link open (like the sweep does)", async () => {
    const me = await owner()
    const call = await link(me, { name: "Kabir", phone: "+919000000001" })
    await open(call, "conv_hookdrop01")
    const dropped: Conversation = { conversation_id: "conv_hookdrop01", status: "done", transcript: [{ role: "agent", message: "Hi, this is Vaani.", time_in_call_secs: 0 }], metadata: { call_duration_secs: 3 } }
    expect(await finishFromWebhook(db, dropped, ist("10:06"))).toBe(true)
    const after = await callOf(call._id)
    expect(after.status).toBe("calling")
    expect(after.conversationId).toBeUndefined()
    expect((await talkFor(db, call.talk!.token, ist("10:07")))!.state).toBe("open")
    expect(pushes.sent.filter((p) => p.tag === "outbound-call")).toHaveLength(0)
    // They open it again and talk: that one settles it.
    await open(call, "conv_hookdrop02", ist("10:10"))
    expect(await finishFromWebhook(db, talked("conv_hookdrop02", { analysis: analysis("agreed") }), ist("10:15"))).toBe(true)
    expect((await callOf(call._id)).status).toBe("done")
    // A late replay of the first, dropped one changes nothing.
    expect(await finishFromWebhook(db, dropped, ist("10:16"))).toBe(false)
    expect((await callOf(call._id)).outcome?.kind).toBe("agreed")
  })

  it("a link reopened hours after it was first opened isn't cut off mid-conversation by the sweep", async () => {
    const me = await owner()
    const call = await link(me, { name: "Kabir", phone: "+919000000001" })
    await open(call, "conv_firstopen1", ist("10:05"))
    provider.getConversation.mockResolvedValueOnce({ conversation_id: "conv_firstopen1", status: "done", transcript: [] })
    await checkCall(db, await callOf(call._id), ist("10:07"))
    // Back at 13:00, talking for a minute when the sweep looks.
    await open(call, "conv_laterone01", ist("13:00"))
    provider.getConversation.mockResolvedValue({ conversation_id: "conv_laterone01", status: "in-progress", transcript: [{ role: "user", message: "Hi", time_in_call_secs: 2 }] })
    const during = await checkCall(db, await callOf(call._id), ist("13:01"))
    expect(during.status).toBe("calling")
    await toolReportOutcome(db, { call_id: await refOf(call._id), outcome: "agreed" })
    // Still stuck "in progress" long after any talk could last: then it's settled.
    const stuck = await checkCall(db, await callOf(call._id), ist("13:20"))
    expect(stuck.status).not.toBe("calling")
  })

  it("a crash right after the finish was claimed: the next sweep still makes the call-back, the change and the notification, once", async () => {
    const me = await owner()
    const call = await link(me, { name: "Priya", phone: "+919876543210", purpose: "remind", message: "Arpit is running late.", meetingId: "evt_design", mayReschedule: true })
    await open(call, "conv_crashed001")
    await toolReportOutcome(db, { call_id: await refOf(call._id), outcome: "reschedule", proposed_time: "2026-10-02 16:00" })
    const conv = talked("conv_crashed001")
    // The database fails on the first write after the claim (the call-back), as if the function died there.
    const proto = Object.getPrototypeOf(collections(db).callBriefings) as { insertOne: (...a: unknown[]) => Promise<unknown> }
    const original = proto.insertOne
    let failed = false
    const insert = vi.spyOn(proto, "insertOne").mockImplementation(function (this: { collectionName: string }, ...args: unknown[]) {
      if (!failed && this.collectionName === "call_briefings") {
        failed = true
        return Promise.reject(new Error("connection reset"))
      }
      return original.apply(this, args)
    })
    await expect(finishCall(db, await callOf(call._id), conv, ist("10:30"))).rejects.toThrow("connection reset")
    insert.mockRestore()
    expect((await callOf(call._id)).status).toBe("done")
    expect(await callbackOf(call._id)).toBeUndefined()
    // Two sweeps a minute later (overlapping schedulers): finished once.
    await Promise.all([syncCalls(db, { now: ist("10:32") }), syncCalls(db, { now: ist("10:32") })])
    expect((await callbackOf(call._id))!.question).toBe("Shall I move it to tomorrow at 4 pm and let Priya know?")
    expect(await collections(db).proposals.countDocuments()).toBe(1)
    expect(await collections(db).callBriefings.countDocuments({ "callback.callId": call._id })).toBe(1)
    expect(pushes.sent.filter((p) => p.tag === "outbound-call")).toHaveLength(1)
    expect((await callOf(call._id)).followUp?.status).toBe("waiting")
    await syncCalls(db, { now: ist("10:40") })
    expect(await collections(db).proposals.countDocuments()).toBe(1)
    expect(pushes.sent.filter((p) => p.tag === "outbound-call")).toHaveLength(1)
  })
})

describe("11. a talk link can't be turned against the user", () => {
  it("the agent's tools act only on the signed id of that conversation: a bare or forged call id is refused", async () => {
    const me = await owner()
    const call = await link(me, { name: "Priya", phone: "+919876543210", purpose: "remind", message: "Arpit is running late.", meetingId: "evt_design", mayReschedule: true })
    await open(call, "conv_signed0001")
    await expect(toolReportOutcome(db, { call_id: call._id, outcome: "declined" })).rejects.toThrow("Unknown call.")
    await expect(toolReportOutcome(db, { call_id: `${call._id}~1~${"A".repeat(22)}`, outcome: "declined" })).rejects.toThrow("Unknown call.")
    // Another call's signature doesn't fit this one.
    const other = await link(me, { name: "Kabir", phone: "+919000000001" })
    await open(other, "conv_signed0002")
    const otherRef = await refOf(other._id)
    await expect(toolReportOutcome(db, { call_id: `${call._id}${otherRef.slice(other._id.length)}`, outcome: "declined" })).rejects.toThrow("Unknown call.")
    await toolReportOutcome(db, { call_id: await refOf(call._id), outcome: "agreed" })
    expect((await callOf(call._id)).outcome?.kind).toBe("agreed")
  })

  it("a conversation with someone else's agent is never recorded", async () => {
    const me = await owner()
    const call = await link(me, { name: "Kabir", phone: "+919000000001" })
    await startTalk(db, call.talk!.token, { signed }, ist("10:05"))
    const theirs = async (id: string) => ({ conversation_id: id, status: "in-progress" as const, agent_id: "agent_someone_else" })
    expect(await talkStarted(db, call.talk!.token, "conv_notours0001", ist("10:05"), { conversation: theirs, wait: async () => {} })).toBe(false)
    const unknown = async () => {
      throw new Error("404")
    }
    expect(await talkStarted(db, call.talk!.token, "conv_notours0002", ist("10:05"), { conversation: unknown, wait: async () => {} })).toBe(false)
    expect((await callOf(call._id)).conversationId).toBeUndefined()
    // Ours, listed a moment late: still recorded.
    let tries = 0
    const late = async (id: string) => (++tries < 2 ? Promise.reject(new Error("404")) : { conversation_id: id, status: "in-progress" as const, agent_id: "agent_1" })
    expect(await talkStarted(db, call.talk!.token, "conv_oursslow001", ist("10:05"), { conversation: late, wait: async () => {} })).toBe(true)
  })

  it("check_time looks at most two weeks ahead and only a few times per conversation", async () => {
    const me = await owner()
    const call = await link(me, { name: "Priya", phone: "+919876543210", purpose: "remind", message: "Arpit is running late.", meetingId: "evt_design", mayReschedule: true })
    await open(call, "conv_checks00001")
    const ref = await refOf(call._id)
    expect((await toolCheckTime(db, { call_id: ref, date: "2026-11-30", time: "15:00" })).say).toMatch(/too far ahead/)
    for (let i = 0; i < 8; i++) expect((await toolCheckTime(db, { call_id: ref, date: "2026-10-02", time: "15:00" })).free).toBe(true)
    expect(await toolCheckTime(db, { call_id: ref, date: "2026-10-02", time: "15:00" })).toEqual({ free: false, say: "Say you'll check with them and get back about the time." })
  })
})

describe("12. the Utkarsh conversation: sent just after midnight, asking for a time", () => {
  // Thursday night became Friday: "today" is Fri 2 Oct, the meeting is at 10 am, Arpit wants Sat 3 Oct 12 pm.
  async function utkarshMeeting(s: SessionDoc) {
    let id = ""
    await changeCalendar(s, async (ws) => (id = (await ws.createEvent({ title: "Meeting with Utkarsh", start: "2026-10-02T10:00", end: "2026-10-02T11:00", attendees: ["utkarsh@example.com"] })).id))
    return id
  }
  const ask = (meetingId: string, extra: Partial<CallInput> = {}): Partial<CallInput> & { name: string } => ({
    name: "Utkarsh",
    email: "utkarsh@example.com",
    channels: ["email"],
    purpose: "reschedule",
    message: "Arpit would like to move the meeting to Saturday 3 October at 12 pm, if that works.",
    meetingId,
    mayReschedule: true,
    wantedTime: "2026-10-03 12:00",
    ...extra,
  })

  it("the agent hears Arpit's time first, his first name, and the weekday; the script names days", async () => {
    const me = await owner()
    const meetingId = await utkarshMeeting(me)
    const now = clock("00:15", "2026-10-02")
    const call = await link(me, ask(meetingId), now)
    expect(call.wanted).toEqual({ start: "2026-10-03T12:00", end: "2026-10-03T13:00" })
    expect(call.initiation!.variables).toMatchObject({
      user_name: "Arpit",
      contact_name: "Utkarsh",
      wanted: "tomorrow at 12 pm",
      purpose: "ask whether they can move the Meeting with Utkarsh today at 10 am to tomorrow at 12 pm",
      today: "Friday 2026-10-02, 00:15",
      weekday: "Friday",
    })
    // The time he asked for isn't offered again as an "other" time.
    expect(call.options.map((o) => o.start)).not.toContain("2026-10-03T12:00")
    expect(call.script.opening).toBe("Hi Utkarsh, this is Vaani, Arpit's assistant. Is this a good moment?")
    expect(call.script.ifAsked.startsWith("She asks for Saturday 3 October at 12 pm first. ")).toBe(true)
    // Read the next afternoon, the script still means the same days.
    expect(call.script.ifAsked).not.toMatch(/\b(today|tomorrow)\b/)
  })

  it("opened later, the time words follow the clock; once his time has passed it's no longer asked for", async () => {
    const me = await owner()
    const meetingId = await utkarshMeeting(me)
    const call = await link(me, ask(meetingId), clock("00:15", "2026-10-02"))
    const morning = await startTalk(db, call.talk!.token, { signed }, clock("09:00", "2026-10-02"))
    expect(morning.dynamicVariables).toMatchObject({ wanted: "tomorrow at 12 pm", weekday: "Friday", today: "Friday 2026-10-02, 09:00" })
    // Arpit asked for Friday noon; Utkarsh opens it at 12:30.
    const noon = await link(me, ask(meetingId, { wantedTime: "2026-10-02 12:00" }), clock("00:20", "2026-10-02"))
    const late = await startTalk(db, noon.talk!.token, { signed }, clock("12:30", "2026-10-02"))
    expect(late.dynamicVariables).toMatchObject({ wanted: "none", purpose: "ask whether they can move the Meeting with Utkarsh today at 10 am" })
  })

  it("a link sent before this change still opens with first names and the new variables", async () => {
    const me = await owner()
    const meetingId = await utkarshMeeting(me)
    const call = await link(me, ask(meetingId, { wantedTime: undefined }), clock("00:15", "2026-10-02"))
    const old = Object.fromEntries(Object.entries(call.initiation!.variables).filter(([k]) => k !== "wanted" && k !== "weekday"))
    await collections(db).outboundCalls.updateOne({ _id: call._id }, { $set: { "initiation.variables": { ...old, user_name: "Arpit Patel" } } })
    const s = await startTalk(db, call.talk!.token, { signed }, clock("00:20", "2026-10-02"))
    expect(s.dynamicVariables).toMatchObject({ user_name: "Arpit", wanted: "none", weekday: "Friday" })
  })

  it("a time that's passed or isn't a time is refused before anything is sent", async () => {
    const me = await owner()
    const meetingId = await utkarshMeeting(me)
    const now = clock("00:15", "2026-10-02")
    await expect(link(me, ask(meetingId, { wantedTime: "2026-10-01 12:00" }), now)).rejects.toThrow("Thursday 1 October at 12 pm has already passed. Which time do you want?")
    await expect(link(me, ask(meetingId, { wantedTime: "Saturday noon" }), now)).rejects.toThrow("I need the new time as a date and a time.")
    expect(await collections(db).outboundCalls.countDocuments()).toBe(0)
    expect(mail.sent).toHaveLength(0)
  })

  it("'tomorrow at 12' heard at 00:15 is read back with the day's name", async () => {
    const me = await owner()
    const meetingId = await utkarshMeeting(me)
    const call = await link(me, ask(meetingId, { wantedTime: undefined }), clock("00:15", "2026-10-02"))
    await open(call, "conv_utkarsh01", clock("00:16", "2026-10-02"))
    const r = await toolCheckTime(db, { call_id: await refOf(call._id), date: "2026-10-03", time: "12:00" }, clock("00:17", "2026-10-02"))
    expect(r).toEqual({ free: true, say: "Saturday 3 October at 12 pm looks open. Say the day and time back to them, and that you'll confirm with Arpit and get back." })
  })

  it("he agrees to Arpit's time: that's the change Arpit approves, and the email names the day", async () => {
    const me = await owner()
    const meetingId = await utkarshMeeting(me)
    const call = await link(me, ask(meetingId), clock("00:15", "2026-10-02"))
    mail.sent.splice(0)
    await open(call, "conv_utkarsh02", clock("00:16", "2026-10-02"))
    await toolReportOutcome(db, { call_id: await refOf(call._id), outcome: "agreed" })
    const done = (await finish(call._id, talked("conv_utkarsh02"), clock("00:19", "2026-10-02")))!
    expect(done.outcome).toMatchObject({ kind: "reschedule", proposedStart: "2026-10-03T12:00", proposedEnd: "2026-10-03T13:00" })
    expect(done.followUp).toMatchObject({ status: "waiting" })
    const p = await proposalOf(done.followUp!.proposalId!)
    expect(p).toMatchObject({ tool: "update_event", status: "pending", input: { eventId: meetingId, newDate: "2026-10-03", newStartTime: "12:00" } })
    expect((await callbackOf(call._id))!.question).toBe("Shall I move it to tomorrow at 12 pm and let Utkarsh know?")

    // Arpit approves the next afternoon: the meeting moves, and Utkarsh's email says which day.
    const approved = await approveProposal(db, await fresh(me), p._id, undefined, clock("16:28", "2026-10-02"))
    expect(approved.followUp).toBe("I've emailed Utkarsh to confirm.")
    expect(await eventOf(me, meetingId)).toMatchObject({ start: "2026-10-03T12:00", end: "2026-10-03T13:00" })
    expect(mail.sent.at(-1)).toMatchObject({ to: "utkarsh@example.com", subject: "Meeting with Utkarsh: moved to Saturday 3 October at 12 pm" })
  })

  it("agreeing with no time asked for stays 'agreed': nothing to move", async () => {
    const me = await owner()
    const meetingId = await utkarshMeeting(me)
    const call = await link(me, ask(meetingId, { wantedTime: undefined }), clock("00:15", "2026-10-02"))
    await open(call, "conv_utkarsh03", clock("00:16", "2026-10-02"))
    await toolReportOutcome(db, { call_id: await refOf(call._id), outcome: "agreed" })
    const done = (await finish(call._id, talked("conv_utkarsh03"), clock("00:19", "2026-10-02")))!
    expect(done.outcome?.kind).toBe("agreed")
    expect(done.followUp).toMatchObject({ status: "none" })
  })

  it("the summary is shown in Vaani's words, as a conversation", async () => {
    const me = await owner()
    const meetingId = await utkarshMeeting(me)
    const call = await link(me, ask(meetingId), clock("00:15", "2026-10-02"))
    await open(call, "conv_utkarsh04", clock("00:16", "2026-10-02"))
    const done = (await finish(call._id, talked("conv_utkarsh04", { analysis: analysis("reschedule", { proposed_time: "2026-10-03 12:00" }, "The agent confirmed the time using a tool before ending the call.") }), clock("00:19", "2026-10-02")))!
    expect(publicCall(done).summary).toBe("Vaani confirmed the time before ending the conversation.")
  })
})

describe("13. around the conversation: the calendar changes, time passes, the user is asleep", () => {
  const priya = (extra: Partial<CallInput> = {}): Partial<CallInput> & { name: string } => ({ name: "Priya Sharma", email: "priya@acme.example", channels: ["email"], purpose: "reschedule", message: "Arpit would like to move the Design review to Friday 2 October at 11 am.", meetingId: "evt_design", mayReschedule: true, ...extra })

  it("the card names the day asked for, warns when the user is busy then, and refuses a time that's passed", async () => {
    const me = await owner()
    const ask = (input: Partial<CallInput>) => propose(db, me, { source: "call", sourceLabel: "Talk", tool: "call_contact", input: priya(input), notify: false })
    const busy = await ask({ wantedTime: "2026-10-02 11:00" })
    expect(busy.summary).toContain("asking for Fri 2026-10-02 11:00")
    expect(busy.warning).toContain("Clashes with 1:1 with Rahul (mentor) (11:00-11:45)")
    const free = await ask({ wantedTime: "2026-10-02 15:00" })
    expect(free.warning ?? "").not.toContain("Clashes")
    await expect(ask({ wantedTime: "2026-10-01 09:00" })).rejects.toThrow("Thursday 1 October at 9 am has already passed. Which time do you want?")
    await expect(ask({ wantedTime: "soon" })).rejects.toThrow("I need the new time as a date and a time.")
    expect(await collections(db).outboundCalls.countDocuments()).toBe(0)
  })

  it("deleted before they open it: she doesn't remind, confirm or move it, and says she'll check", async () => {
    const me = await owner()
    const call = await link(me, priya({ wantedTime: "2026-10-02 15:00" }))
    await changeCalendar(me, (ws) => ws.deleteEvent("evt_design"))
    const s = await startTalk(db, call.talk!.token, { signed }, ist("10:05"))
    expect(s.dynamicVariables).toMatchObject({ meeting: "Design review with Priya (no longer in the calendar)", wanted: "none", options: "none to offer; say you'll check", reschedule_rule: expect.stringContaining("don't offer to move it") })
    expect(s.dynamicVariables.purpose).toContain("taken out of the calendar")
    expect((await callOf(call._id)).meetingGone).toBe(true)
    // Reopened after a drop: still gone, even without asking the calendar again.
    const again = await startTalk(db, call.talk!.token, { signed }, ist("10:06"))
    expect(again.dynamicVariables.meeting).toContain("no longer in the calendar")
  })

  it("deleted while they talk: what they asked for is reported, nothing is proposed", async () => {
    const me = await owner()
    const call = await link(me, priya())
    await open(call, "conv_gone00001")
    await toolReportOutcome(db, { call_id: await refOf(call._id), outcome: "reschedule", proposed_time: "2026-10-02 15:00" })
    await changeCalendar(me, (ws) => ws.deleteEvent("evt_design"))
    const done = (await finish(call._id, talked("conv_gone00001")))!
    expect(done.followUp).toMatchObject({ status: "none" })
    expect(await collections(db).proposals.countDocuments({ tool: "update_event" })).toBe(0)
    expect((await callbackOf(call._id))!.say).toBe("I spoke to Priya. They'd like to move the Design review with Priya to tomorrow at 3 pm, but it's no longer in your calendar, so nothing has changed. Want me to set it up again at that time?")
  })

  it("moved by hand to the asked-for time before they open it: she tells them it's done, not asks", async () => {
    const me = await owner()
    const call = await link(me, priya({ wantedTime: "2026-10-02 15:00" }))
    await changeCalendar(me, (ws) => ws.updateEvent("evt_design", { start: "2026-10-02T15:00", end: "2026-10-02T16:00" }))
    const s = await startTalk(db, call.talk!.token, { signed }, ist("10:05"))
    expect(s.dynamicVariables).toMatchObject({ purpose: "let them know the Design review with Priya has already been moved to tomorrow at 3 pm", wanted: "none" })
  })

  it("a change nobody can say yes to any more stops waiting, and says why", async () => {
    const me = await owner()
    // 1. The time passes before the user answers.
    const passed = await priyaReports(me, { outcome: "reschedule", proposed_time: "2026-10-02 16:00" })
    expect(publicCall(passed).followUp).toMatchObject({ status: "waiting" })
    clock("16:30", "2026-10-02")
    const [listed] = await listCalls(db, me)
    expect(listed.followUp).toMatchObject({ status: "expired", note: "That time has passed, so nothing was moved." })
    expect((await callOf(passed._id)).followUp?.status).toBe("expired") // kept, so every app agrees
  })

  it("approving fails (the meeting was deleted), or the request expired: not waiting any more", async () => {
    const me = await owner()
    const failed = await priyaReports(me, { outcome: "reschedule", proposed_time: "2026-10-02 16:00" })
    await changeCalendar(me, (ws) => ws.deleteEvent("evt_design"))
    await expect(approveProposal(db, await fresh(me), failed.followUp!.proposalId!, undefined, ist("10:40"))).rejects.toThrow("isn't in your calendar any more")
    expect((await listCalls(db, me, 30, ist("10:41")))[0].followUp).toMatchObject({ status: "failed", note: "That event isn't in your calendar any more, so nothing was changed." })
  })

  it("a request that expired (removed after three days) and one decided elsewhere settle too", async () => {
    const me = await owner()
    const gone = await priyaReports(me, { outcome: "reschedule", proposed_time: "2026-10-02 16:00" })
    await collections(db).proposals.deleteOne({ _id: gone.followUp!.proposalId! })
    expect((await listCalls(db, me, 30, ist("10:41")))[0].followUp).toMatchObject({ status: "expired", note: "The request expired, so nothing was moved." })
    await collections(db).outboundCalls.deleteMany({})
    const elsewhere = await priyaReports(me, { outcome: "reschedule", proposed_time: "2026-10-02 16:00" })
    // Decided in a way that didn't reach the call (the follow-up crashed half way).
    await collections(db).proposals.updateOne({ _id: elsewhere.followUp!.proposalId! }, { $set: { status: "rejected" } })
    expect((await listCalls(db, me, 30, ist("10:41")))[0].followUp).toMatchObject({ status: "rejected" })
  })

  it("the user's phone rings for a decision only in waking hours", () => {
    expect(ringable("2026-10-02T00:19")).toBe(false)
    expect(ringable("2026-10-02T07:59")).toBe(false)
    expect(ringable("2026-10-02T08:00")).toBe(true)
    expect(ringable("2026-10-02T20:59")).toBe(true)
    expect(ringable("2026-10-02T21:00")).toBe(false)
  })
})
