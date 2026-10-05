import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { DemoWorkspace } from "@/lib/workspace/demo"
import type { Conversation } from "@/lib/voice/eleven-agents"
import { addContact, afterProposalDecided, callForCaller, carrierUpdate, carrierUpdateBySid, checkCall, finishCall, finishFromWebhook, initiationData, joinAgent, listContacts, matchPhones, OutboundError, removeContact, sipDomainTwiml, startCall, startTalk, syncCalls, talkFor, talkStarted, toolCheckTime, toolKeyOk, toolReportOutcome, twimlFor, unavailableReason, voiceStatus } from "./outbound"
import { approveProposal, rejectProposal } from "./proposals"
import { briefingForCaller } from "./calls"

// A connected account in tests uses the demo sandbox as its calendar.
vi.mock("./workspace", () => ({
  buildWorkspace: (session: SessionDoc, tz?: string) => new DemoWorkspace(session.workspace, tz ?? session.timeZone),
}))
const provider = vi.hoisted(() => ({ getConversation: vi.fn<(id: string) => Promise<Conversation>>() }))
vi.mock("@/lib/voice/eleven-agents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/voice/eleven-agents")>()),
  getConversation: provider.getConversation,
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
beforeEach(async () => {
  db = client.db(`t_${crypto.randomUUID().slice(0, 8)}`)
  await ensureIndexes(db)
  await collections(db).voiceSetup.insertOne({ _id: "eleven", agentId: "agent_1", phoneNumberId: "phone_1", phoneNumber: "+14155550100", toolIds: {}, secretIds: {}, baseUrl: "https://v.example", version: 1, updatedAt: new Date() })
  const { forgetSetupCache } = await import("./outbound")
  forgetSetupCache()
  provider.getConversation.mockReset()
  // A conversation the browser reports is checked to be with our agent.
  provider.getConversation.mockImplementation(async (id: string) => ({ conversation_id: id, status: "in-progress", agent_id: "agent_1" }))
})

const TZ = "Asia/Kolkata"
const ist = (hhmm: string, date = "2026-10-01") => new Date(`${date}T${hhmm}:00+05:30`)

async function owner(): Promise<SessionDoc> {
  const s = await createSession(db, TZ, ist("09:00"))
  const session = { ...s, google: { sub: "sub1", email: "arpit@example.com", name: "Arpit Patel", refreshToken: "r", scopes: [] } } as unknown as SessionDoc
  await collections(db).sessions.updateOne({ _id: s._id }, { $set: { google: session.google } })
  return session
}
const workspaceOf = (session: SessionDoc) => new DemoWorkspace(session.workspace, TZ)
const placed: { to: string; variables: Record<string, unknown>; override?: unknown }[] = []
const place = async (p: { to: string; variables: Record<string, string | number | boolean>; override?: Record<string, unknown> }) => {
  placed.push(p)
  return { success: true, message: "ok", conversation_id: `conv_${placed.length}`, callSid: "CA1" }
}
const refusing = async () => ({ success: false, message: "Trial accounts can only call verified numbers" })

async function meetingToday(session: SessionDoc) {
  const ws = workspaceOf(session)
  const events = await ws.listEvents({ from: "2026-10-01T00:00", to: "2026-10-01T23:59" })
  const timed = events.find((e) => !e.start.endsWith("T00:00") && e.start > "2026-10-01T09:00")
  if (!timed) throw new Error("the sandbox has no timed meeting today")
  return timed
}

const conversation = (over: Partial<Conversation> = {}): Conversation => ({
  conversation_id: "conv_1",
  status: "done",
  transcript: [
    { role: "agent", message: "Hi, this is Vaani, Arpit's assistant. Is this Priya?", time_in_call_secs: 0 },
    { role: "user", message: "Yes. Could we do it tomorrow at 4 instead?", time_in_call_secs: 5 },
    { role: "agent", message: "Tomorrow at 4 looks open; I'll confirm with Arpit.", time_in_call_secs: 11 },
  ],
  metadata: { call_duration_secs: 48 },
  analysis: { transcript_summary: "Priya asked to move the meeting to tomorrow at 4 pm.", data_collection_results: { outcome: { value: "reschedule" }, proposed_time: { value: "2026-10-02 16:00" } } },
  ...over,
})

describe("who she may call", () => {
  it("is for connected accounts with a phone line", async () => {
    const demo = await createSession(db, TZ)
    expect(await unavailableReason(db, demo)).toContain("connected Google")
    const me = await owner()
    expect(await unavailableReason(db, me)).toBeNull()
    await collections(db).voiceSetup.deleteOne({ _id: "eleven" })
    const { forgetSetupCache } = await import("./outbound")
    forgetSetupCache()
    expect(await unavailableReason(db, me)).toContain("no phone line")
    expect((await voiceStatus(db, me)).available).toBe(false)
  })

  it("saves contacts with a clean number, once per number", async () => {
    const me = await owner()
    const a = await addContact(db, me, { name: "  Priya   Sharma ", phone: "98765 43210", source: "manual" })
    expect(a.phone).toBe("+919876543210")
    expect(a.name).toBe("Priya Sharma")
    const again = await addContact(db, me, { name: "Priya S", phone: "+91 98765 43210", email: "Priya@Example.com", source: "iphone" })
    expect(again._id).toBe(a._id)
    expect(again.email).toBe("priya@example.com")
    expect(await listContacts(db, me)).toHaveLength(1)
    await expect(addContact(db, me, { name: "X", phone: "123", source: "manual" })).rejects.toThrow(/country code/)
    await expect(addContact(db, me, { name: " ", phone: "+919876543210", source: "manual" })).rejects.toThrow(/name/)
    expect(await removeContact(db, me, a._id)).toBe(true)
    expect(await listContacts(db, me)).toHaveLength(0)
  })

  it("matches names across saved and Google contacts, by sound too", () => {
    const saved = [{ _id: "pc_1", sessionId: "s", name: "Priya Sharma", phone: "+919876543210", source: "manual" as const, createdAt: new Date(), expiresAt: new Date() }]
    const google = [
      { name: "Rahul Verma", email: "rahul@example.com", source: "contacts" as const, phones: ["+91 91234 56789"] },
      { name: "Priya Sharma", email: "priya@example.com", source: "contacts" as const, phones: ["98765 43210", "+91 90000 00000"] },
      { name: "Nobody", email: "", source: "contacts" as const },
    ]
    const priya = matchPhones("priya", saved, google, "+91")
    expect(priya[0]).toMatchObject({ phone: "+919876543210", via: "saved" })
    expect(priya.map((m) => m.phone)).toContain("+919000000000") // her second number, from Google
    expect(matchPhones("Rahul", saved, google, "+91")[0]).toMatchObject({ phone: "+919123456789", via: "google", email: "rahul@example.com" })
    expect(matchPhones("preeya", saved, google, "+91")[0]?.name).toBe("Priya Sharma")
    expect(matchPhones("Zed", saved, google, "+91")).toEqual([])
  })
})

describe("placing a call", () => {
  beforeEach(() => placed.splice(0))

  it("writes the call, dials, and tells the agent everything it needs", async () => {
    const me = await owner()
    await addContact(db, me, { name: "Priya Sharma", phone: "+919876543210", email: "priya@example.com", source: "manual" })
    const meeting = await meetingToday(me)
    const call = await startCall(db, me, { name: "Priya", phone: "+91 98765 43210", purpose: "remind", message: "Arpit is running fifteen minutes late.", meetingId: meeting.id, mayReschedule: true }, { workspace: workspaceOf(me), timeZone: TZ, now: ist("10:00"), place })
    expect(call.status).toBe("calling")
    expect(call.conversationId).toBe("conv_1")
    expect(call.contact).toMatchObject({ phone: "+919876543210", email: "priya@example.com" })
    expect(call.meeting?.id).toBe(meeting.id)
    expect(call.options.length).toBeGreaterThan(0)
    expect(call.script.opening).toContain("Arpit's assistant")
    const v = placed[0].variables
    expect(placed[0].to).toBe("+919876543210")
    expect(v.call_id).toBe(call._id)
    expect(v.user_name).toBe("Arpit")
    expect(v.contact_name).toBe("Priya")
    expect(String(v.meeting)).toContain(meeting.title)
    expect(String(v.purpose)).toContain("remind")
    expect(String(v.reschedule_rule)).toContain("take it")
    expect(String(v.options)).not.toBe("none")
  })

  it("passes the user's chosen voice to the line", async () => {
    const me = await owner()
    await collections(db).callSettings.insertOne({ _id: me._id, enabled: false, time: "07:00", days: [1], timeZone: TZ, webPush: false, voice: "voiceXYZ", updatedAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000) })
    await startCall(db, me, { name: "Priya", phone: "+919876543210", purpose: "message", message: "Just checking in." }, { workspace: workspaceOf(me), timeZone: TZ, now: ist("10:00"), place })
    expect(placed[0].override).toEqual({ tts: { voice_id: "voiceXYZ" } })
  })

  it("refuses the demo, late hours and bad numbers; a missing meeting doesn't stop it", async () => {
    const demo = await createSession(db, TZ)
    await expect(startCall(db, demo, { name: "P", phone: "+919876543210", purpose: "message", message: "Hello there." }, { workspace: workspaceOf(demo), timeZone: TZ, place })).rejects.toThrow(/connected Google/)
    const me = await owner()
    const ws = workspaceOf(me)
    await expect(startCall(db, me, { name: "P", phone: "+919876543210", purpose: "message", message: "Hello there." }, { workspace: ws, timeZone: TZ, now: ist("22:30"), place })).rejects.toThrow(/too late/)
    await expect(startCall(db, me, { name: "P", phone: "12", purpose: "message", message: "Hello there." }, { workspace: ws, timeZone: TZ, now: ist("10:00"), place })).rejects.toThrow(/number/)
    expect(placed).toHaveLength(0)
    expect(await collections(db).outboundCalls.countDocuments()).toBe(0)
    // A meeting that isn't there any more: the call still goes, without it.
    const gone = await startCall(db, me, { name: "P", phone: "+919876543210", purpose: "remind", message: "Hello there.", meetingId: "nope" }, { workspace: ws, timeZone: TZ, now: ist("10:00"), place })
    expect(gone.meeting).toBeUndefined()
  })

  it("keeps the line's refusal as a failed call with a sayable reason", async () => {
    const me = await owner()
    const err = await startCall(db, me, { name: "P", phone: "+919876543210", purpose: "message", message: "Hello there." }, { workspace: workspaceOf(me), timeZone: TZ, now: ist("10:00"), place: refusing }).catch((e) => e)
    expect(err).toBeInstanceOf(OutboundError)
    expect(err.message).toContain("verified")
    const [doc] = await collections(db).outboundCalls.find().toArray()
    expect(doc.status).toBe("failed")
    expect(doc.error).toContain("Trial")
  })

  it("stops at the month's minutes and the day's calls", async () => {
    const me = await owner()
    const ws = workspaceOf(me)
    const start = () => startCall(db, me, { name: "P", phone: "+919876543210", purpose: "message", message: "Hello there, this is a message." }, { workspace: ws, timeZone: TZ, now: ist("10:00"), place })
    // Two calls this month already used 12 minutes: a third (reserving 3) doesn't fit in 14.
    for (const [i, secs] of [360, 360].entries()) await collections(db).outboundCalls.insertOne({ _id: `oc_${i}${secs}${"0".repeat(8)}`, sessionId: "other", mode: "google", contact: { name: "X", phone: "+15550000000" }, purpose: "message", message: "m", mayReschedule: false, options: [], script: { opening: "", says: "", ifAsked: "" }, status: "done", timeZone: TZ, durationSecs: secs, createdAt: ist("08:00"), updatedAt: ist("08:00"), expiresAt: ist("08:00", "2026-12-01") })
    await expect(start()).rejects.toThrow(/used up/)
    await collections(db).outboundCalls.deleteMany({})
    await addContact(db, me, { name: "P", phone: "+919876543210", source: "manual" })
    await start()
    await start()
    await expect(start()).rejects.toThrow(/already called them/)
  })
})

describe("the tools she calls from the line", () => {
  beforeEach(() => placed.splice(0))

  it("checks a suggested time against the calendar", async () => {
    const me = await owner()
    const meeting = await meetingToday(me)
    const call = await startCall(db, me, { name: "Priya", phone: "+919876543210", purpose: "remind", message: "Running late.", meetingId: meeting.id, mayReschedule: true }, { workspace: workspaceOf(me), timeZone: TZ, now: ist("10:00"), place })
    // The meeting's own slot is free for itself (moving it there is a no-op), a clash elsewhere is named.
    const free = await toolCheckTime(db, { call_id: call._id, date: "2026-10-02", time: "16:00" }, ist("10:01"))
    expect(free.say).toMatch(/looks open|clashes/)
    const past = await toolCheckTime(db, { call_id: call._id, date: "2026-09-30", time: "10:00" }, ist("10:01"))
    expect(past.free).toBe(false)
    expect(past.say).toContain("passed")
    const late = await toolCheckTime(db, { call_id: call._id, date: "2026-10-02", time: "23:00" }, ist("10:01"))
    expect(late.free).toBe(false)
    expect(late.say).toContain("outside working hours")
    const junk = await toolCheckTime(db, { call_id: call._id, date: "Friday", time: "ish" }, ist("10:01"))
    expect(junk.free).toBe(false)
    await expect(toolCheckTime(db, { call_id: "oc_000000000000", date: "2026-10-02", time: "16:00" })).rejects.toThrow(/Unknown call/)
    const after = await collections(db).outboundCalls.findOne({ _id: call._id })
    expect(after?.outcome?.proposedStart).toBe("2026-10-02T23:00")
  })

  it("records what she reported, and only while the call is live", async () => {
    const me = await owner()
    const call = await startCall(db, me, { name: "Priya", phone: "+919876543210", purpose: "ask", message: "Can you make Friday?" }, { workspace: workspaceOf(me), timeZone: TZ, now: ist("10:00"), place })
    await toolReportOutcome(db, { call_id: call._id, outcome: "Declined", proposed_time: "", notes: "  She's away   that week. " })
    const doc = await collections(db).outboundCalls.findOne({ _id: call._id })
    expect(doc?.reported).toBe(true)
    expect(doc?.outcome).toEqual({ kind: "declined", notes: "She's away that week." })
    await collections(db).outboundCalls.updateOne({ _id: call._id }, { $set: { status: "done" } })
    await expect(toolReportOutcome(db, { call_id: call._id, outcome: "agreed" })).rejects.toThrow(/over/)
  })

  it("guards the tool route with the shared key", () => {
    expect(toolKeyOk("tool-secret-0123456789abcdefghijklmnop")).toBe(true)
    expect(toolKeyOk("tool-secret-0123456789abcdefghijklmno")).toBe(false)
    expect(toolKeyOk(null)).toBe(false)
    // A secret too short to be one is treated as not set.
    const before = process.env.VOICE_TOOL_SECRET
    process.env.VOICE_TOOL_SECRET = "short"
    expect(toolKeyOk("short")).toBe(false)
    process.env.VOICE_TOOL_SECRET = before
  })
})

describe("after the call", () => {
  beforeEach(() => placed.splice(0))

  it("turns a reschedule into a change to approve and a call-back that asks", async () => {
    const me = await owner()
    const meeting = await meetingToday(me)
    const call = await startCall(db, me, { name: "Priya Sharma", phone: "+919876543210", purpose: "remind", message: "Running late.", meetingId: meeting.id, mayReschedule: true }, { workspace: workspaceOf(me), timeZone: TZ, now: ist("10:00"), place })
    const done = await finishCall(db, call, conversation(), ist("10:02"))
    expect(done?.status).toBe("done")
    expect(done?.durationSecs).toBe(48)
    expect(done?.outcome).toMatchObject({ kind: "reschedule", proposedStart: "2026-10-02T16:00" })
    expect(done?.followUp?.status).toBe("waiting")
    const proposal = await collections(db).proposals.findOne({ _id: done!.followUp!.proposalId })
    expect(proposal).toMatchObject({ source: "call", tool: "update_event", status: "pending", input: { eventId: meeting.id, newDate: "2026-10-02", newStartTime: "16:00" } })
    expect(proposal?.sourceLabel).toBe("Call with Priya")
    // The call-back the phone plays: her words, then the one question, approving that proposal on a yes.
    const b = await briefingForCaller(db, me, { timeZone: TZ, date: done!.followUp!.callbackId, now: ist("10:03") })
    expect(b.callback).toMatchObject({ callId: call._id, proposalIds: [proposal!._id] })
    expect(b.callback?.say).toContain("move the")
    expect(b.callback?.question).toContain("Shall I move it to tomorrow at 4 pm and let Priya know?")
    expect(b.sections[0].text).toContain("Shall I move it")
    // Finishing twice changes nothing.
    expect(await finishCall(db, call, conversation(), ist("10:05"))).toBeNull()
    expect(await collections(db).proposals.countDocuments()).toBe(1)
  })

  it("just reports when there's nothing to decide", async () => {
    const me = await owner()
    const call = await startCall(db, me, { name: "Rahul Verma", phone: "+919123456789", purpose: "message", message: "The deck is sent." }, { workspace: workspaceOf(me), timeZone: TZ, now: ist("10:00"), place })
    await toolReportOutcome(db, { call_id: call._id, outcome: "agreed", notes: "He'll reply by tonight." })
    const done = await finishCall(db, { ...call, reported: true, outcome: { kind: "agreed", notes: "He'll reply by tonight." } }, conversation({ analysis: undefined }), ist("10:02"))
    expect(done?.followUp).toMatchObject({ status: "none" })
    expect(done?.followUp?.proposalId).toBeUndefined()
    const b = await briefingForCaller(db, me, { timeZone: TZ, date: done!.followUp!.callbackId, now: ist("10:03") })
    expect(b.callback?.question).toBeUndefined()
    expect(b.callback?.say).toBe("I spoke to Rahul. They've got the message. He'll reply by tonight.")
    expect(await collections(db).proposals.countDocuments()).toBe(0)
  })

  it("knows when nobody picked up", async () => {
    const me = await owner()
    const call = await startCall(db, me, { name: "Rahul", phone: "+919123456789", purpose: "message", message: "The deck is sent." }, { workspace: workspaceOf(me), timeZone: TZ, now: ist("10:00"), place })
    const done = await finishCall(db, call, conversation({ transcript: [{ role: "agent", message: "Hi, this is Vaani.", time_in_call_secs: 0 }], metadata: { call_duration_secs: 15 }, analysis: undefined }), ist("10:01"))
    expect(done?.status).toBe("no_answer")
    const b = await briefingForCaller(db, me, { timeZone: TZ, date: done!.followUp!.callbackId, now: ist("10:03") })
    expect(b.callback?.say).toContain("no answer")
  })

  it("on the user's yes: moves the meeting and emails the contact; on no: leaves it", async () => {
    const me = await owner()
    await addContact(db, me, { name: "Priya Sharma", phone: "+919876543210", email: "priya@example.com", source: "manual" })
    const meeting = await meetingToday(me)
    const call = await startCall(db, me, { name: "Priya Sharma", phone: "+919876543210", purpose: "remind", message: "Running late.", meetingId: meeting.id, mayReschedule: true }, { workspace: workspaceOf(me), timeZone: TZ, now: ist("10:00"), place })
    const done = await finishCall(db, call, conversation(), ist("10:02"))
    const fresh = (await collections(db).sessions.findOne({ _id: me._id }))!
    const approved = await approveProposal(db, fresh, done!.followUp!.proposalId!, undefined, ist("10:05"))
    expect(approved.status).toBe("approved")
    expect(approved.followUp).toBe("I've emailed Priya to confirm.")
    const after = await collections(db).outboundCalls.findOne({ _id: call._id })
    expect(after?.followUp).toMatchObject({ status: "told", toldBy: "email" })
    const moved = await new DemoWorkspace((await collections(db).sessions.findOne({ _id: me._id }))!.workspace, TZ).getEvent(meeting.id)
    expect(moved.start).toBe("2026-10-02T16:00")

    // A second call, declined this time (about the meeting where it is now: tomorrow).
    const call2 = await startCall(db, me, { name: "Priya Sharma", phone: "+919876543210", purpose: "remind", message: "Running late.", meetingId: meeting.id, mayReschedule: true }, { workspace: workspaceOf((await collections(db).sessions.findOne({ _id: me._id }))!), timeZone: TZ, now: ist("11:00"), place })
    const done2 = await finishCall(db, call2, conversation({ conversation_id: "conv_2", analysis: { transcript_summary: "s", data_collection_results: { outcome: { value: "reschedule" }, proposed_time: { value: "2026-10-03 11:00" } } } }), ist("11:02"))
    const rejected = await rejectProposal(db, fresh, done2!.followUp!.proposalId!)
    expect(rejected.status).toBe("rejected")
    expect(rejected.followUp).toContain("hasn't been told")
    expect((await collections(db).outboundCalls.findOne({ _id: call2._id }))?.followUp?.status).toBe("rejected")
  })

  it("on the user's yes with no email: a short confirmation call, which then reports back", async () => {
    const me = await owner()
    const meeting = await meetingToday(me)
    const call = await startCall(db, me, { name: "Priya Sharma", phone: "+919876543210", purpose: "remind", message: "Running late.", meetingId: meeting.id, mayReschedule: true }, { workspace: workspaceOf(me), timeZone: TZ, now: ist("10:00"), place })
    const done = await finishCall(db, call, conversation(), ist("10:02"))
    const proposal = (await collections(db).proposals.findOne({ _id: done!.followUp!.proposalId }))!
    // The confirmation call is placed through the real provider function; swap it for the fake by going through startCall's seam.
    const said = await afterProposalDecided(db, me, proposal, true, ist("10:05")).catch((e) => e)
    // Without a real line the call can't be placed: she says so instead of pretending.
    expect(typeof said === "string" ? said : said.message).toMatch(/calling Priya now|couldn't let Priya know/i)
  })

  it("the sweep finishes calls the line reports done, and gives up on lost ones", async () => {
    const me = await owner()
    const call = await startCall(db, me, { name: "Priya", phone: "+919876543210", purpose: "message", message: "Hello there." }, { workspace: workspaceOf(me), timeZone: TZ, now: ist("10:00"), place })
    provider.getConversation.mockResolvedValueOnce({ conversation_id: call.conversationId!, status: "in-progress", transcript: [] })
    expect(await syncCalls(db, { now: ist("10:01") })).toEqual({ checked: 1, finished: 0 })
    expect((await callForCaller(db, me, call._id, ist("10:01")))?.status).toBe("calling") // asked a moment ago: not asked again
    provider.getConversation.mockResolvedValueOnce(conversation({ conversation_id: call.conversationId!, analysis: { transcript_summary: "Done.", data_collection_results: { outcome: { value: "agreed" } } } }))
    const after = await checkCall(db, (await collections(db).outboundCalls.findOne({ _id: call._id }))!, ist("10:02"))
    expect(after.status).toBe("done")
    expect(after.outcome?.kind).toBe("agreed")

    const lost = await startCall(db, me, { name: "Priya", phone: "+919876543210", purpose: "message", message: "Hello again." }, { workspace: workspaceOf(me), timeZone: TZ, now: ist("10:10"), place })
    provider.getConversation.mockResolvedValue({ conversation_id: lost.conversationId!, status: "initiated", transcript: [] })
    expect((await checkCall(db, (await collections(db).outboundCalls.findOne({ _id: lost._id }))!, ist("10:20")))?.status).toBe("failed")
  })

  it("the webhook settles a call by its conversation id", async () => {
    const me = await owner()
    const call = await startCall(db, me, { name: "Priya", phone: "+919876543210", purpose: "message", message: "Hello there." }, { workspace: workspaceOf(me), timeZone: TZ, now: ist("10:00"), place })
    expect(await finishFromWebhook(db, conversation({ conversation_id: "conv_other" }))).toBe(false)
    expect(await finishFromWebhook(db, conversation({ conversation_id: call.conversationId! }))).toBe(true)
    expect((await collections(db).outboundCalls.findOne({ _id: call._id }))?.status).toBe("done")
  })
})

describe("dialled by us, handed over by SIP (a Twilio trial)", () => {
  const dialed: { to: string; url: string }[] = []
  const fakeDial = async (_c: unknown, p: { to: string; url: string }) => {
    dialed.push(p)
    return { sid: `CA${dialed.length}`, status: "queued" as const }
  }
  async function sipSetup() {
    await collections(db).voiceSetup.updateOne({ _id: "eleven" }, { $unset: { phoneNumberId: 1, phoneNumber: 1 }, $set: { sip: { phoneNumberId: "ph_sip", number: "+17372508034" } } })
    const { forgetSetupCache } = await import("./outbound")
    forgetSetupCache()
    process.env.TWILIO_ACCOUNT_SID = "AC1"
    process.env.TWILIO_AUTH_TOKEN = "tok"
    process.env.TWILIO_FROM_NUMBER = "+17372508034"
    process.env.VOICE_LINE = "sip"
  }
  beforeEach(() => {
    dialed.splice(0)
    placed.splice(0)
  })

  it("dials with Twilio, answers ElevenLabs with the agent's variables, and finishes like any call", async () => {
    await sipSetup()
    const me = await owner()
    const meeting = await meetingToday(me)
    const call = await startCall(db, me, { name: "Priya Sharma", phone: "+919876543210", purpose: "remind", message: "Running late.", meetingId: meeting.id, mayReschedule: true }, { workspace: workspaceOf(me), timeZone: TZ, now: ist("10:00"), place, dial: fakeDial })
    expect(call.provider).toBe("twilio_sip")
    expect(call.callSid).toBe("CA1")
    expect(call.conversationId).toBeUndefined()
    expect(dialed[0].to).toBe("+919876543210")
    expect(dialed[0].url).toMatch(new RegExp(`^https://v.example/api/voice/twiml/${call._id}\\?k=[A-Za-z0-9_-]{32}$`))
    expect(placed).toHaveLength(0)

    // They pick up: Twilio fetches the script, which hands over to the agent.
    const xml = await twimlFor(db, call._id, { CallSid: "CA1" }, ist("10:00:20"))
    expect(xml).toContain(`X-Vaani-Call=${call._id}`)
    expect(xml).toContain("sip:+17372508034@")
    expect((await collections(db).outboundCalls.findOne({ _id: call._id }))?.answeredAt).toBeTruthy()
    expect(await twimlFor(db, "oc_000000000000", {})).toContain("<Say>")

    // ElevenLabs answers the SIP leg and asks what the call is about.
    const init = await initiationData(db, { caller_id: "+17372508034", called_number: "+17372508034", conversation_id: "conv_sip1", sip_header_dynamic_variables: { sip_vaani_call: call._id } }, ist("10:00:22"))
    expect(init).toMatchObject({ type: "conversation_initiation_client_data", dynamic_variables: { call_id: call._id, contact_name: "Priya", user_name: "Arpit" } })
    expect((await collections(db).outboundCalls.findOne({ _id: call._id }))?.conversationId).toBe("conv_sip1")
    // Without the header, the one call being dialled right now is it.
    await collections(db).outboundCalls.updateOne({ _id: call._id }, { $unset: { conversationId: 1 } })
    expect((await initiationData(db, { conversation_id: "conv_sip2" }, ist("10:00:30")))?.dynamic_variables).toMatchObject({ call_id: call._id })
    expect(await initiationData(db, {}, ist("10:30"))).toBeNull() // too long ago

    // Then the usual ending, by its conversation id.
    expect(await finishFromWebhook(db, conversation({ conversation_id: "conv_sip2" }))).toBe(true)
    expect((await collections(db).outboundCalls.findOne({ _id: call._id }))?.outcome?.kind).toBe("reschedule")
  })

  it("takes Twilio's word when nobody answers", async () => {
    await sipSetup()
    const me = await owner()
    const call = await startCall(db, me, { name: "Priya", phone: "+919876543210", purpose: "message", message: "Hello there." }, { workspace: workspaceOf(me), timeZone: TZ, now: ist("10:00"), place, dial: fakeDial })
    expect(await carrierUpdateBySid(db, "CA-unknown", "no-answer")).toBe(false)
    expect(await carrierUpdateBySid(db, call.callSid!, "ringing")).toBe(true)
    expect((await collections(db).outboundCalls.findOne({ _id: call._id }))?.status).toBe("calling")
    await carrierUpdate(db, call._id, "no-answer", ist("10:01"))
    const after = await collections(db).outboundCalls.findOne({ _id: call._id })
    expect(after?.status).toBe("no_answer")
    expect(after?.followUp?.callbackId).toBeTruthy()
    // A later word changes nothing.
    await carrierUpdate(db, call._id, "completed", ist("10:02"))
    expect((await collections(db).outboundCalls.findOne({ _id: call._id }))?.status).toBe("no_answer")
  })

  it("a hang-up before the hand-over is a call that didn't happen", async () => {
    await sipSetup()
    const me = await owner()
    const call = await startCall(db, me, { name: "Priya", phone: "+919876543210", purpose: "message", message: "Hello there." }, { workspace: workspaceOf(me), timeZone: TZ, now: ist("10:00"), place, dial: fakeDial })
    await carrierUpdate(db, call._id, "completed", ist("10:01"))
    expect((await collections(db).outboundCalls.findOne({ _id: call._id }))?.status).toBe("no_answer")
  })
})

describe("dialled by us into a conference the agent joins (a Twilio trial)", () => {
  const dialed: { to: string; url: string }[] = []
  const joined: { to: string; variables: Record<string, unknown> }[] = []
  const fakeDial = async (_c: unknown, p: { to: string; url: string }) => {
    dialed.push(p)
    return { sid: `CA${dialed.length}`, status: "queued" as const }
  }
  const fakeJoin = async (p: { to: string; variables: Record<string, string | number | boolean> }) => {
    joined.push(p)
    return { success: true, message: "ok", conversation_id: `conv_conf${joined.length}` }
  }
  async function confSetup() {
    await collections(db).voiceSetup.updateOne({ _id: "eleven" }, { $unset: { phoneNumberId: 1, phoneNumber: 1 }, $set: { conf: { domain: "vaani-abc.sip.twilio.com", phoneNumberId: "ph_trunk", number: "+15550101234" } } })
    const { forgetSetupCache } = await import("./outbound")
    forgetSetupCache()
    process.env.TWILIO_ACCOUNT_SID = "AC1"
    process.env.TWILIO_AUTH_TOKEN = "tok"
    process.env.TWILIO_FROM_NUMBER = "+17372508034"
    process.env.VOICE_LINE = "conf"
  }
  beforeEach(() => {
    dialed.splice(0)
    joined.splice(0)
    placed.splice(0)
  })

  it("puts the person in a room, has the agent dial in once with the variables, and seats the agent by its header", async () => {
    await confSetup()
    const me = await owner()
    const call = await startCall(db, me, { name: "Priya Sharma", phone: "+919876543210", purpose: "message", message: "The deck is sent." }, { workspace: workspaceOf(me), timeZone: TZ, now: ist("10:00"), place, dial: fakeDial })
    expect(call.provider).toBe("twilio_conf")
    expect(dialed[0].to).toBe("+919876543210")

    // They answer: the script parks them in the room, greeting first.
    const xml = await twimlFor(db, call._id, { CallSid: "CA1" }, ist("10:00:20"))
    expect(xml).toContain("One moment, connecting you")
    expect(xml).toContain(`<Conference beep="false" waitUrl="" startConferenceOnEnter="true" endConferenceOnExit="true">vaani-${call._id}</Conference>`)

    // The agent dials in, once, carrying everything the prompt reads.
    expect(await joinAgent(db, call._id, { joinSip: fakeJoin }, ist("10:00:21"))).toBe(true)
    expect(await joinAgent(db, call._id, { joinSip: fakeJoin }, ist("10:00:22"))).toBe(false)
    expect(joined).toHaveLength(1)
    expect(joined[0].to).toBe("+15550101234")
    expect(joined[0].variables).toMatchObject({ call_id: call._id, contact_name: "Priya", user_name: "Arpit" })
    expect((await collections(db).outboundCalls.findOne({ _id: call._id }))?.conversationId).toBe("conv_conf1")

    // Twilio's SIP domain asks where to put the agent: the room, by the header, or by the only call joining now.
    expect(await sipDomainTwiml(db, { "SipHeader_X-Vaani-Call": call._id }, ist("10:00:23"))).toContain(`>vaani-${call._id}<`)
    expect(await sipDomainTwiml(db, {}, ist("10:00:24"))).toContain(`>vaani-${call._id}<`)
    expect(await sipDomainTwiml(db, {}, ist("10:30"))).toContain("<Say>")

    // And it ends like any other call, by its conversation id.
    expect(await finishFromWebhook(db, conversation({ conversation_id: "conv_conf1", analysis: { transcript_summary: "Told.", data_collection_results: { outcome: { value: "agreed" } } } }))).toBe(true)
    expect((await collections(db).outboundCalls.findOne({ _id: call._id }))?.outcome?.kind).toBe("agreed")
  })

  it("keeps the failure when the agent can't dial in", async () => {
    await confSetup()
    const me = await owner()
    const call = await startCall(db, me, { name: "Priya", phone: "+919876543210", purpose: "message", message: "Hello there." }, { workspace: workspaceOf(me), timeZone: TZ, now: ist("10:00"), place, dial: fakeDial })
    await twimlFor(db, call._id, {}, ist("10:00:20"))
    expect(await joinAgent(db, call._id, { joinSip: async () => ({ success: false, message: "No route" }) }, ist("10:00:21"))).toBe(false)
    expect((await collections(db).outboundCalls.findOne({ _id: call._id }))?.error).toContain("No route")
  })
})

describe("dialled by us, streamed to the agent (a Twilio trial)", () => {
  const dialed: { to: string; url: string }[] = []
  const fakeDial = async (_c: unknown, p: { to: string; url: string }) => {
    dialed.push(p)
    return { sid: `CA${dialed.length}`, status: "queued" as const }
  }
  beforeEach(async () => {
    dialed.splice(0)
    placed.splice(0)
    await collections(db).voiceSetup.updateOne({ _id: "eleven" }, { $unset: { phoneNumberId: 1, phoneNumber: 1, conf: 1, sip: 1 } })
    const { forgetSetupCache } = await import("./outbound")
    forgetSetupCache()
    process.env.TWILIO_ACCOUNT_SID = "AC1"
    process.env.TWILIO_AUTH_TOKEN = "tok"
    process.env.TWILIO_FROM_NUMBER = "+17372508034"
    process.env.VOICE_LINE = "stream"
  })

  it("on answer, opens the agent's conversation with the call's variables and returns its stream script", async () => {
    const me = await owner()
    const call = await startCall(db, me, { name: "Priya Sharma", phone: "+919876543210", purpose: "message", message: "The deck is sent." }, { workspace: workspaceOf(me), timeZone: TZ, now: ist("10:00"), place, dial: fakeDial })
    expect(call.provider).toBe("twilio_stream")
    expect(dialed[0].to).toBe("+919876543210")
    const asked: { from: string; to: string; variables: Record<string, unknown> }[] = []
    const xml = await twimlFor(db, call._id, { CallSid: "CA1" }, ist("10:00:20"), {
      register: async (p) => {
        asked.push(p)
        return { twiml: '<Response><Connect><Stream url="wss://x"><Parameter name="conversation_id" value="conv_s1" /></Stream></Connect></Response>', conversationId: "conv_s1" }
      },
    })
    expect(xml).toContain("<Stream")
    expect(asked[0]).toMatchObject({ from: "+17372508034", to: "+919876543210", variables: { call_id: call._id, contact_name: "Priya" } })
    expect((await collections(db).outboundCalls.findOne({ _id: call._id }))?.conversationId).toBe("conv_s1")
    expect(await finishFromWebhook(db, conversation({ conversation_id: "conv_s1", analysis: { transcript_summary: "Told.", data_collection_results: { outcome: { value: "agreed" } } } }))).toBe(true)
  })

  it("apologises when the agent can't be reached, and keeps why", async () => {
    const me = await owner()
    const call = await startCall(db, me, { name: "Priya", phone: "+919876543210", purpose: "message", message: "Hello there." }, { workspace: workspaceOf(me), timeZone: TZ, now: ist("10:00"), place, dial: fakeDial })
    const xml = await twimlFor(db, call._id, {}, ist("10:00:20"), { register: async () => { throw new Error("down") } })
    expect(xml).toContain("<Say>")
    expect((await collections(db).outboundCalls.findOne({ _id: call._id }))?.error).toContain("down")
  })
})

describe("a talk link by email or WhatsApp, talked through in the browser (free)", () => {
  beforeEach(async () => {
    placed.splice(0)
    await collections(db).voiceSetup.updateOne({ _id: "eleven" }, { $unset: { phoneNumberId: 1, phoneNumber: 1, conf: 1, sip: 1 } })
    const { forgetSetupCache } = await import("./outbound")
    forgetSetupCache()
    delete process.env.VOICE_LINE
  })
  const signed = async () => ({ signed_url: "wss://agent.example/one-time" })
  const tokenOf = async (id: string) => (await collections(db).outboundCalls.findOne({ _id: id }))!.talk!.token
  function mailbox(session: SessionDoc) {
    const ws = workspaceOf(session)
    const sent: { to: string; subject: string; body: string }[] = []
    ws.sendEmail = async (m) => {
      sent.push(m)
      return { id: `m${sent.length}`, ...m, sentAt: "2026-10-01T10:00" }
    }
    return { ws, sent }
  }

  it("emails the link from the user's Gmail and prepares the WhatsApp message, as asked; nothing is dialled", async () => {
    const me = await owner()
    const meeting = await meetingToday(me)
    const { ws, sent } = mailbox(me)
    const call = await startCall(db, me, { name: "Priya Sharma", phone: "+919876543210", email: "Priya@Example.com", channels: ["email", "whatsapp"], purpose: "remind", message: "Arpit is running late.", meetingId: meeting.id }, { workspace: ws, timeZone: TZ, now: ist("10:00"), place })
    expect(call.provider).toBe("link")
    expect(call.status).toBe("calling")
    expect(placed).toHaveLength(0)
    const url = `https://v.example/talk/${call.talk!.token}`
    expect(sent).toHaveLength(1)
    expect(sent[0].to).toBe("priya@example.com")
    expect(sent[0].subject).toBe("Arpit asked me to get in touch")
    expect(sent[0].body).toContain(`[Talk to Vaani](${url})`)
    expect(sent[0].body).toContain(`about the ${meeting.title} today at`)
    expect(call.talk!.whatsappUrl!.startsWith("https://wa.me/919876543210?text=")).toBe(true)
    const text = decodeURIComponent(call.talk!.whatsappUrl!.split("text=")[1])
    expect(text.startsWith("*Vaani* · Arpit's assistant")).toBe(true)
    expect(text).toContain(url)
    expect(call.talk!.channels).toEqual(["email", "whatsapp"])
  })

  it("fills in a number or email she already knows, and goes without a meeting it can't find", async () => {
    const me = await owner()
    await addContact(db, me, { name: "Utkarsh", phone: "+919202773152", source: "iphone" })
    const { ws, sent } = mailbox(me)
    const call = await startCall(db, me, { name: "Utkarsh", email: "utkarsh@example.com", channels: ["email", "whatsapp"], purpose: "remind", message: "Meeting tomorrow at 10.", meetingId: "<meetingId>" }, { workspace: ws, timeZone: TZ, now: ist("21:30"), place })
    expect(sent).toHaveLength(1)
    expect(call.contact.phone).toBe("+919202773152")
    expect(call.talk!.whatsappUrl!.startsWith("https://wa.me/919202773152")).toBe(true)
    expect(call.meeting).toBeUndefined()
    // Two people who fit the name: no guessing.
    await addContact(db, me, { name: "Utkarsh Rao", phone: "+919000000002", source: "manual" })
    const unsure = await startCall(db, me, { name: "Utkarsh", email: "u2@example.com", channels: ["email", "whatsapp"], purpose: "message", message: "Hello there." }, { workspace: ws, timeZone: TZ, now: ist("21:31"), place })
    expect(unsure.talk!.whatsappUrl).toBeUndefined()
  })

  it("finds the meeting with that person when none was passed, and a reschedule becomes a change to approve", async () => {
    const me = await owner()
    const ws = mailbox(me).ws
    const created = await ws.createEvent({ title: "Meeting with Utkarsh", start: "2026-10-02T10:00", end: "2026-10-02T11:00" })
    await collections(db).sessions.updateOne({ _id: me._id }, { $set: { workspace: ws.snapshot() } })
    const fresh = (await collections(db).sessions.findOne({ _id: me._id }))!
    const call = await startCall(db, { ...fresh, google: me.google }, { name: "Utkarsh", email: "utkarsh@example.com", channels: ["email"], purpose: "remind", message: "Meeting tomorrow at 10." }, { workspace: ws, timeZone: TZ, now: ist("21:30"), place })
    expect(call.meeting?.id).toBe(created.id)
    // And when the meeting wasn't attached at the start, the outcome finds it.
    await collections(db).outboundCalls.updateOne({ _id: call._id }, { $unset: { meeting: 1 } })
    await talkStarted(db, call.talk!.token, "conv_findmeet1")
    const done = await finishCall(db, (await collections(db).outboundCalls.findOne({ _id: call._id }))!, conversation({ conversation_id: "conv_findmeet1", analysis: { transcript_summary: "s", data_collection_results: { outcome: { value: "reschedule" }, proposed_time: { value: "2026-10-02 12:30" } } } }), ist("21:40"))
    expect(done?.meeting?.id).toBe(created.id)
    const proposal = await collections(db).proposals.findOne({ _id: done!.followUp!.proposalId })
    expect(proposal).toMatchObject({ tool: "update_event", input: { eventId: created.id, newDate: "2026-10-02", newStartTime: "12:30" } })
    expect(done?.outcome?.proposedEnd).toBe("2026-10-02T13:30")
  })

  it("a reminder about a meeting carries its Meet link, but only to someone it invites", async () => {
    const me = await owner()
    const { ws, sent } = mailbox(me)
    const meeting = { id: "evt_sync", title: "Design sync", start: "2026-10-02T16:00", end: "2026-10-02T16:30", attendees: ["priya@example.com"], joinUrl: "https://meet.google.com/abc-defg-hij" }
    ws.getEvent = async (id: string) => {
      if (id !== meeting.id) throw new Error("Not found")
      return meeting
    }
    // A guest: the link to join comes with the reminder, by email and on WhatsApp.
    const guest = await startCall(db, me, { name: "Priya", email: "Priya@Example.com", phone: "+919876543210", purpose: "remind", message: "Reminder about the design sync.", meetingId: meeting.id }, { workspace: ws, timeZone: TZ, now: ist("10:00"), place })
    expect(sent.at(-1)!.body).toContain("https://meet.google.com/abc-defg-hij")
    expect(decodeURIComponent(guest.talk!.whatsappUrl!)).toContain("https://meet.google.com/abc-defg-hij")
    // Not a guest: no link, however the meeting is mentioned.
    await startCall(db, me, { name: "Rahul", email: "rahul@example.com", channels: ["email"], purpose: "remind", message: "Reminder about the design sync.", meetingId: meeting.id }, { workspace: ws, timeZone: TZ, now: ist("10:01"), place })
    expect(sent.at(-1)!.body).not.toContain("meet.google.com")
  })

  it("sends a link at night too: nobody's phone rings", async () => {
    const me = await owner()
    const call = await startCall(db, me, { name: "Utkarsh", phone: "+919202773152", channels: ["whatsapp"], purpose: "remind", message: "Reminder about tomorrow." }, { workspace: mailbox(me).ws, timeZone: TZ, now: ist("23:40"), place })
    expect(call.status).toBe("calling")
    expect(call.talk!.whatsappUrl).toBeTruthy()
  })

  it("sends only by the channels asked for, and says what's missing", async () => {
    const me = await owner()
    const { ws, sent } = mailbox(me)
    const wa = await startCall(db, me, { name: "Rahul", phone: "+919123456789", channels: ["whatsapp"], purpose: "message", message: "The deck is sent." }, { workspace: ws, timeZone: TZ, now: ist("10:00"), place })
    expect(sent).toHaveLength(0)
    expect(wa.talk!.whatsappUrl).toBeTruthy()
    const mail = await startCall(db, me, { name: "Meera", email: "meera@example.com", channels: ["email"], purpose: "message", message: "The deck is sent." }, { workspace: ws, timeZone: TZ, now: ist("10:01"), place })
    expect(sent).toHaveLength(1)
    expect(mail.talk!.whatsappUrl).toBeUndefined()
    expect(mail.contact.phone).toBe("")
    await expect(startCall(db, me, { name: "Kabir", phone: "+919000000001", channels: ["email"], purpose: "message", message: "Hello there." }, { workspace: ws, timeZone: TZ, now: ist("10:02"), place })).rejects.toThrow("I don't have an email address for Kabir. Tell me the address, or I can use WhatsApp.")
    await expect(startCall(db, me, { name: "Kabir", email: "kabir@example.com", channels: ["whatsapp"], purpose: "message", message: "Hello there." }, { workspace: ws, timeZone: TZ, now: ist("10:02"), place })).rejects.toThrow("I don't have a number for Kabir for WhatsApp. Tell me the number, or I can email them.")
    await expect(startCall(db, me, { name: "Kabir", email: "not-an-email", purpose: "message", message: "Hello there." }, { workspace: ws, timeZone: TZ, now: ist("10:02"), place })).rejects.toThrow(/email address doesn't look right/)
  })

  it("keeps going on WhatsApp when the email fails, and fails only when nothing could go out", async () => {
    const me = await owner()
    const ws = workspaceOf(me)
    ws.sendEmail = async () => {
      throw new Error("Gmail said no")
    }
    const both = await startCall(db, me, { name: "Priya", phone: "+919876543210", email: "priya@example.com", purpose: "message", message: "Hello there." }, { workspace: ws, timeZone: TZ, now: ist("10:00"), place })
    expect(both.status).toBe("calling")
    expect(both.talk!.whatsappUrl).toBeTruthy()
    await expect(startCall(db, me, { name: "Meera", email: "meera@example.com", channels: ["email"], purpose: "message", message: "Hello there." }, { workspace: ws, timeZone: TZ, now: ist("10:01"), place })).rejects.toThrow("The email to Meera couldn't be sent right now.")
  })

  it("opens a conversation with the call's variables and voice, follows it, and lets a dropped one be reopened", async () => {
    const me = await owner()
    await collections(db).callSettings.insertOne({ _id: me._id, enabled: false, time: "07:00", days: [1], timeZone: TZ, webPush: false, voice: "voiceXYZ", updatedAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000) })
    const call = await startCall(db, me, { name: "Priya Sharma", phone: "+919876543210", purpose: "ask", message: "Can you make Friday?" }, { workspace: mailbox(me).ws, timeZone: TZ, now: ist("10:00"), place })
    const token = await tokenOf(call._id)

    expect(await talkFor(db, token, ist("10:05"))).toMatchObject({ state: "open", userName: "Arpit", contactName: "Priya", about: "a quick question" })
    expect(await talkFor(db, "nope")).toBeNull()

    const s1 = await startTalk(db, token, { signed }, ist("10:05"))
    expect(s1.signedUrl).toBe("wss://agent.example/one-time")
    expect(s1.dynamicVariables).toMatchObject({ contact_name: "Priya", user_name: "Arpit" })
    // The call id the browser carries is signed for this start.
    expect(s1.dynamicVariables.call_id).toMatch(new RegExp(`^${call._id}~1~[A-Za-z0-9_-]{22}$`))
    expect(s1.overrides).toEqual({ tts: { voiceId: "voiceXYZ" } })
    expect(await talkStarted(db, token, "conv_abcdefgh1")).toBe(true)
    expect(await talkStarted(db, token, "not a conversation")).toBe(false)

    await expect(startTalk(db, token, { signed, conversation: async () => ({ conversation_id: "conv_abcdefgh1", status: "in-progress" }) }, ist("10:06"))).rejects.toThrow(/another window/)

    provider.getConversation.mockResolvedValueOnce({ conversation_id: "conv_abcdefgh1", status: "done", transcript: [{ role: "agent", message: "Hi, this is Vaani.", time_in_call_secs: 0 }] })
    const after = await checkCall(db, (await collections(db).outboundCalls.findOne({ _id: call._id }))!, ist("10:07"))
    expect(after.status).toBe("calling")
    expect(after.conversationId).toBeUndefined()
    await startTalk(db, token, { signed }, ist("10:08"))
    await talkStarted(db, token, "conv_abcdefgh2")

    provider.getConversation.mockResolvedValueOnce(conversation({ conversation_id: "conv_abcdefgh2", analysis: { transcript_summary: "Priya can't make Friday.", data_collection_results: { outcome: { value: "declined" }, notes: { value: "She's away." } } } }))
    const done = await checkCall(db, (await collections(db).outboundCalls.findOne({ _id: call._id }))!, ist("10:20"))
    expect(done.status).toBe("done")
    expect(done.outcome?.kind).toBe("declined")
    expect(await talkFor(db, token, ist("10:21"))).toMatchObject({ state: "done" })
    await expect(startTalk(db, token, { signed }, ist("10:21"))).rejects.toThrow(/already over/)
  })

  it("an unopened link expires like an unanswered call, and says so", async () => {
    const me = await owner()
    const call = await startCall(db, me, { name: "Priya", phone: "+919876543210", purpose: "message", message: "Hello there." }, { workspace: mailbox(me).ws, timeZone: TZ, now: ist("10:00"), place })
    const token = await tokenOf(call._id)
    expect((await checkCall(db, (await collections(db).outboundCalls.findOne({ _id: call._id }))!, ist("20:00"))).status).toBe("calling")
    await expect(startTalk(db, token, { signed }, ist("11:00", "2026-10-02"))).rejects.toThrow(/expired/)
    const done = await checkCall(db, (await collections(db).outboundCalls.findOne({ _id: call._id }))!, ist("11:00", "2026-10-02"))
    expect(done.status).toBe("no_answer")
    const b = await briefingForCaller(db, me, { timeZone: TZ, date: done.followUp!.callbackId, now: ist("11:01", "2026-10-02") })
    expect(b.callback?.say).toBe("I sent Priya a link to talk to me, but they haven't opened it. Want me to send it again?")
  })

  it("on the user's yes: emails them when there's an address, else readies a WhatsApp message", async () => {
    const me = await owner()
    const meeting = await meetingToday(me)
    const call = await startCall(db, me, { name: "Priya Sharma", phone: "+919876543210", channels: ["whatsapp"], purpose: "remind", message: "Running late.", meetingId: meeting.id, mayReschedule: true }, { workspace: mailbox(me).ws, timeZone: TZ, now: ist("10:00"), place })
    await talkStarted(db, await tokenOf(call._id), "conv_abcdefgh3")
    const done = await finishCall(db, (await collections(db).outboundCalls.findOne({ _id: call._id }))!, conversation({ conversation_id: "conv_abcdefgh3" }), ist("10:05"))
    const proposal = (await collections(db).proposals.findOne({ _id: done!.followUp!.proposalId }))!
    expect(await afterProposalDecided(db, me, proposal, true, ist("10:06"))).toBe("A WhatsApp message for Priya is ready on screen: tap Send to let them know.")
    const f = (await collections(db).outboundCalls.findOne({ _id: call._id }))!.followUp!
    expect(f).toMatchObject({ status: "told", toldBy: "whatsapp" })
    expect(decodeURIComponent(f.whatsappUrl!.split("text=")[1])).toContain("Arpit is fine with Friday 2 October at 4 pm")
  })
})
