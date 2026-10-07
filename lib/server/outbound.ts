// Phone calls Vaani makes for the user: who she may call, placing the call
// through the hosted phone agent, the two tools the agent calls back into
// while on the line, and what happens after: the outcome, a change for the
// user to approve, and ringing the user to tell them.

import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto"
import type { Db } from "mongodb"
import { collections } from "@/lib/db/mongo"
import { hitLimit } from "@/lib/db/rate-limit"
import type { CallBriefingDoc, OutboundCallDoc, OutboundPurpose, PhoneContactDoc, ProposalDoc, SessionDoc, VoiceSetupDoc } from "@/lib/db/schema"
import { SESSION_TTL_MS } from "@/lib/db/sessions"
import { findConflicts, findFreeSlots } from "@/lib/scheduling"
import { addMinutes, localToInstant, minutesBetween, nowLocal } from "@/lib/time"
import { agentsConfigured, AgentsError, getConversation, placeCall, placeSipCall, registerTwilioCall, signedUrl, type Conversation } from "@/lib/voice/eleven-agents"
import { confirmationMessage, isTalkToken, talkEmail, talkMessage, talkToken, waLink } from "@/lib/voice/whatsapp"
import { afterDialTwiml, callStatus, conferenceTwiml, dial, scriptToken, sipHandoverTwiml, sorryTwiml, twilioConfig, type TwilioCallStatus } from "@/lib/voice/twilio"
import { variablesFor } from "@/lib/voice/agent-def"
import { soundsAlike } from "@/lib/voice/names"
import { CALL_HOURS, callbackFor, groupSummary, CONFIRM_CALL_SECS, plainError, tidySummary, confirmMessage, endFor, firstName, MAX_CALL_SECS, MINUTES_PER_MONTH, purposeLine, scriptFor, settle, spokenWhen, startProblem, asOutcome, parseProposedTime } from "@/lib/voice/outbound-rules"
import { defaultCountryCode, formatPhone, normalizePhone, samePhone } from "@/lib/voice/phone"
import { cachedContacts } from "@/lib/db/people"
import { memoryOwner } from "@/lib/db/memories"
import { buildDirectory, findPeople } from "@/lib/people/directory"
import type { CalendarEvent, Contact, Workspace } from "@/lib/workspace/types"
import type { CheckBackInput, ReachOut } from "@/lib/agent/tools"
import { apnsConfig, createVoipSender } from "./apns"
import { ringPhones } from "./calls"
import { propose } from "./proposals"
import { notice } from "./notices"
import { trackReply } from "./replies"
import { addPromise } from "./promises"
import { dueFrom, soundsLikePromise } from "@/lib/promises"
import { modeOf } from "./session-payload"
import { buildWorkspace } from "./workspace"

export type TalkChannel = "email" | "whatsapp"
const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[A-Za-z]{2,}$/

export class OutboundError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

const DAY_MS = 24 * 60 * 60_000
const KEEP_MS = 90 * DAY_MS
/** After this long with no word from the provider, a call is given up on. */
const STALE_MIN = 8
/** A running call is asked about at most this often. */
const CHECK_EVERY_MS = 5_000
const MAX_CONTACTS = 200

// ---- Setup and availability ----

let setupCache: { doc: VoiceSetupDoc | null; at: number } | null = null

export async function voiceSetup(db: Db, now = Date.now()): Promise<VoiceSetupDoc | null> {
  if (setupCache && now - setupCache.at < 60_000) return setupCache.doc
  const doc = await collections(db).voiceSetup.findOne({ _id: "eleven" })
  setupCache = { doc, at: now }
  return doc
}

export const forgetSetupCache = () => {
  setupCache = null
}

/** Why this account can't have calls made for it right now, or null. */
export async function unavailableReason(db: Db, session: SessionDoc): Promise<string | null> {
  if (!session.google) return "Phone calls are for connected Google accounts."
  if (!agentsConfigured()) return "Calling isn't set up on this server."
  const setup = await voiceSetup(db)
  if (!lineOf(setup)) return "Calling isn't set up on this server yet: no phone line."
  return null
}

/** How calls go out: through ElevenLabs' imported number, or dialled by us with Twilio and handed over by SIP. */
type Line = { kind: "eleven"; phoneNumberId: string } | { kind: "link" } | { kind: "twilio_stream" } | { kind: "twilio_conf"; phoneNumberId: string } | { kind: "twilio_sip"; sipNumber: string }

function lineOf(setup: VoiceSetupDoc | null): Line | null {
  if (!setup?.agentId) return null
  if (setup.phoneNumberId) return { kind: "eleven", phoneNumberId: setup.phoneNumberId }
  // Dialled by us with Twilio, for accounts without an importable number. Each needs a paid Twilio account
  // (a trial refuses streams, SIP and SIP domains), so it's only used when VOICE_LINE names it.
  const line = process.env.VOICE_LINE
  if (twilioConfig()) {
    if (line === "stream") return { kind: "twilio_stream" }
    if (line === "conf" && setup.conf) return { kind: "twilio_conf", phoneNumberId: setup.conf.phoneNumberId }
    if (line === "sip" && setup.sip) return { kind: "twilio_sip", sipNumber: setup.sip.number }
  }
  // Free: a talk link by email and/or WhatsApp; they talk to the agent in their browser.
  if (!line || line === "link") return { kind: "link" }
  return null
}

/** The room both legs of a conference call meet in. */
const roomOf = (callId: string) => `vaani-${callId}`

/** Seconds of calls this calendar month (UTC), including a reservation for ones still running. */
export async function monthSeconds(db: Db, now = new Date()): Promise<number> {
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const calls = await collections(db)
    .outboundCalls.find({ createdAt: { $gte: from }, status: { $in: ["queued", "calling", "done", "no_answer", "voicemail"] } }, { projection: { durationSecs: 1, status: 1, confirms: 1 } })
    .toArray()
  return calls.reduce((sum, c) => sum + (c.durationSecs ?? (c.status === "queued" || c.status === "calling" ? (c.confirms ? CONFIRM_CALL_SECS : MAX_CALL_SECS) : 0)), 0)
}

export async function voiceStatus(db: Db, session: SessionDoc, now = new Date()) {
  const reason = await unavailableReason(db, session)
  const used = reason ? 0 : await monthSeconds(db, now)
  return { available: !reason, reason, minutesLeft: Math.max(0, Math.floor((MINUTES_PER_MONTH * 60 - used) / 60)), minutesPerMonth: MINUTES_PER_MONTH }
}

// ---- Contacts she may call ----

export async function listContacts(db: Db, session: SessionDoc): Promise<PhoneContactDoc[]> {
  return collections(db).phoneContacts.find({ sessionId: session._id }).sort({ name: 1 }).limit(MAX_CONTACTS).toArray()
}

export async function addContact(db: Db, session: SessionDoc, c: { name: string; phone: string; email?: string; source: PhoneContactDoc["source"] }, now = new Date()): Promise<PhoneContactDoc> {
  const name = c.name.trim().replace(/\s+/g, " ").slice(0, 80)
  const phone = normalizePhone(c.phone, defaultCountryCode(session.timeZone))
  if (!name) throw new OutboundError("A name is needed.", 400)
  if (!phone) throw new OutboundError("That doesn't look like a phone number. Include the country code, like +91 98765 43210.", 400)
  const col = collections(db).phoneContacts
  const email = c.email?.trim().toLowerCase().slice(0, 120) || undefined
  const existing = await col.findOne({ sessionId: session._id, phone })
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS)
  if (existing) {
    await col.updateOne({ _id: existing._id }, { $set: { name, ...(email && { email }), source: c.source, expiresAt } })
    return { ...existing, name, email: email ?? existing.email, source: c.source, expiresAt }
  }
  if ((await col.countDocuments({ sessionId: session._id })) >= MAX_CONTACTS) throw new OutboundError("That's a lot of contacts already. Remove some first.", 400)
  const doc: PhoneContactDoc = { _id: `pc_${randomUUID()}`, sessionId: session._id, ...(session.google?.sub && { account: session.google.sub }), name, phone, ...(email && { email }), source: c.source, createdAt: now, expiresAt }
  await col.insertOne(doc)
  return doc
}

export async function removeContact(db: Db, session: SessionDoc, id: string): Promise<boolean> {
  return (await collections(db).phoneContacts.deleteOne({ _id: id, sessionId: session._id })).deletedCount === 1
}

export interface PhoneMatch {
  name: string
  phone: string
  email?: string
  via: "saved" | "google"
  score: number
}

/** Everyone with a number who fits the name: saved contacts first, then Google contacts with phones. */
export function matchPhones(name: string, saved: PhoneContactDoc[], google: Contact[], country: string): PhoneMatch[] {
  const q = name.trim().toLowerCase()
  if (!q) return []
  const qFirst = q.split(/\s+/)[0]
  const score = (n: string): number => {
    const full = n.trim().toLowerCase()
    if (!full) return 0
    if (full === q) return 1
    const first = full.split(/\s+/)[0]
    if (first === q || full.startsWith(`${q} `)) return 0.95
    if (full.includes(q)) return 0.85
    const alike = Math.max(soundsAlike(q, full), soundsAlike(qFirst, first))
    return alike >= 0.8 ? alike * 0.9 : 0
  }
  const out: PhoneMatch[] = []
  for (const c of saved) {
    const s = score(c.name)
    if (s) out.push({ name: c.name, phone: c.phone, email: c.email, via: "saved", score: s })
  }
  for (const c of google) {
    const s = score(c.name)
    if (!s) continue
    for (const raw of c.phones ?? []) {
      const phone = normalizePhone(raw, country)
      if (phone && !out.some((m) => samePhone(m.phone, phone))) out.push({ name: c.name, phone, email: c.email || undefined, via: "google", score: s - 0.02 })
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 5)
}

/** The next meeting with this person in the coming week (by name in the title, or their address among the guests), if just one fits. */
async function meetingWith(workspace: Workspace, name: string, email: string | undefined, localNow: string): Promise<OutboundCallDoc["meeting"]> {
  const first = firstName(name).toLowerCase()
  if (first.length < 2) return undefined
  const events = await workspace.listEvents({ from: localNow, to: addMinutes(localNow, 7 * 24 * 60) }).catch(() => [])
  const word = new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i")
  const theirs = events.filter((e) => e.end > localNow && (word.test(e.title) || (email && (e.attendees ?? []).some((a) => a.toLowerCase().includes(email)))))
  if (theirs.length !== 1) return undefined
  const e = theirs[0]
  return { id: e.id, title: e.title.slice(0, 120), start: e.start, end: e.end }
}

/**
 * A number and an email for someone, from the people Vaani knows: contacts saved for her (from the
 * iPhone or typed in), then Google contacts. Only a clear match counts: the best fit, with nobody
 * else about as good. `unsure`: the people it couldn't choose between.
 */
async function knownReach(db: Db, session: SessionDoc, workspace: Workspace, name: string, email: string | undefined, timeZone: string): Promise<{ phone?: string; email?: string; unsure?: string[] }> {
  const saved = await listContacts(db, session)
  const byEmail = email ? saved.find((c) => c.email === email) : undefined
  if (byEmail) return { phone: byEmail.phone, email: byEmail.email }
  const google = session.google ? await cachedContacts(db, memoryOwner(session).owner, () => workspace.listContacts()) : []
  const phones = matchPhones(name, saved, google, defaultCountryCode(timeZone)).filter((m) => m.score >= 0.9)
  // "Priya Sharma" beats "Priya Verma" for "Priya Sharma"; for "Priya" they're a tie, and nobody is guessed.
  const close = phones.filter((m) => m.score > phones[0].score - 0.06)
  const out: { phone?: string; email?: string; unsure?: string[] } = {}
  if (close.length && (new Set(close.map((m) => m.name.toLowerCase())).size === 1 || new Set(close.map((m) => m.phone)).size === 1)) out.phone = close[0].phone
  else if (close.length) out.unsure = [...new Set(close.map((m) => m.name))].slice(0, 3)
  if (!email) {
    const matches = findPeople(buildDirectory({ contacts: google, ownerEmail: workspace.owner().email }), name).filter((m) => m.score >= 0.9)
    const best = matches.filter((m) => m.score > matches[0].score - 0.06)
    if (best.length && new Set(best.map((m) => m.email)).size === 1) out.email = best[0].email
    else if (new Set(best.map((m) => m.name)).size > 1) out.unsure ??= [...new Set(best.map((m) => m.name))]
    else if (out.phone && close[0]?.email) out.email = close[0].email
  }
  return out
}

// ---- Placing a call ----

export interface CallInput {
  name: string
  /** Needed for a phone call or WhatsApp; a talk link by email needs only the address. */
  phone?: string
  email?: string
  /** How a talk link reaches them: email (sent from the user's Gmail) and/or WhatsApp (the user taps Send). */
  channels?: TalkChannel[]
  purpose: OutboundPurpose
  message: string
  meetingId?: string
  mayReschedule?: boolean
  /** The time the user wants the meeting moved to, when they named one ("2026-10-03 12:00"). */
  wantedTime?: string
  /** A short confirmation call: budgeted as such. */
  short?: boolean
  /** Reach them again later unless they get back first ("check back tomorrow at 11"). */
  checkBack?: CheckBackInput
  /** Finding a time to meet (purpose "schedule"): what it's called, how long, and the days to look in. */
  meetingTitle?: string
  durationMinutes?: number
  between?: { from: string; to: string }
  /** Set by the server only: this conversation checks back on that one. */
  checksBackOn?: string
}

interface StartDeps {
  workspace: Workspace
  timeZone: string
  now?: Date
  /** For tests: the providers. */
  place?: typeof placeCall
  dial?: typeof dial
  joinSip?: typeof placeSipCall
}

interface Reach {
  name: string
  phone: string | null
  email?: string
  /** A link's channels: what was asked for, where there's an address or a number for it. */
  channels: TalkChannel[]
  /** A channel asked for that can't be used, said plainly ("No WhatsApp: I don't have a number for Priya."). */
  note?: string
  saved: PhoneContactDoc | null
}

/**
 * Who she'll reach and how: the number and address the model passed, checked, and whatever it left
 * out (it sometimes drops the number on a retry) filled in from people she already knows, but only
 * when one person clearly fits the name. Throws OutboundError with a sentence she can say.
 */
async function resolveReach(db: Db, session: SessionDoc, input: CallInput, p: { workspace: Workspace; timeZone: string; link: boolean }): Promise<Reach> {
  const name = input.name.trim().replace(/\s+/g, " ").slice(0, 80)
  if (!name) throw new OutboundError("I need a name and what to tell them.", 400)
  const who = firstName(name)
  let phone = input.phone?.trim() ? normalizePhone(input.phone, defaultCountryCode(p.timeZone)) : null
  if (input.phone?.trim() && !phone) throw new OutboundError("That number doesn't look right. Tell me the number with its country code.", 400)
  if (phone && samePhone(phone, "+10000000000")) throw new OutboundError("That isn't a real number.", 400)
  const givenEmail = input.email?.trim().toLowerCase()
  if (givenEmail && !EMAIL_RE.test(givenEmail)) throw new OutboundError("That email address doesn't look right.", 400)

  const asked = input.channels?.length ? [...new Set(input.channels)] : (["email", "whatsapp"] as TalkChannel[])
  let known: { phone?: string; email?: string; unsure?: string[] } = {}
  if ((!phone && (!p.link || asked.includes("whatsapp"))) || (!givenEmail && p.link && asked.includes("email"))) {
    known = await knownReach(db, session, p.workspace, name, givenEmail, p.timeZone).catch(() => ({}))
  }
  if (!phone && known.phone) phone = known.phone
  const unsure = known.unsure?.length ? `I know more than one ${who} (${known.unsure.join(", ")}). Which one do you mean?` : null
  if (!phone && !p.link) throw new OutboundError(unsure ?? "I don't have a usable number for them. Tell me the number with its country code.", 400)

  const saved = phone ? await collections(db).phoneContacts.findOne({ sessionId: session._id, phone }) : givenEmail ? await collections(db).phoneContacts.findOne({ sessionId: session._id, email: givenEmail }) : null
  const email = givenEmail || saved?.email || known.email || undefined
  if (!p.link) return { name, phone, email, channels: [], saved }

  // A talk link: by email when there's an address, on WhatsApp when there's a number, as asked.
  const channels = asked.filter((c) => (c === "email" ? Boolean(email) : Boolean(phone)))
  if (!channels.length) {
    if (unsure) throw new OutboundError(unsure, 400)
    if (!email && !phone) throw new OutboundError(`I don't have an email address or a phone number for ${who}. Tell me one of them.`, 400)
    if (asked.includes("email") && !email) throw new OutboundError(`I don't have an email address for ${who}. Tell me the address${phone ? ", or I can use WhatsApp" : ""}.`, 400)
    throw new OutboundError(`I don't have a number for ${who} for WhatsApp. Tell me the number${email ? ", or I can email them" : ""}.`, 400)
  }
  // Asked for both, only one is possible: it goes, and the user hears what didn't.
  const skipped = input.channels?.length ? asked.filter((c) => !channels.includes(c)) : []
  const note = skipped.includes("whatsapp")
    ? known.unsure?.length
      ? `No WhatsApp: I know more than one ${who}, so I didn't guess the number.`
      : `No WhatsApp: I don't have a number for ${who}.`
    : skipped.includes("email")
      ? `No email: I don't have an address for ${who}.`
      : undefined
  return { name, phone, email, channels, ...(note && { note }), saved }
}

/**
 * The meeting it's about, from the calendar as it is right now. A meeting id she couldn't have looked
 * up ("<meetingId>") or one that's gone: the message still carries the details, so it goes without the
 * calendar link rather than not at all. A reminder about one that's already over is refused (most likely
 * the wrong meeting was picked); a reschedule or a message about it is the user's call.
 */
async function meetingFor(input: CallInput, workspace: Workspace, name: string, email: string | undefined, local: string): Promise<OutboundCallDoc["meeting"]> {
  let meeting: OutboundCallDoc["meeting"]
  if (input.meetingId && /^[A-Za-z0-9_@.-]{3,200}$/.test(input.meetingId)) {
    const e = await workspace.getEvent(input.meetingId).catch(() => null)
    if (e) meeting = { id: e.id, title: e.title.slice(0, 120), start: e.start, end: e.end }
  }
  if (meeting && input.purpose === "remind" && meeting.end <= local) {
    throw new OutboundError(`The ${meeting.title} was ${spokenWhen(meeting.start, local.slice(0, 10))}, so it's already over. Which meeting should I remind ${firstName(name)} about?`, 400)
  }
  // About a meeting but none came with it: the one coming up with this person, if there's exactly one.
  if (!meeting && (input.purpose === "remind" || input.purpose === "reschedule")) meeting = await meetingWith(workspace, name, email, local)
  return meeting
}

/**
 * The same checks as placing it, without placing it: for the approval card, so a missing address or a
 * wrong meeting goes back to the model before the user approves anything. The card then shows the number
 * and address that will be used, and what won't go.
 */
export async function checkReach(db: Db, session: SessionDoc, input: CallInput, deps: { workspace: Workspace; timeZone: string; now?: Date }): Promise<{ problem?: string; phone?: string; email?: string; channels?: TalkChannel[]; note?: string }> {
  try {
    const reason = await unavailableReason(db, session)
    if (reason) return { problem: reason }
    const link = lineOf(await voiceSetup(db))?.kind === "link"
    const r = await resolveReach(db, session, input, { workspace: deps.workspace, timeZone: deps.timeZone, link })
    if (!input.message.trim()) return { problem: "I need a name and what to tell them." }
    const local = nowLocal(deps.timeZone, deps.now ?? new Date())
    const sched = scheduleFrom(input, local, r.name)
    wantedFrom(input, local, await meetingFor(input, deps.workspace, r.name, r.email, local), sched?.durationMinutes)
    checkBackFrom(input, local, deps.timeZone)
    if (!link) return { ...(r.phone && { phone: r.phone }) }
    return { ...(r.phone && r.channels.includes("whatsapp") && { phone: r.phone }), ...(r.email && r.channels.includes("email") && { email: r.email }), channels: r.channels, ...(r.note && { note: r.note }) }
  } catch (err) {
    if (err instanceof OutboundError) return { problem: err.message }
    throw err
  }
}

/** The time the user wants the meeting moved to, checked: a real time, still ahead. */
function wantedFrom(input: CallInput, local: string, meeting?: { start: string; end: string }, minutes?: number): { start: string; end: string } | undefined {
  if (!input.wantedTime) return undefined
  const start = parseProposedTime(input.wantedTime)
  if (!start) throw new OutboundError("I need the new time as a date and a time.", 400)
  if (start <= local) throw new OutboundError(`${spokenWhen(start)} has already passed. Which time do you want?`, 400)
  return { start, end: endFor(start, meeting, minutes) }
}

/** How far ahead a time to meet may be looked for. */
const SCHEDULE_MAX_DAYS = 14

/** Finding a time to meet: the meeting and the days to look in, checked (still ahead, within two weeks). */
function scheduleFrom(input: CallInput, local: string, name: string): OutboundCallDoc["schedule"] {
  if (input.purpose !== "schedule") return undefined
  const today = local.slice(0, 10)
  const isDay = (d?: string) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`))
  if ((input.between?.from && !isDay(input.between.from)) || (input.between?.to && !isDay(input.between.to))) throw new OutboundError("I need the days to look in as dates.", 400)
  let from = input.between?.from ?? today
  const to = input.between?.to ?? addMinutes(`${from}T00:00`, 6 * 24 * 60).slice(0, 10)
  if (to < today) throw new OutboundError("Those days have already passed. Which days should I look at?", 400)
  if (from > to) throw new OutboundError("The first day comes after the last one. Which days should I look at?", 400)
  if (to > addMinutes(`${today}T00:00`, SCHEDULE_MAX_DAYS * 24 * 60).slice(0, 10)) throw new OutboundError("I can look for a time within the next two weeks. Pick nearer days.", 400)
  if (from < today) from = today
  const minutes = Math.round(Number(input.durationMinutes ?? 30))
  const durationMinutes = Number.isFinite(minutes) ? Math.min(240, Math.max(15, minutes)) : 30
  const title = (input.meetingTitle?.trim().replace(/\s+/g, " ") || `Meeting with ${firstName(name)}`).slice(0, 120)
  return { title, durationMinutes, from, to }
}

/** A check-back no sooner than this after the request (the link has barely gone), and no later than two weeks. */
const CHECK_BACK_MIN_AHEAD_MIN = 30
const CHECK_BACK_MAX_DAYS = 14

/** The check-back the user asked for, checked: a real time, far enough ahead, and something to ask. */
function checkBackFrom(input: CallInput, local: string, timeZone: string): OutboundCallDoc["checkBack"] {
  const c = input.checkBack
  if (!c) return undefined
  const at = parseProposedTime(c.at)
  if (!at) throw new OutboundError("I need the time to check back as a date and a time.", 400)
  if (at <= local) throw new OutboundError(`${spokenWhen(at)} has already passed. When should I check back?`, 400)
  if (at < addMinutes(local, CHECK_BACK_MIN_AHEAD_MIN)) throw new OutboundError("That's too soon to check back: they'll barely have the message. Pick a time at least half an hour from now.", 400)
  if (at > addMinutes(local, CHECK_BACK_MAX_DAYS * 24 * 60)) throw new OutboundError("I can check back within the next two weeks. Pick an earlier time.", 400)
  const ask = (c.ask ?? "").trim().replace(/\s+/g, " ").slice(0, 300)
  if (ask.length < 5) throw new OutboundError("What should I ask them when I check back?", 400)
  return { at, dueAt: localToInstant(at, timeZone), ask, onlyIfUnanswered: Boolean(c.onlyIfUnanswered), status: "scheduled" }
}

/** Vets the request, writes the call, and asks the provider to dial. Throws OutboundError with a sentence she can say. */
export async function startCall(db: Db, session: SessionDoc, input: CallInput, deps: StartDeps): Promise<OutboundCallDoc> {
  const reason = await unavailableReason(db, session)
  if (reason) throw new OutboundError(reason, 403)
  const setup = (await voiceSetup(db))!
  const now = deps.now ?? new Date()
  const local = nowLocal(deps.timeZone, now)
  const today = local.slice(0, 10)
  const line = lineOf(setup)!
  const message = input.message.trim().replace(/\s+/g, " ").slice(0, 600)
  if (!input.name.trim() || !message) throw new OutboundError("I need a name and what to tell them.", 400)
  // The connected account's own name: the sandbox's owner is someone else.
  const owner = { ...deps.workspace.owner(), name: session.google?.name?.trim() || deps.workspace.owner().name }
  const { name, phone, email, channels, note, saved } = await resolveReach(db, session, input, { workspace: deps.workspace, timeZone: deps.timeZone, link: line.kind === "link" })
  // The meeting, and times she may offer, from the calendar as it is right now.
  const meeting = await meetingFor(input, deps.workspace, name, email, local)

  const col = collections(db).outboundCalls
  const dayStart = new Date(now.getTime() - DAY_MS)
  // The same person by number or by address (a link may have gone by email only, another by WhatsApp only),
  // including the address that came with this number earlier today, and the other way round.
  const today24h = { sessionId: session._id, createdAt: { $gte: dayStart }, status: { $ne: "failed" as const } }
  const byReach = (phones: (string | null | undefined)[], emails: (string | undefined)[]) => [
    ...[...new Set(phones.filter(Boolean))].map((p) => ({ "contact.phone": p })),
    ...[...new Set(emails.filter(Boolean))].map((e) => ({ "contact.email": e })),
  ]
  const seen = await col.find({ ...today24h, $or: byReach([phone], [email]) }, { projection: { contact: 1 } }).toArray()
  const [monthSecs, todayCount, contactToday] = await Promise.all([
    monthSeconds(db, now),
    col.countDocuments(today24h),
    col.countDocuments({ ...today24h, $or: byReach([phone, ...seen.map((c) => c.contact.phone)], [email, ...seen.map((c) => c.contact.email)]) }),
  ])
  const problem = startProblem({ localNow: local, monthSecs, todayCount, contactToday, reserveSecs: input.short ? CONFIRM_CALL_SECS : MAX_CALL_SECS, link: line.kind === "link" })
  if (problem) throw new OutboundError(problem, 429)
  if (!(await hitLimit(db, "outbound-start", session._id, 12, DAY_MS, now.getTime())).ok) throw new OutboundError("That's a lot of calls today. More tomorrow.", 429)

  const schedule = scheduleFrom(input, local, name)
  const wanted = wantedFrom(input, local, meeting, schedule?.durationMinutes)
  const checkBack = checkBackFrom(input, local, deps.timeZone)
  const mayReschedule = Boolean(input.mayReschedule) || input.purpose === "reschedule" || Boolean(wanted) || Boolean(schedule)
  let options: { start: string; end: string }[] = []
  if (schedule) {
    // The user's open times in the days asked for: one a day, up to four, working hours.
    const events = await deps.workspace.listEvents({ from: `${schedule.from}T00:00`, to: `${schedule.to}T23:59` }).catch(() => [])
    options = findFreeSlots(events, { fromDate: schedule.from, toDate: schedule.to, durationMinutes: schedule.durationMinutes, dayStart: "09:00", dayEnd: "18:00", now: local, max: 4, perDay: 1 }).filter((o) => o.start !== wanted?.start)
  } else if (mayReschedule) {
    const toDate = addMinutes(local, 5 * 24 * 60).slice(0, 10)
    const events = await deps.workspace.listEvents({ from: `${today}T00:00`, to: `${toDate}T23:59` }).catch(() => [])
    const duration = meeting ? Math.max(15, minutesBetween(meeting.start, meeting.end)) : 30
    options = findFreeSlots(events.filter((e) => e.id !== meeting?.id), { fromDate: today, toDate, durationMinutes: duration, dayStart: "09:00", dayEnd: "18:00", now: local, max: 3, perDay: 1 }).filter((o) => o.start !== wanted?.start)
  }

  const script = scriptFor({ userName: owner.name, contactName: name, purpose: input.purpose, message, meeting, mayReschedule, options, wanted, ...(schedule && { schedule }) })
  const doc: OutboundCallDoc = {
    _id: `oc_${randomBytes(6).toString("hex")}`,
    sessionId: session._id,
    mode: modeOf(session),
    ...(session.google?.sub && { account: session.google.sub }),
    contact: { ...(saved && { id: saved._id }), ...(email && { email }), name, phone: phone ?? "" },
    purpose: input.purpose,
    message,
    ...(meeting && { meeting }),
    mayReschedule,
    options,
    ...(wanted && { wanted }),
    ...(checkBack && { checkBack }),
    ...(schedule && { schedule }),
    ...(input.checksBackOn && { checksBackOn: input.checksBackOn }),
    script,
    status: "queued",
    timeZone: deps.timeZone,
    createdAt: now,
    updatedAt: now,
    expiresAt: new Date(now.getTime() + KEEP_MS),
  }
  await col.insertOne(doc)

  const settings = await collections(db).callSettings.findOne({ _id: session._id }, { projection: { voice: 1 } })
  // Only the voice is overridden (the agent allows nothing else); a short call is short by its script.
  const override = { ...(settings?.voice && { tts: { voice_id: settings.voice } }) }
  const variables = variablesFor({
    callId: doc._id,
    // "Arpit's assistant", "Hi Priya": first names, as people say them.
    userName: firstName(owner.name),
    contactName: firstName(name),
    purpose: purposeLine(input.purpose, meeting, today, wanted, schedule),
    message,
    ...(schedule && scheduleVariables(schedule)),
    ...(meeting && { meeting: { title: meeting.title, when: spokenWhen(meeting.start, today) } }),
    mayReschedule,
    options: options.map((o) => spokenWhen(o.start, today)),
    ...(wanted && { wanted: spokenWhen(wanted.start, today) }),
    today: todayLine(local),
    weekday: weekdayOf(today),
    timeZone: deps.timeZone,
  })
  // What the agent reads at the start of the call, kept so the SIP path can hand it over when ElevenLabs asks.
  await col.updateOne({ _id: doc._id }, { $set: { initiation: { variables, override } } })
  if (line.kind === "link") return sendTalkLink(db, { ...doc, initiation: { variables, override } }, { session, userName: owner.name, today, baseUrl: setup.baseUrl, now, channels, note, workspace: deps.workspace })
  try {
    let set: Partial<OutboundCallDoc>
    if (line.kind === "eleven") {
      const r = await (deps.place ?? placeCall)({ agentId: setup.agentId, phoneNumberId: line.phoneNumberId, to: phone!, variables, override })
      if (!r.success) throw new AgentsError(r.message || "The call couldn't be placed.", 502)
      set = { provider: "eleven", conversationId: r.conversation_id ?? undefined, callSid: r.callSid ?? undefined }
    } else {
      const base = setup.baseUrl
      const r = await (deps.dial ?? dial)(twilioConfig()!, { to: phone!, url: `${base}/api/voice/twiml/${doc._id}?k=${scriptToken(doc._id, toolSecret() ?? "")}`, statusUrl: `${base}/api/voice/status`, ringSeconds: 25 })
      set = { provider: line.kind, callSid: r.sid, carrierStatus: r.status }
    }
    await col.updateOne({ _id: doc._id }, { $set: { ...set, status: "calling", startedAt: now, updatedAt: now } })
    return { ...doc, ...set, status: "calling", startedAt: now }
  } catch (err) {
    const error = err instanceof Error ? err.message : "The call couldn't be placed."
    await col.updateOne({ _id: doc._id }, { $set: { status: "failed", error: error.slice(0, 300), updatedAt: new Date(), ...(doc.checkBack && NOTHING_TO_CHECK) } })
    console.error("[vaani] outbound call failed to start:", error)
    throw new OutboundError(/verified/i.test(error) ? "The phone line can only call numbers verified with it (it's a trial line)." : "The call couldn't be placed right now.", 502)
  }
}

/** The first message never went: there's nothing to check back on. */
const NOTHING_TO_CHECK = { "checkBack.status": "skipped", "checkBack.note": "The first message didn't go through, so there's nothing to check back on." }

// ---- The link path: WhatsApp a link, they talk to the agent in the browser ----

export const TALK_HOURS = 24
/** Starts allowed per link (a dropped connection can be reopened, a link can't be farmed). */
const TALK_STARTS = 6

/** What the message says it's about: "the Design review tomorrow at 4 pm", "a quick question". */
function aboutLine(call: Pick<OutboundCallDoc, "meeting" | "purpose">, today: string): string {
  if (call.meeting) return `the ${call.meeting.title} ${spokenWhen(call.meeting.start, today)}`
  return call.purpose === "ask" ? "a quick question" : call.purpose === "reschedule" ? "moving a meeting" : "a quick message"
}

/**
 * The meeting's Meet link, for someone the meeting already invites: a reminder then carries the link to
 * join. Anyone else (not a guest, or no address to check against) never gets it.
 */
async function meetLinkFor(doc: OutboundCallDoc, workspace: Workspace): Promise<string | undefined> {
  const email = doc.contact.email?.trim().toLowerCase()
  if (!doc.meeting || !email) return undefined
  const event = await workspace.getEvent(doc.meeting.id).catch(() => null)
  if (!event?.joinUrl || !event.attendees?.some((a) => a.trim().toLowerCase() === email)) return undefined
  return event.joinUrl
}

async function sendTalkLink(db: Db, doc: OutboundCallDoc, p: { session: SessionDoc; userName: string; today: string; baseUrl: string; now: Date; channels: TalkChannel[]; note?: string; workspace: Workspace }): Promise<OutboundCallDoc> {
  const col = collections(db).outboundCalls
  const token = talkToken()
  const url = `${p.baseUrl}/talk/${token}`
  const expiresAt = new Date(p.now.getTime() + TALK_HOURS * 60 * 60_000)
  const joinUrl = await meetLinkFor(doc, p.workspace)
  const words = { userName: p.userName, contactName: doc.contact.name, about: aboutLine(doc, p.today), url, hours: TALK_HOURS, ...(joinUrl && { joinUrl }) }
  // WhatsApp can't be sent for the user: it opens with the message filled in, and they tap Send.
  const whatsappUrl = p.channels.includes("whatsapp") && doc.contact.phone ? waLink(doc.contact.phone, talkMessage(words)) : undefined
  let emailedAt: Date | undefined
  let emailError: string | undefined
  if (p.channels.includes("email") && doc.contact.email) {
    try {
      const mail = talkEmail(words)
      const sent = await p.workspace.sendEmail({ to: doc.contact.email, subject: mail.subject, body: mail.body })
      emailedAt = p.now
      // They may answer by writing back instead of opening the link: the user hears about that too.
      await trackReply(db, p.session, { id: sent.id, to: doc.contact.email, subject: mail.subject, callId: doc._id, names: { [doc.contact.email]: doc.contact.name } }, p.now).catch((err) => console.warn("[vaani] reply tracking failed:", err instanceof Error ? err.message : err))
    } catch (err) {
      emailError = err instanceof Error ? err.message : "The email couldn't be sent."
      console.error("[vaani] talk link email failed:", emailError)
    }
  }
  if (!emailedAt && !whatsappUrl) {
    await col.updateOne({ _id: doc._id }, { $set: { provider: "link", status: "failed", error: (emailError ?? "Nothing to send it with.").slice(0, 300), updatedAt: new Date(), ...(doc.checkBack && NOTHING_TO_CHECK) } })
    throw new OutboundError(`The email to ${firstName(doc.contact.name)} couldn't be sent right now.`, 502)
  }
  // The email failed but WhatsApp is ready: the link still goes, and the user hears the email didn't.
  const note = [p.note, emailError && `The email to ${firstName(doc.contact.name)} didn't go through, so it's WhatsApp only.`].filter(Boolean).join(" ") || undefined
  const talk = { token, url, sentAt: p.now, expiresAt, channels: p.channels, ...(emailedAt && { emailedAt }), ...(whatsappUrl && { whatsappUrl }), ...(note && { note }) }
  await col.updateOne({ _id: doc._id }, { $set: { provider: "link", talk, status: "calling", startedAt: p.now, updatedAt: p.now } })
  return { ...doc, provider: "link", talk, status: "calling", startedAt: p.now }
}

/** The talk page's view of a link: who's asking, about what, and whether it can still be used. */
export async function talkFor(db: Db, token: string, now = new Date()) {
  if (!isTalkToken(token)) return null
  const call = await collections(db).outboundCalls.findOne({ "talk.token": token })
  if (!call?.talk) return null
  const session = await collections(db).sessions.findOne({ _id: call.sessionId }, { projection: { "google.name": 1 } })
  const userName = firstName(session?.google?.name?.trim() || "Your contact")
  const today = nowLocal(call.timeZone, now).slice(0, 10)
  // Settled without a conversation (never opened in time, or nobody spoke): to them, the link simply expired.
  const state = call.status === "calling" || call.status === "queued" ? (call.talk.expiresAt < now ? "expired" : "open") : call.status === "no_answer" || call.status === "failed" ? "expired" : "done"
  return { state: state as "open" | "expired" | "done", userName, contactName: firstName(call.contact.name), about: aboutLine(call, today), expiresAt: call.talk.expiresAt.toISOString() }
}

export class TalkError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

/** A browser asks to start talking: a one-time URL to the agent, with this call's variables. */
export async function startTalk(db: Db, token: string, deps: { signed?: typeof signedUrl; conversation?: typeof getConversation } = {}, now = new Date()) {
  if (!isTalkToken(token)) throw new TalkError("This link isn't valid.", 404)
  const col = collections(db).outboundCalls
  const call = await col.findOne({ "talk.token": token })
  if (!call?.talk) throw new TalkError("This link isn't valid.", 404)
  if (call.status === "no_answer" || call.status === "failed" || call.talk.expiresAt < now) throw new TalkError("This link has expired.", 410)
  if (call.status !== "calling" && call.status !== "queued") throw new TalkError("This conversation is already over. Thank you!", 410)
  if ((call.talk.starts ?? 0) >= TALK_STARTS) throw new TalkError("This link has been used too many times.", 429)
  // A conversation already on it: still going (another tab), or over (then the sweep settles it).
  if (call.conversationId) {
    const conv = await (deps.conversation ?? getConversation)(call.conversationId).catch(() => null)
    if (conv && (conv.status === "in-progress" || conv.status === "initiated" || conv.status === "processing")) throw new TalkError("You're already talking to Vaani in another window.", 409)
    if (conv && conv.status === "done" && (conv.transcript ?? []).some((t) => t.role === "user" && t.message?.trim())) throw new TalkError("This conversation is already over. Thank you!", 410)
    await col.updateOne({ _id: call._id }, { $unset: { conversationId: 1 } })
  }
  const setup = await voiceSetup(db)
  if (!setup?.agentId) throw new TalkError("Vaani isn't available right now.", 503)
  // Both at once (the person is watching "connecting"). A link is opened hours after it was sent:
  // the meeting as the calendar has it now, and "today" as it is now.
  const [{ signed_url }, now_] = await Promise.all([(deps.signed ?? signedUrl)(setup.agentId), currentMeeting(db, call)])
  const gone = now_ === "gone" || Boolean(call.meetingGone)
  const meeting = now_ && now_ !== "gone" ? now_ : null
  const started = await col.findOneAndUpdate(
    { _id: call._id, $or: [{ "talk.starts": { $exists: false } }, { "talk.starts": { $lt: TALK_STARTS } }] },
    { $inc: { "talk.starts": 1 }, $set: { "talk.openedAt": call.talk.openedAt ?? now, updatedAt: now, ...(meeting && { meeting }), ...(gone && { meetingGone: true }) } },
    { returnDocument: "after" },
  )
  if (!started) throw new TalkError("This link has been used too many times.", 429)
  const override = call.initiation?.override as { tts?: { voice_id?: string } } | undefined
  // The browser sees this conversation's variables, so the call id it carries is signed: the agent's
  // tools only act on the call it was made for, never on an id someone typed in.
  const callRef = talkCallRef(call._id, call.talk.token, started.talk?.starts ?? 1)
  const vars = call.initiation?.variables
  // Links sent before the agent knew the weekday or a wanted time, or used a full name, get them now.
  const dynamicVariables: Record<string, string> = { ...(vars ? { ...vars, ...(vars.user_name && { user_name: firstName(vars.user_name) }), ...timeVariables({ ...call, ...(meeting && { meeting }), ...(gone && { meetingGone: true }) }, nowLocal(call.timeZone, now)) } : {}), call_id: callRef }
  return {
    signedUrl: signed_url,
    dynamicVariables,
    ...(override?.tts?.voice_id && { overrides: { tts: { voiceId: override.tts.voice_id } } }),
  }
}

/**
 * The meeting as the calendar has it now: moved since the link went out, or deleted ("gone").
 * Null when unchanged, or when the calendar can't be read right now (then what was sent stands).
 */
async function currentMeeting(db: Db, call: OutboundCallDoc): Promise<OutboundCallDoc["meeting"] | "gone" | null> {
  if (!call.meeting) return null
  const session = await collections(db).sessions.findOne({ _id: call.sessionId })
  if (!session) return null
  let e: CalendarEvent
  try {
    e = await buildWorkspace(session, call.timeZone).getEvent(call.meeting.id)
  } catch (err) {
    // "Not found" (Google, also for a deleted event) or "No event with id" (the demo calendar).
    return /not found|no event with id/i.test(err instanceof Error ? err.message : "") ? "gone" : null
  }
  if (e.start === call.meeting.start && e.end === call.meeting.end && e.title.slice(0, 120) === call.meeting.title) return null
  return { id: e.id, title: e.title.slice(0, 120), start: e.start, end: e.end }
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const weekdayOf = (day: string) => WEEKDAYS[new Date(`${day}T12:00:00Z`).getUTCDay()]
/** "Friday 2026-10-02, 00:15": the weekday too, so "tomorrow" said after midnight can be pinned down. */
const todayLine = (local: string) => `${weekdayOf(local.slice(0, 10))} ${local.slice(0, 10)}, ${local.slice(11, 16)}`

/** Finding a time: the meeting line and the rule for times, in place of a meeting to move. */
const scheduleVariables = (s: NonNullable<OutboundCallDoc["schedule"]>) => ({
  meetingLine: `none yet: you're finding a time for the ${s.title} (${s.durationMinutes} minutes)`,
  rule: "offer the open times; if they suggest another, check it with check_time first; once they pick one, say you'll confirm with the user and report it as reschedule with that time",
})

/** The agent's variables that depend on the clock, said relative to now ("tomorrow" sent last night is "today"). */
function timeVariables(call: OutboundCallDoc, local: string): Record<string, string> {
  const today = local.slice(0, 10)
  // Deleted from the calendar since: nothing to remind about or move; she says she'll check with the user.
  if (call.meetingGone && call.meeting) {
    return {
      purpose: `pass on the message, but the ${call.meeting.title} has since been taken out of the calendar: don't remind them of it, confirm it, or move it; if they ask, say you'll check and get back`,
      meeting: `${call.meeting.title} (no longer in the calendar)`,
      options: "none to offer; say you'll check",
      wanted: "none",
      reschedule_rule: "don't offer to move it; if they ask, say you'll check and get back",
      today: todayLine(local),
      weekday: weekdayOf(today),
    }
  }
  // The time the user asked for, while it's still ahead, and not where the meeting already is (moved by hand since).
  const wanted = call.wanted && call.wanted.start > local && call.wanted.start !== call.meeting?.start ? call.wanted : undefined
  const alreadyThere = Boolean(call.wanted && call.meeting && call.wanted.start === call.meeting.start)
  const v = variablesFor({
    callId: call._id,
    userName: "",
    contactName: "",
    purpose: alreadyThere && call.meeting ? `let them know the ${call.meeting.title} has already been moved to ${spokenWhen(call.meeting.start, today)}` : purposeLine(call.purpose, call.meeting, today, wanted, call.schedule),
    message: call.message,
    ...(call.schedule && scheduleVariables(call.schedule)),
    ...(call.meeting && { meeting: { title: call.meeting.title, when: `${spokenWhen(call.meeting.start, today)}${call.meeting.end <= local ? " (already over)" : ""}` } }),
    mayReschedule: call.mayReschedule,
    // Times she may offer that have since passed are offered no more.
    options: call.options.filter((o) => o.start > local).map((o) => spokenWhen(o.start, today)),
    ...(wanted && { wanted: spokenWhen(wanted.start, today) }),
    today: todayLine(local),
    weekday: weekdayOf(today),
    timeZone: call.timeZone,
  })
  return { purpose: v.purpose, meeting: v.meeting, options: v.options, wanted: v.wanted, reschedule_rule: v.reschedule_rule, today: v.today, weekday: v.weekday }
}

/** "oc_<id>~<start>~<hmac>": the call id a talk-link conversation carries, signed with the tool secret. */
export function talkCallRef(callId: string, token: string, start: number): string {
  return `${callId}~${start}~${refMac(callId, token, start)}`
}
const refMac = (callId: string, token: string, start: number) => createHmac("sha256", toolSecret() ?? "").update(`${callId}|${token}|${start}`).digest("base64url").slice(0, 22)

/** The tool secret, if it's long enough to be one (a short one is treated as not set). */
export function toolSecret(): string | null {
  const s = process.env.VOICE_TOOL_SECRET
  return s && s.length >= 32 ? s : null
}

/** The browser is connected: the conversation id, so the sweep and the webhook can settle the call. */
export async function talkStarted(db: Db, token: string, conversationId: unknown, now = new Date(), deps: { conversation?: typeof getConversation; wait?: (ms: number) => Promise<void> } = {}): Promise<boolean> {
  if (!isTalkToken(token) || typeof conversationId !== "string" || !/^conv_[A-Za-z0-9]{8,64}$/.test(conversationId)) return false
  // Only a conversation with our own agent is followed (anyone can make one with another agent and send its id).
  const setup = await voiceSetup(db)
  if (!setup?.agentId) return false
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  let agent: string | undefined
  for (let i = 0; i < 3 && !agent; i++) {
    if (i) await wait(1000 * i) // it can take a moment to be listed
    agent = (await (deps.conversation ?? getConversation)(conversationId).catch(() => null))?.agent_id
  }
  if (agent !== setup.agentId) return false
  // Never over another live conversation (two tabs racing): the first one to connect is the one followed.
  const r = await collections(db).outboundCalls.updateOne(
    { "talk.token": token, status: { $in: ["calling", "queued"] }, $or: [{ conversationId: { $exists: false } }, { conversationId }] },
    { $set: { conversationId, agentJoinedAt: now, updatedAt: now } },
  )
  return r.matchedCount === 1
}

// ---- Tools the agent calls while on the line ----

export function toolKeyOk(given: string | null): boolean {
  const secret = toolSecret()
  if (!secret || !given) return false
  const a = Buffer.from(given)
  const b = Buffer.from(secret)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * The call a tool request is about. A talk link's conversation runs in someone's browser, so its id
 * must carry the signature made when it started; a phone call (started by the server) has the plain id.
 */
async function liveCall(db: Db, callId: unknown): Promise<OutboundCallDoc> {
  const m = typeof callId === "string" ? /^(oc_[a-f0-9]{12})(?:~(\d{1,3})~([A-Za-z0-9_-]{22}))?$/.exec(callId) : null
  const call = m ? await collections(db).outboundCalls.findOne({ _id: m[1] }) : null
  if (!m || !call) throw new OutboundError("Unknown call.", 404)
  if (call.provider === "link") {
    const given = m[3] ? Buffer.from(m[3]) : null
    const expected = call.talk && m[2] ? Buffer.from(refMac(call._id, call.talk.token, Number(m[2]))) : null
    if (!given || !expected || given.length !== expected.length || !timingSafeEqual(given, expected)) throw new OutboundError("Unknown call.", 404)
  }
  if (call.status !== "calling" && call.status !== "queued") throw new OutboundError("That call is over.", 409)
  return call
}

/** Times the agent may check on one call (each reads the calendar). */
const MAX_TIME_CHECKS = 8
/** How far ahead a suggested time may be. */
const CHECK_AHEAD_DAYS = 14

/** check_time: is the suggested time free for the user? Says so, with the times she may offer instead. */
export async function toolCheckTime(db: Db, body: { call_id?: unknown; date?: unknown; time?: unknown }, now = new Date()): Promise<{ free: boolean; say: string }> {
  const call = await liveCall(db, body.call_id)
  const start = parseProposedTime(`${String(body.date ?? "").trim()} ${String(body.time ?? "").trim()}`)
  if (!start) return { free: false, say: "That isn't a time I can check. Ask for the day and the time." }
  const session = await collections(db).sessions.findOne({ _id: call.sessionId })
  if (!session) throw new OutboundError("Unknown call.", 404)
  const local = nowLocal(call.timeZone, now)
  if (start < local) return { free: false, say: "That time has already passed. Ask for a time later than now." }
  if (start > addMinutes(local, CHECK_AHEAD_DAYS * 24 * 60)) return { free: false, say: "That's too far ahead for me to check. Ask for a time in the next two weeks." }
  // Each check reads the calendar: a few per call is plenty for a real conversation.
  const counted = await collections(db).outboundCalls.updateOne({ _id: call._id, $or: [{ timeChecks: { $exists: false } }, { timeChecks: { $lt: MAX_TIME_CHECKS } }] }, { $inc: { timeChecks: 1 } })
  if (counted.modifiedCount === 0) return { free: false, say: "Say you'll check with them and get back about the time." }
  const end = endFor(start, call.meeting, call.schedule?.durationMinutes)
  const ws = buildWorkspace(session, call.timeZone)
  const day = start.slice(0, 10)
  const events = await ws.listEvents({ from: `${day}T00:00`, to: `${day}T23:59` }).catch(() => null)
  const today = local.slice(0, 10)
  const alternatives = call.options.length ? ` Times that are open: ${call.options.map((o) => spokenWhen(o.start, today)).join("; ")}.` : ""
  if (!events) return { free: false, say: "I can't see the calendar right now. Say you'll check and get back to them." }
  const clashes = findConflicts(events, start, end, call.meeting?.id)
  const hour = Number(start.slice(11, 13))
  const offHours = hour < 8 || hour >= 21
  await collections(db).outboundCalls.updateOne({ _id: call._id }, { $set: { "outcome.proposedStart": start, "outcome.proposedEnd": end, "outcome.free": clashes.length === 0 && !offHours, updatedAt: new Date() } })
  // The day by name as well ("tomorrow" heard after midnight could be either day): read it back to them.
  const when = spokenWhen(start)
  if (clashes.length) return { free: false, say: `${when} clashes with something in the calendar.${alternatives}` }
  if (offHours) return { free: false, say: `${when} is outside working hours.${alternatives}` }
  return { free: true, say: `${when} looks open. Say the day and time back to them, and that you'll confirm with ${firstName(session.google?.name?.trim() || "the user")} and get back.` }
}

/** report_outcome: what happened, in the agent's own words, saved before the line drops. */
export async function toolReportOutcome(db: Db, body: { call_id?: unknown; outcome?: unknown; proposed_time?: unknown; notes?: unknown }): Promise<{ ok: true }> {
  const call = await liveCall(db, body.call_id)
  const kind = asOutcome(body.outcome) ?? "unknown"
  const proposedStart = kind === "reschedule" ? (parseProposedTime(body.proposed_time) ?? call.outcome?.proposedStart) : undefined
  const notes = typeof body.notes === "string" ? body.notes.trim().replace(/\s+/g, " ").slice(0, 300) : ""
  const outcome: OutboundCallDoc["outcome"] = {
    kind,
    ...(proposedStart && { proposedStart, proposedEnd: endFor(proposedStart, call.meeting, call.schedule?.durationMinutes) }),
    ...(proposedStart && call.outcome?.proposedStart === proposedStart && call.outcome.free !== undefined && { free: call.outcome.free }),
    ...(notes && { notes }),
  }
  await collections(db).outboundCalls.updateOne({ _id: call._id }, { $set: { outcome, reported: true, updatedAt: new Date() } })
  return { ok: true }
}

// ---- After the call ----

/**
 * The provider's record of the finished call becomes the outcome, a change
 * waiting for the user's yes (a reschedule), and a call-back that tells them.
 * Idempotent: a webhook and a poll may both deliver it.
 */
export async function finishCall(db: Db, call: OutboundCallDoc, conv: Conversation, now = new Date()): Promise<OutboundCallDoc | null> {
  const col = collections(db).outboundCalls
  const settled = settle(call, conv)
  const claimed = await col.findOneAndUpdate(
    { _id: call._id, status: { $in: ["queued", "calling"] } },
    {
      $set: {
        status: settled.status,
        durationSecs: settled.durationSecs,
        transcript: settled.transcript,
        ...(settled.summary && { summary: settled.summary }),
        outcome: settled.outcome,
        endedAt: now,
        updatedAt: now,
        // What follows (the change, the call-back, telling the user) is owed until it's done; see followThrough.
        followPending: true,
        followLease: new Date(now.getTime() + FOLLOW_LEASE_MS),
      },
    },
    { returnDocument: "after" },
  )
  if (!claimed) return null
  return followThrough(db, claimed, now)
}

/** How long one worker owns a call's follow-through before a sweep may take it over. */
const FOLLOW_LEASE_MS = 90_000

/**
 * After a call is settled: the change to approve, the call-back that tells the user, and the
 * notification. Runs under a lease, and reuses what an earlier, interrupted run already made, so a
 * crash half way (a Mongo error, the function cut off) is finished by the next sweep, once.
 */
async function followThrough(db: Db, claimed: OutboundCallDoc, now: Date): Promise<OutboundCallDoc> {
  const col = collections(db).outboundCalls
  const done = async (set: Record<string, unknown> = {}) => {
    await col.updateOne({ _id: claimed._id }, { $set: { ...set, updatedAt: now }, $unset: { followPending: "", followLease: "" } })
  }
  const session = await collections(db).sessions.findOne({ _id: claimed.sessionId })
  if (!session) {
    await done()
    return claimed
  }
  const today = nowLocal(claimed.timeZone, now).slice(0, 10)
  // Replaced by a check-back's fresh link before anyone opened it: that one reports back, not this.
  if (claimed.supersededBy) {
    await done()
    return claimed
  }

  // A confirmation call just reports back; nothing more to decide.
  if (claimed.confirms) {
    const told = claimed.status === "done" || claimed.status === "voicemail"
    await col.updateOne({ _id: claimed.confirms }, { $set: { "followUp.status": told ? "told" : "approved", updatedAt: now } })
    await done()
    if (!told) await notify(db, session, { key: `${claimed._id}:unconfirmed`, title: `Couldn't reach ${firstName(claimed.contact.name)}`, body: "The confirmation call didn't connect. Tell them yourself, or ask me to try again.", url: "/chat" })
    return claimed
  }

  // A reschedule becomes a proposal: the same card, undo log and clash checks as every other change.
  let proposalId: string | undefined
  const o = claimed.outcome!
  // They said yes to the time the user asked for: that's the move to approve.
  // (With no meeting on the call, the one with them is looked for next, as for any reschedule.)
  if (o.kind === "agreed" && claimed.wanted && !o.proposedStart) {
    Object.assign(o, { kind: "reschedule", proposedStart: claimed.wanted.start, proposedEnd: claimed.wanted.end })
    await col.updateOne({ _id: claimed._id }, { $set: { outcome: o } })
  }
  // They asked to move a meeting the call didn't carry: find it now, so there's a change to approve.
  if (o.kind === "reschedule" && o.proposedStart && !claimed.meeting && !claimed.schedule) {
    const found = await meetingWith(buildWorkspace(session, claimed.timeZone), claimed.contact.name, claimed.contact.email, nowLocal(claimed.timeZone, now)).catch(() => undefined)
    if (found) {
      const proposedEnd = endFor(o.proposedStart, found)
      await col.updateOne({ _id: claimed._id }, { $set: { meeting: found, "outcome.proposedEnd": proposedEnd } })
      claimed.meeting = found
      o.proposedEnd = proposedEnd
    }
  }
  const localNow = nowLocal(claimed.timeZone, now)
  // Deleted from the calendar (before or during the talk): there's nothing to move.
  if (o.kind === "reschedule" && claimed.meeting && !claimed.followProposalId && !claimed.meetingGone && (await currentMeeting(db, claimed)) === "gone") {
    claimed.meetingGone = true
    await col.updateOne({ _id: claimed._id }, { $set: { meetingGone: true } })
  }
  // A time that's already behind us (the agent let it through, or the analysis guessed a year) can't be approved: it's reported, not proposed.
  let changeReady: boolean | undefined
  if (claimed.followProposalId) {
    // An earlier run made the change before it was cut off.
    proposalId = claimed.followProposalId
    changeReady = true
  } else if (o.kind === "reschedule" && o.proposedStart && o.proposedStart > localNow && claimed.schedule) {
    // A time to meet was found: booking it, with them invited (and a Meet link), is the user's yes.
    changeReady = false
    try {
      const p = await propose(db, session, {
        source: "call",
        sourceLabel: `Conversation with ${firstName(claimed.contact.name)}`,
        tool: "create_event",
        input: {
          title: claimed.schedule.title,
          date: o.proposedStart.slice(0, 10),
          startTime: o.proposedStart.slice(11, 16),
          durationMinutes: claimed.schedule.durationMinutes,
          ...(claimed.contact.email && { attendees: [claimed.contact.email] }),
          meet: true,
        },
        notify: false,
      })
      proposalId = p._id
      changeReady = true
      await col.updateOne({ _id: claimed._id }, { $set: { followProposalId: p._id } })
      if (!/Couldn't check/.test(p.warning ?? "")) await col.updateOne({ _id: claimed._id }, { $set: { "outcome.free": !/Clashes with/.test(p.warning ?? "") } })
    } catch (err) {
      console.error("[vaani] booking proposal failed:", err instanceof Error ? err.message : err)
    }
  } else if (o.kind === "reschedule" && o.proposedStart && o.proposedStart > localNow && claimed.meeting && !claimed.meetingGone) {
    changeReady = false
    try {
      const p = await propose(db, session, {
        source: "call",
        sourceLabel: claimed.provider === "link" ? `Conversation with ${firstName(claimed.contact.name)}` : `Call with ${firstName(claimed.contact.name)}`,
        tool: "update_event",
        input: { eventId: claimed.meeting.id, newDate: o.proposedStart.slice(0, 10), newStartTime: o.proposedStart.slice(11, 16) },
        notify: false,
      })
      proposalId = p._id
      changeReady = true
      await col.updateOne({ _id: claimed._id }, { $set: { followProposalId: p._id } })
      // The calendar as it is now, checked in code, wins over what check_time said during the call.
      if (!/Couldn't check/.test(p.warning ?? "")) await col.updateOne({ _id: claimed._id }, { $set: { "outcome.free": !/Clashes with/.test(p.warning ?? "") } })
    } catch (err) {
      console.error("[vaani] reschedule proposal failed:", err instanceof Error ? err.message : err)
    }
  }
  const fresh = (await col.findOne({ _id: claimed._id })) ?? claimed
  // Something they said they'd do ("He'll test it tonight"): kept as their promise, dated from today.
  if (o.notes && soundsLikePromise(o.notes) && !claimed.followProposalId) {
    await addPromise(db, session, { who: "them", what: o.notes, due: dueFrom(o.notes, today), person: { name: claimed.contact.name, ...(claimed.contact.email && { email: claimed.contact.email }), ...(claimed.contact.phone && { phone: claimed.contact.phone }) }, source: "conversation", sourceRef: claimed._id }, now).catch(() => null)
  }
  const lines = callbackFor(fresh, today, { localNow, changeReady })
  // Checking back: "I checked back with Yagnik.", so it's clear which conversation this is.
  if (claimed.checksBackOn) lines.say = lines.say.replace(/^I spoke to /, "I checked back with ")
  // One of several people sent the same message: reported together, unless a decision waits on this one.
  if (claimed.groupId && !lines.question && !proposalId) {
    await done({ followUp: { status: "none" } })
    await settleGroup(db, claimed.groupId, now)
    return (await col.findOne({ _id: claimed._id })) ?? claimed
  }
  let callbackId = claimed.followCallbackId
  if (!callbackId) {
    callbackId = await callbackBriefing(db, session, fresh, { ...lines, proposalIds: proposalId ? [proposalId] : [] }, now)
    await col.updateOne({ _id: claimed._id }, { $set: { followCallbackId: callbackId } })
  }
  // Done before ringing and notifying: a crash after this never makes a second call-back or change.
  await done({ followUp: { ...(proposalId && { proposalId }), callbackId, status: proposalId ? "waiting" : "none" } })

  // Ring the phone only when there's something to decide, and never at night (a link opened at 2 am):
  // then the notification is enough, and the change waits on Today.
  const apns = apnsConfig()
  if (apns && lines.question && ringable(localNow)) await ringPhones(db, session._id, { id: callbackId }, createVoipSender(apns)).catch(() => 0)
  const who = firstName(claimed.contact.name)
  await notify(db, session, {
    key: `${claimed._id}:outcome`,
    title: lines.question ? (claimed.schedule ? `${who} picked a time` : `${who} suggested another time`) : claimed.provider === "link" ? (claimed.status === "no_answer" ? `${who} didn't open the link` : `Talked to ${who}`) : `Called ${who}`,
    body: lines.say.slice(0, 180),
    url: proposalId ? "/chat?review=1" : "/chat",
  })
  return (await col.findOne({ _id: claimed._id })) ?? claimed
}

/** The user's phone may ring for a decision: their waking hours, as for calls to others. */
export const ringable = (localNow: string) => {
  const hour = Number(localNow.slice(11, 13))
  return hour >= CALL_HOURS.from && hour < CALL_HOURS.to
}

/** Tells the user on their phone and browsers (once per `key`: a retried follow-through never says it twice). */
async function notify(db: Db, session: SessionDoc, p: { title: string; body: string; url: string; key?: string }) {
  await notice(db, session._id, { kind: "reach_out", tag: "outbound-call", key: p.key ?? `${Date.now()}-${randomBytes(3).toString("hex")}`, title: p.title, body: p.body, url: p.url }).catch((err) =>
    console.warn("[vaani] notice failed:", err instanceof Error ? err.message : err),
  )
}

/** The short call that rings the user: what she says, and the yes/no she asks. Returns its id ("cb-…"). */
async function callbackBriefing(db: Db, session: SessionDoc, call: OutboundCallDoc, cb: { say: string; question?: string; proposalIds: string[] }, now: Date): Promise<string> {
  const id = `cb-${randomBytes(5).toString("hex")}`
  const local = nowLocal(call.timeZone, now)
  const say = `${cb.say}${cb.question ? ` ${cb.question}` : ""}`
  const doc: CallBriefingDoc = {
    _id: `${session._id}:${id}`,
    sessionId: session._id,
    date: local.slice(0, 10),
    callAt: local,
    timeZone: call.timeZone,
    status: "ready",
    sections: [{ id: "hello", title: `About ${firstName(call.contact.name)}`, text: say }],
    attention: [],
    stats: { events: 0, unread: 0, urgent: 0, waiting: cb.proposalIds.length },
    eventsSeen: [],
    by: "template",
    callback: { callId: call._id, say: cb.say, ...(cb.question && { question: cb.question }), proposalIds: cb.proposalIds },
    preparedAt: now,
    createdAt: now,
    expiresAt: new Date(now.getTime() + 2 * DAY_MS),
  }
  await collections(db).callBriefings.insertOne(doc)
  return id
}

/**
 * Once the user decides the reschedule: the meeting moved (or not), and the
 * contact is told, by email when there's an address, else by a short call.
 * Returns a sentence for Vaani to add to "Done."
 */
export async function afterProposalDecided(db: Db, session: SessionDoc, proposal: ProposalDoc, approved: boolean, now = new Date()): Promise<string | null> {
  const col = collections(db).outboundCalls
  const call = await col.findOne({ sessionId: session._id, "followUp.proposalId": proposal._id })
  if (!call) return null
  if (!approved) {
    await col.updateOne({ _id: call._id }, { $set: { "followUp.status": "rejected", updatedAt: now } })
    return `${firstName(call.contact.name)} hasn't been told; tell me what to say to them.`
  }
  await col.updateOne({ _id: call._id }, { $set: { "followUp.status": "approved", updatedAt: now } })
  if (call.schedule) return toldOfBooking(db, session, call, proposal, now)
  const start = call.outcome?.proposedStart
  if (!call.meeting || !start) return null
  const ws = buildWorkspace(session, call.timeZone)
  const userName = session.google?.name?.trim() || ws.owner().name
  const today = nowLocal(call.timeZone, now).slice(0, 10)
  const who = firstName(call.contact.name)
  const link = call.provider === "link"
  let emailFailed = false
  if (call.contact.email) {
    try {
      await ws.sendEmail({
        to: call.contact.email,
        subject: `${call.meeting.title}: moved to ${spokenWhen(start)}`,
        body: `Hi ${who},\n\nAs ${link ? "we discussed" : "discussed on the phone"}, ${firstName(userName)} is fine with ${spokenWhen(start)}, so the ${call.meeting.title} is moved to then. It's in the calendar.\n\nThanks,\nVaani, ${firstName(userName)}'s assistant`,
      })
      await col.updateOne({ _id: call._id }, { $set: { "followUp.status": "told", "followUp.toldBy": "email", updatedAt: now } })
      return `I've emailed ${who} to confirm.`
    } catch (err) {
      emailFailed = true
      console.error("[vaani] confirmation email failed:", err instanceof Error ? err.message : err)
    }
  }
  // Reached by a talk link with no email (or the email failed): the confirmation is a WhatsApp message, ready for the user to send.
  if (link) {
    if (!call.contact.phone) return emailFailed ? `The meeting is moved, but my email to ${who} didn't go through, so they don't know yet. You might want to tell them yourself.` : `The meeting is moved, but I couldn't let ${who} know: I have no email or number for them. You might want to tell them yourself.`
    const whatsappUrl = waLink(call.contact.phone, confirmationMessage({ userName, contactName: call.contact.name, text: `Hi ${who}, ${firstName(userName)} is fine with ${spokenWhen(start)}, so the ${call.meeting.title} is moved to then. It's in the calendar. Thanks!` }))
    await col.updateOne({ _id: call._id }, { $set: { "followUp.status": "told", "followUp.toldBy": "whatsapp", "followUp.whatsappUrl": whatsappUrl, updatedAt: now } })
    return `${emailFailed ? `My email to ${who} didn't go through, so a` : "A"} WhatsApp message for ${who} is ready on screen: tap Send to let them know.`
  }
  try {
    const confirm = await startCall(
      db,
      session,
      { name: call.contact.name, phone: call.contact.phone, purpose: "message", message: confirmMessage(userName, call.contact.name, call.meeting, start, today), short: true },
      { workspace: ws, timeZone: call.timeZone, now },
    )
    await col.updateOne({ _id: confirm._id }, { $set: { confirms: call._id } })
    await col.updateOne({ _id: call._id }, { $set: { "followUp.toldBy": "call", updatedAt: now } })
    return `I'm calling ${who} now to confirm.`
  } catch (err) {
    return `I couldn't let ${who} know${err instanceof OutboundError ? `: ${err.message.replace(/\.$/, "")}` : ""}. You might want to tell them yourself.`
  }
}

/**
 * A meeting found with someone is booked: invited by address, Google emails them the invitation (with
 * the Meet link). With only a number, a WhatsApp message with the time and link waits for the user.
 */
async function toldOfBooking(db: Db, session: SessionDoc, call: OutboundCallDoc, proposal: ProposalDoc, now: Date): Promise<string> {
  const col = collections(db).outboundCalls
  const who = firstName(call.contact.name)
  const start = call.outcome?.proposedStart
  if (call.contact.email) {
    await col.updateOne({ _id: call._id }, { $set: { "followUp.status": "told", "followUp.toldBy": "invite", updatedAt: now } })
    return `Google is sending ${who} the invitation${proposal.input.meet !== false ? " with the Meet link" : ""}.`
  }
  if (call.provider === "link" && call.contact.phone && start) {
    const userName = session.google?.name?.trim() || "your contact"
    const joinUrl = (proposal.result as { joinUrl?: string } | undefined)?.joinUrl
    const text = `Hi ${who}, ${firstName(userName)} is fine with ${spokenWhen(start)}, so the ${call.schedule!.title} is booked.${joinUrl ? ` Join here: ${joinUrl}` : ""} Thanks!`
    const whatsappUrl = waLink(call.contact.phone, confirmationMessage({ userName, contactName: call.contact.name, text }))
    await col.updateOne({ _id: call._id }, { $set: { "followUp.status": "told", "followUp.toldBy": "whatsapp", "followUp.whatsappUrl": whatsappUrl, updatedAt: now } })
    return `A WhatsApp message for ${who} is ready on screen: tap Send to let them know.`
  }
  return `It's booked, but I have no email or number to tell ${who}. You might want to let them know.`
}

// ---- Keeping up with calls in progress ----

/** Asks the provider about one running call, if it's been a moment. Returns the call as it is now. */
export async function checkCall(db: Db, call: OutboundCallDoc, now = new Date()): Promise<OutboundCallDoc> {
  if (call.status !== "calling" && call.status !== "queued") return call
  const col = collections(db).outboundCalls
  const age = now.getTime() - (call.talk?.openedAt ?? call.startedAt ?? call.createdAt).getTime()
  if (call.provider === "link" && !call.conversationId) {
    const talk = call.talk
    if (!talk) return call
    // Never opened in time: like a call nobody picked up.
    if (talk.expiresAt < now) return (await finishCall(db, call, { conversation_id: "", status: "done", transcript: [], metadata: { call_duration_secs: 0 } }, now)) ?? call
    return (await col.findOne({ _id: call._id })) ?? call
  }
  if (!call.conversationId) {
    // Dialled by us: until the person answers there's no conversation, so Twilio's word is what there is.
    if (call.provider?.startsWith("twilio_") && call.callSid && !(call.checkedAt && now.getTime() - call.checkedAt.getTime() < CHECK_EVERY_MS)) {
      await col.updateOne({ _id: call._id }, { $set: { checkedAt: now } })
      const tw = twilioConfig()
      const st = tw ? await callStatus(tw, call.callSid).catch(() => null) : null
      if (st) await carrierUpdate(db, call._id, st.status, now)
    }
    if (age > STALE_MIN * 60_000) await col.updateOne({ _id: call._id, status: { $in: ["queued", "calling"] } }, { $set: { status: "failed", error: "No answer from the phone line.", endedAt: now, updatedAt: now } })
    return (await col.findOne({ _id: call._id })) ?? call
  }
  if (call.checkedAt && now.getTime() - call.checkedAt.getTime() < CHECK_EVERY_MS) return call
  await col.updateOne({ _id: call._id }, { $set: { checkedAt: now } })
  try {
    const conv = await getConversation(call.conversationId)
    // A link opened but nobody spoke (a dropped connection, a closed tab): the link stays usable.
    if (await reopenIfUnspoken(db, call, { ...conv, conversation_id: call.conversationId }, now)) return (await col.findOne({ _id: call._id })) ?? call
    if (conv.status === "done" || conv.status === "failed") return (await finishCall(db, call, conv, now)) ?? ((await col.findOne({ _id: call._id })) ?? call)
    // Stuck "in progress" far longer than any talk can last: counted from when this conversation joined, not
    // from when the link was first opened (it may be reopened hours later).
    const talking = now.getTime() - (call.agentJoinedAt ?? call.talk?.openedAt ?? call.startedAt ?? call.createdAt).getTime()
    if (talking > STALE_MIN * 60_000) return (await finishCall(db, call, { ...conv, status: "failed" }, now)) ?? call
  } catch (err) {
    if (err instanceof AgentsError && err.status === 404 && age > 2 * 60_000) await col.updateOne({ _id: call._id }, { $set: { status: "failed", error: "The call was lost.", endedAt: now, updatedAt: now } })
    else console.warn("[vaani] outbound check failed:", err instanceof Error ? err.message : err)
  }
  return (await col.findOne({ _id: call._id })) ?? call
}

/** The scheduler's sweep: every running call older than a few seconds, until the deadline. */
export async function syncCalls(db: Db, opts: { deadline?: number; now?: Date } = {}): Promise<{ checked: number; finished: number }> {
  const now = opts.now ?? new Date()
  if (!agentsConfigured()) return { checked: 0, finished: 0 }
  const running = await collections(db)
    .outboundCalls.find({ status: { $in: ["queued", "calling"] }, createdAt: { $lt: new Date(now.getTime() - 15_000) } })
    // Least recently checked first: talk links wait up to a day, and ten of them must not crowd out a phone call.
    .sort({ checkedAt: 1 })
    .limit(10)
    .toArray()
  let checked = 0
  let finished = 0
  for (const call of running) {
    if (opts.deadline && Date.now() > opts.deadline) break
    const after = await checkCall(db, call, now).catch((err) => {
      console.error("[vaani] outbound check failed:", err instanceof Error ? err.message : err)
      return call
    })
    checked++
    if (after.status !== "calling" && after.status !== "queued") finished++
  }
  // Check-backs that are due: reaching people again as the user asked.
  if (!(opts.deadline && Date.now() > opts.deadline)) finished += await runCheckBacks(db, { now, deadline: opts.deadline }).catch((err) => {
    console.error("[vaani] check-backs failed:", err instanceof Error ? err.message : err)
    return 0
  })
  // Groups with some answers in after a few hours: what's in so far.
  if (!(opts.deadline && Date.now() > opts.deadline)) await settleGroups(db, now).catch((err) => console.error("[vaani] group reports failed:", err instanceof Error ? err.message : err))
  // Settled calls whose follow-through was cut off (the worker died, the database blinked): finish them now.
  for (let i = 0; i < 10; i++) {
    if (opts.deadline && Date.now() > opts.deadline) break
    const owed = await collections(db).outboundCalls.findOneAndUpdate(
      { followPending: true, followLease: { $lt: now } },
      { $set: { followLease: new Date(now.getTime() + FOLLOW_LEASE_MS) } },
      { sort: { followLease: 1 }, returnDocument: "after" },
    )
    if (!owed) break
    await followThrough(db, owed, now).catch((err) => console.error("[vaani] call follow-through failed:", err instanceof Error ? err.message : err))
    finished++
  }
  return { checked, finished }
}

// ---- One message, many people ----

/** A report of whoever has answered by then, when not everyone has. */
export const GROUP_PARTIAL_MS = 3 * 60 * 60_000

/**
 * Ties conversations that went out together with the same message ("tell the team…"): from then on
 * they're reported once, together. Fewer than two (the rest failed to send): nothing to group.
 */
export async function groupReachOuts(db: Db, session: SessionDoc, callIds: string[], now = new Date()): Promise<string | null> {
  const ids = [...new Set(callIds.filter((id) => /^oc_[a-f0-9]{12}$/.test(id)))]
  const col = collections(db).outboundCalls
  const calls = ids.length >= 2 ? await col.find({ _id: { $in: ids }, sessionId: session._id, groupId: { $exists: false } }, { projection: { _id: 1 } }).toArray() : []
  if (calls.length < 2) return null
  const groupId = `rg_${randomBytes(6).toString("hex")}`
  await collections(db).reachGroups.insertOne({ _id: groupId, sessionId: session._id, callIds: calls.map((c) => c._id), createdAt: now, partialAt: new Date(now.getTime() + GROUP_PARTIAL_MS), expiresAt: new Date(now.getTime() + KEEP_MS) })
  await col.updateMany({ _id: { $in: calls.map((c) => c._id) } }, { $set: { groupId } })
  return groupId
}

/**
 * The group's report, if it's due: everyone settled (the final one), or `partial` and some have
 * answered by the time it's due. Each once (claimed first), so two workers never send it twice.
 */
async function settleGroup(db: Db, groupId: string, now: Date, partial = false): Promise<void> {
  const groups = collections(db).reachGroups
  const g = await groups.findOne({ _id: groupId })
  if (!g || g.finalAt) return
  // In the order they were sent, whatever order the database returns them in.
  const calls = (await collections(db).outboundCalls.find({ _id: { $in: g.callIds } }).toArray()).sort((a, b) => g.callIds.indexOf(a._id) - g.callIds.indexOf(b._id))
  const session = await collections(db).sessions.findOne({ _id: g.sessionId })
  if (!session || !calls.length) return
  const today = nowLocal(calls[0].timeZone, now).slice(0, 10)
  const report = groupSummary(calls.map((c) => ({ ...c, openedAt: c.talk?.openedAt ?? null })), today)
  const answered = calls.some((c) => c.status !== "queued" && c.status !== "calling")
  if (!report.done && !(partial && answered && !g.partialSentAt && g.partialAt <= now)) return
  const field = report.done ? "finalAt" : "partialSentAt"
  const claimed = await groups.updateOne({ _id: groupId, [field]: { $exists: false } }, { $set: { [field]: now, summary: report.say } })
  if (!claimed.modifiedCount) return
  await notify(db, session, { key: `${groupId}:${field}`, title: report.title, body: report.say.slice(report.title.length + 2), url: "/chat" })
}

/** The sweep: groups waiting a few hours with some answers in get what's in so far. */
async function settleGroups(db: Db, now: Date): Promise<void> {
  const due = await collections(db).reachGroups.find({ finalAt: { $exists: false }, partialSentAt: { $exists: false }, partialAt: { $lte: now } }).limit(10).toArray()
  for (const g of due) await settleGroup(db, g._id, now, true)
}

// ---- Checking back later ----

/** How long one worker owns a check-back's start before a sweep may take it over. */
const CHECK_BACK_LEASE_MS = 2 * 60_000
/** A conversation still going when its check-back is due: tried again this much later. */
const CHECK_BACK_RETRY_MIN = 15
/** Outcomes that answer what was asked (not "couldn't talk" or "no idea how it went"). */
const ANSWERED = new Set(["agreed", "declined", "reschedule"])

/** Every check-back that's due: claimed one at a time, so two sweeps never reach someone twice. Returns how many were handled. */
export async function runCheckBacks(db: Db, opts: { now?: Date; deadline?: number } = {}): Promise<number> {
  const now = opts.now ?? new Date()
  const col = collections(db).outboundCalls
  let handled = 0
  for (let i = 0; i < 5; i++) {
    if (opts.deadline && Date.now() > opts.deadline) break
    const call = await col.findOneAndUpdate(
      { $or: [{ "checkBack.status": "scheduled", "checkBack.dueAt": { $lte: now } }, { "checkBack.status": "starting", "checkBack.leaseUntil": { $lt: now } }] },
      { $set: { "checkBack.status": "starting", "checkBack.leaseUntil": new Date(now.getTime() + CHECK_BACK_LEASE_MS) } },
      { sort: { "checkBack.dueAt": 1 }, returnDocument: "after" },
    )
    if (!call) break
    handled++
    await checkBackOn(db, call, now).catch(async (err) => {
      console.error("[vaani] check-back failed:", err instanceof Error ? err.message : err)
      await col.updateOne({ _id: call._id }, { $set: { "checkBack.status": "failed", "checkBack.note": `Something went wrong checking back with ${firstName(call.contact.name)}.`, updatedAt: now }, $unset: { "checkBack.leaseUntil": "" } })
    })
  }
  return handled
}

/** "Tuesday", or "yesterday" / "earlier today": when the first message went, as it's said. */
function sentDay(sent: Date, timeZone: string, now: Date): string {
  const day = nowLocal(timeZone, sent).slice(0, 10)
  const today = nowLocal(timeZone, now).slice(0, 10)
  if (day === today) return "earlier today"
  if (addMinutes(`${day}T00:00`, 24 * 60).slice(0, 10) === today) return "yesterday"
  return weekdayOf(day)
}

/**
 * One check-back that's due. Not when there's nothing left to ask: they emailed the user back or
 * talked to Vaani again since, or (when the user said "if he doesn't answer") this conversation got
 * the answer. A link nobody opened is sent again with the question. Never a second time after a crash.
 */
async function checkBackOn(db: Db, call: OutboundCallDoc, now: Date): Promise<void> {
  const col = collections(db).outboundCalls
  const cb = call.checkBack!
  const who = firstName(call.contact.name)
  const finish = (status: NonNullable<OutboundCallDoc["checkBack"]>["status"], extra: { note?: string; callId?: string } = {}) =>
    col.updateOne({ _id: call._id }, { $set: { "checkBack.status": status, ...(extra.note && { "checkBack.note": extra.note }), ...(extra.callId && { "checkBack.callId": extra.callId }), updatedAt: now }, $unset: { "checkBack.leaseUntil": "" } })

  // A worker that died after reaching them: it's done, never twice.
  const made = await col.findOne({ checksBackOn: call._id }, { projection: { _id: 1 } })
  if (made) return void (await finish("sent", { callId: made._id }))
  const session = await collections(db).sessions.findOne({ _id: call.sessionId, expiresAt: { $gt: now } })
  if (!session) return void (await finish("skipped", { note: "You were signed out, so I didn't check back." }))
  const reason = await unavailableReason(db, session)
  if (reason) {
    await finish("failed", { note: `I couldn't check back with ${who}: ${reason.replace(/\.$/, "")}.` })
    await notify(db, session, { key: `${call._id}:check-back`, title: `Couldn't check back with ${who}`, body: reason, url: "/chat" })
    return
  }
  if (call.status === "failed" && !call.conversationId) return void (await finish("skipped", { note: NOTHING_TO_CHECK["checkBack.note"] }))
  // Talking right now: a little later, once it's over.
  if ((call.status === "calling" || call.status === "queued") && call.conversationId) {
    await col.updateOne({ _id: call._id }, { $set: { "checkBack.status": "scheduled", "checkBack.dueAt": new Date(now.getTime() + CHECK_BACK_RETRY_MIN * 60_000), updatedAt: now }, $unset: { "checkBack.leaseUntil": "" } })
    return
  }
  const talked = call.status === "done" || call.status === "voicemail" || (call.status === "failed" && Boolean(call.outcome && ANSWERED.has(call.outcome.kind)))
  if (cb.onlyIfUnanswered && talked && call.outcome && ANSWERED.has(call.outcome.kind)) return void (await finish("skipped", { note: `${who} already answered, so I didn't check back.` }))

  const since = call.talk?.sentAt ?? call.startedAt ?? call.createdAt
  // They talked to Vaani again since (another link, about anything): no need to chase.
  const reach = [...(call.contact.phone ? [{ "contact.phone": call.contact.phone }] : []), ...(call.contact.email ? [{ "contact.email": call.contact.email }] : [])]
  const later = reach.length
    ? await col.findOne({ sessionId: call.sessionId, _id: { $ne: call._id }, createdAt: { $gt: call.createdAt }, status: { $in: ["done", "voicemail"] }, $or: reach }, { projection: { _id: 1 } })
    : null
  if (later) return void (await finish("skipped", { note: `${who} talked to me again since, so I didn't check back.` }))
  const workspace = buildWorkspace(session, call.timeZone)
  // They emailed the user since the message went: that's them getting back.
  if (call.contact.email) {
    const replies = await workspace.listEmails({ query: `from:${call.contact.email} after:${Math.floor(since.getTime() / 1000)}`, limit: 1 }).catch(() => [])
    if (replies.length) return void (await finish("skipped", { note: `${who} emailed you since ("${replies[0].subject.slice(0, 80)}"), so I didn't check back.` }))
  }

  const userName = firstName(session.google?.name?.trim() || workspace.owner().name)
  const local = nowLocal(call.timeZone, now)
  // Opened and talked through: ask the follow-up. Never opened: the message again, with the question.
  const message = talked || call.talk?.openedAt
    ? `Following up on ${userName}'s message from ${sentDay(call.createdAt, call.timeZone, now)} ("${call.message.slice(0, 220)}"): ${cb.ask}`
    : `${call.message} ${cb.ask}`
  let next: OutboundCallDoc
  try {
    next = await startCall(
      db,
      session,
      {
        name: call.contact.name,
        ...(call.contact.phone && { phone: call.contact.phone }),
        ...(call.contact.email && { email: call.contact.email }),
        ...(call.talk?.channels?.length && { channels: call.talk.channels }),
        purpose: "ask",
        message: message.slice(0, 600),
        // The meeting it was about, while it's still ahead.
        ...(call.meeting && call.meeting.end > local && { meetingId: call.meeting.id }),
        checksBackOn: call._id,
      },
      { workspace, timeZone: call.timeZone, now },
    )
  } catch (err) {
    const why = err instanceof OutboundError ? err.message : "It didn't go through."
    await finish("failed", { note: `I couldn't check back with ${who}: ${why.replace(/\.$/, "")}.` })
    await notify(db, session, { key: `${call._id}:check-back`, title: `Couldn't check back with ${who}`, body: why, url: "/chat" })
    return
  }
  await finish("sent", { callId: next._id })
  // The first link, still unopened: the fresh one replaces it, quietly (no "they didn't open it" call-back).
  await col.updateOne(
    { _id: call._id, status: { $in: ["queued", "calling"] }, conversationId: { $exists: false } },
    { $set: { status: "no_answer", supersededBy: next._id, outcome: { kind: "no_answer" }, endedAt: now, updatedAt: now, "talk.expiresAt": now } },
  )
  const pub = publicCall(next)
  await notify(db, session, {
    key: `${call._id}:check-back`,
    title: `Checking back with ${who}`,
    body: pub.emailed ? `I emailed ${who} a link to talk to me${pub.whatsappUrl ? ". Tap Send on WhatsApp too" : ""}.` : `Tap Send on WhatsApp so ${who} gets my message.`,
    url: "/chat",
  })
}

/** The user called it off ("don't follow up with Yagnik"): every check-back still to come with them. */
export async function cancelCheckBacks(db: Db, session: SessionDoc, match: { id?: string; name?: string }, now = new Date()): Promise<{ name: string; at: string }[]> {
  const col = collections(db).outboundCalls
  const pending = await col.find({ sessionId: session._id, "checkBack.status": "scheduled", ...(match.id && { _id: match.id }) }).sort({ "checkBack.dueAt": 1 }).limit(20).toArray()
  const q = match.name?.trim().toLowerCase()
  const theirs = q ? pending.filter((c) => { const n = c.contact.name.toLowerCase(); return n === q || n.startsWith(`${q} `) || firstName(n) === q || soundsAlike(q, n) >= 0.8 || soundsAlike(q, firstName(n)) >= 0.85 }) : pending
  const out: { name: string; at: string }[] = []
  for (const c of theirs) {
    const r = await col.updateOne({ _id: c._id, "checkBack.status": "scheduled" }, { $set: { "checkBack.status": "cancelled", "checkBack.note": "You called it off.", updatedAt: now } })
    if (r.modifiedCount) out.push({ name: c.contact.name, at: c.checkBack!.at })
  }
  return out
}

/** Recent conversations for the model: who, what came of it, what they said, and what's still to come. */
export async function reachOuts(db: Db, session: SessionDoc, name?: string, now = new Date()): Promise<ReachOut[]> {
  const calls = await collections(db).outboundCalls.find({ sessionId: session._id, createdAt: { $gt: new Date(now.getTime() - 21 * DAY_MS) } }).sort({ createdAt: -1 }).limit(40).toArray()
  const q = name?.trim().toLowerCase()
  const theirs = q ? calls.filter((c) => { const n = c.contact.name.toLowerCase(); return n.includes(q) || soundsAlike(q, n) >= 0.8 || soundsAlike(q, firstName(n)) >= 0.85 }) : calls
  return theirs.slice(0, 8).map((c) => {
    const pub = publicCall(c)
    const line = callbackFor(c, nowLocal(c.timeZone, now).slice(0, 10), { localNow: nowLocal(c.timeZone, now) }).say
    const live = c.status === "queued" || c.status === "calling"
    return {
      id: c._id,
      name: c.contact.name,
      sent: nowLocal(c.timeZone, c.createdAt).replace("T", " "),
      message: c.message.slice(0, 200),
      status: live ? (c.talk?.openedAt ? "talking now" : c.provider === "link" ? "link sent, not opened yet" : "calling") : c.supersededBy ? "replaced by a check-back" : pub.status === "done" ? "talked" : pub.status.replace("_", " "),
      ...(!live && !c.supersededBy && { outcome: line }),
      ...((c.outcome?.notes || c.summary) && !live && { said: [c.outcome?.notes, tidySummary(c.summary, c.provider === "link")].filter(Boolean).join(" ").slice(0, 400) }),
      ...(c.groupId && { group: "sent with the same message to several people" }),
      ...(c.emailReply && { emailReply: `Wrote back by email (${c.emailReply.receivedAt.replace("T", " ")}): ${c.emailReply.summary}` }),
      ...(c.checkBack && { checkBack: { at: c.checkBack.at.replace("T", " "), status: c.checkBack.status === "starting" ? "scheduled" : c.checkBack.status, ...(c.checkBack.note && { note: c.checkBack.note }) } }),
    }
  })
}

/** The post-call webhook's payload, matched to the call by conversation id. */
export async function finishFromWebhook(db: Db, conv: Conversation, now = new Date()): Promise<boolean> {
  const call = await collections(db).outboundCalls.findOne({ conversationId: conv.conversation_id })
  if (!call) return false
  if (call.status !== "calling" && call.status !== "queued") return true
  // The same rule as the sweep: a link opened but nobody spoke stays usable (the webhook usually comes first).
  if (await reopenIfUnspoken(db, call, conv, now)) return true
  await finishCall(db, call, conv, now)
  return true
}

/** A link conversation that ended before the contact said anything: the link stays open for another try. True if so. */
async function reopenIfUnspoken(db: Db, call: OutboundCallDoc, conv: Conversation, now: Date): Promise<boolean> {
  if (call.provider !== "link" || !call.talk || call.talk.expiresAt <= now) return false
  if (conv.status !== "done" && conv.status !== "failed") return false
  if ((conv.transcript ?? []).some((t) => t.role === "user" && t.message?.trim())) return false
  await collections(db).outboundCalls.updateOne({ _id: call._id, conversationId: conv.conversation_id }, { $unset: { conversationId: 1 }, $set: { updatedAt: now } })
  return true
}

// ---- The SIP path: Twilio dials, ElevenLabs answers ----

/** The call script Twilio fetches when the person picks up: hand the call to the agent, or apologise if it's too late. */
export async function twimlFor(db: Db, callId: string, form: Record<string, string>, now = new Date(), deps: { register?: typeof registerTwilioCall } = {}): Promise<string> {
  const call = /^oc_[a-f0-9]{12}$/.test(callId) ? await collections(db).outboundCalls.findOne({ _id: callId }) : null
  const setup = await voiceSetup(db)
  // The hand-over is over: Twilio tells us how it went (the SIP response code is the only diagnostic a trial account gets).
  if (call && form.DialCallStatus) {
    const result = { status: form.DialCallStatus, sip: form.DialSipResponseCode ?? null, at: now }
    await collections(db).outboundCalls.updateOne({ _id: call._id }, { $set: { dialResult: result, updatedAt: now } })
    return afterDialTwiml(form.DialCallStatus === "completed")
  }
  if (!call || !setup || (call.status !== "calling" && call.status !== "queued")) return sorryTwiml()
  if (form.AnsweredBy?.startsWith("machine")) await collections(db).outboundCalls.updateOne({ _id: call._id }, { $set: { carrierStatus: "machine" } })
  await collections(db).outboundCalls.updateOne({ _id: call._id }, { $set: { answeredAt: now, updatedAt: now, ...(form.CallSid && !call.callSid && { callSid: form.CallSid }) } })
  const action = `${setup.baseUrl}/api/voice/twiml/${call._id}?k=${scriptToken(call._id, toolSecret() ?? "")}`
  // The stream path: ElevenLabs opens the conversation with the call's variables and gives the script that streams to it.
  if (call.provider === "twilio_stream") {
    const tw = twilioConfig()
    try {
      const r = await (deps.register ?? registerTwilioCall)({ agentId: setup.agentId, from: tw?.from ?? "", to: call.contact.phone, variables: call.initiation?.variables ?? { call_id: call._id }, override: call.initiation?.override })
      await collections(db).outboundCalls.updateOne({ _id: call._id }, { $set: { ...(r.conversationId && { conversationId: r.conversationId }), agentJoinedAt: now, updatedAt: now } })
      return r.twiml
    } catch (err) {
      await collections(db).outboundCalls.updateOne({ _id: call._id }, { $set: { error: `The agent couldn't join: ${err instanceof Error ? err.message : "unknown"}`.slice(0, 300), updatedAt: now } })
      return sorryTwiml()
    }
  }
  // The conference path: they wait in the room a moment while the agent dials in (the route schedules joinAgent).
  if (call.provider === "twilio_conf" && setup.conf) return conferenceTwiml(roomOf(call._id), { greet: true })
  if (!setup.sip) return sorryTwiml()
  return sipHandoverTwiml({ sipNumber: setup.sip.number, callId: call._id, actionUrl: action })
}

/** The conference path: once the person is in the room, the agent dials into it with the call's variables. Once per call. */
export async function joinAgent(db: Db, callId: string, deps: { joinSip?: typeof placeSipCall } = {}, now = new Date()): Promise<boolean> {
  const col = collections(db).outboundCalls
  const setup = await voiceSetup(db)
  const call = await col.findOneAndUpdate({ _id: callId, provider: "twilio_conf", status: "calling", agentJoinedAt: { $exists: false } }, { $set: { agentJoinedAt: now } }, { returnDocument: "after" })
  if (!call || !setup?.conf) return false
  try {
    // Her leg is answered a moment before Twilio seats her in the room, so an opening line would be lost: she waits for the "hello".
    const override = { ...(call.initiation?.override ?? {}), agent: { first_message: "" } }
    const r = await (deps.joinSip ?? placeSipCall)({ agentId: setup.agentId, phoneNumberId: setup.conf.phoneNumberId, to: setup.conf.number, variables: call.initiation?.variables ?? { call_id: call._id }, override })
    if (!r.success) throw new AgentsError(r.message || "The agent couldn't dial in.", 502)
    await col.updateOne({ _id: call._id }, { $set: { conversationId: r.conversation_id ?? undefined, updatedAt: now } })
    return true
  } catch (err) {
    console.error("[vaani] agent couldn't join the call:", err instanceof Error ? err.message : err)
    await col.updateOne({ _id: call._id }, { $set: { error: `The agent couldn't join: ${err instanceof Error ? err.message : "unknown"}`.slice(0, 300), updatedAt: now } })
    return false
  }
}

/** The SIP domain's script: the agent has dialled in; put it in the room named by the call id it carries. */
export async function sipDomainTwiml(db: Db, form: Record<string, string>, now = new Date()): Promise<string> {
  const header = form["SipHeader_X-Vaani-Call"] ?? form["SipHeader_X-VAANI-CALL"] ?? form["SipHeader_x-vaani-call"]
  const col = collections(db).outboundCalls
  let call = header && /^oc_[a-f0-9]{12}$/.test(header) ? await col.findOne({ _id: header, status: "calling" }) : null
  if (!call) {
    // No header came through: the one call whose agent was asked to dial in just now.
    const recent = await col.find({ provider: "twilio_conf", status: "calling", agentJoinedAt: { $gte: new Date(now.getTime() - 2 * 60_000) } }).sort({ agentJoinedAt: -1 }).limit(2).toArray()
    if (recent.length === 1) call = recent[0]
  }
  if (!call) return sorryTwiml()
  return conferenceTwiml(roomOf(call._id))
}

/** Twilio's status callback (or a poll): nobody answered, busy, failed, or the call is over. */
export async function carrierUpdate(db: Db, callId: string, status: TwilioCallStatus, now = new Date()): Promise<void> {
  const col = collections(db).outboundCalls
  const call = await col.findOne({ _id: callId })
  if (!call || (call.status !== "calling" && call.status !== "queued")) return
  await col.updateOne({ _id: call._id }, { $set: { carrierStatus: status, updatedAt: now } })
  if (status === "no-answer" || status === "busy" || status === "failed" || status === "canceled") {
    await finishCall(db, { ...call, carrierStatus: status }, { conversation_id: call.conversationId ?? "", status: status === "failed" ? "failed" : "done", transcript: [], metadata: { call_duration_secs: 0 } }, now)
  } else if (status === "completed" && !call.conversationId) {
    // Over, and the agent never picked it up (a hang-up during the hand-over).
    await finishCall(db, call, { conversation_id: "", status: "done", transcript: [], metadata: { call_duration_secs: 0 } }, now)
  }
}

export async function carrierUpdateBySid(db: Db, callSid: string, status: TwilioCallStatus, now = new Date()): Promise<boolean> {
  const call = await collections(db).outboundCalls.findOne({ callSid })
  if (!call) return false
  await carrierUpdate(db, call._id, status, now)
  return true
}

/**
 * ElevenLabs asks what this call is about the moment it answers the SIP leg.
 * The call id travels as a SIP header; failing that, the one call being
 * dialled right now is it (calls go out one at a time).
 */
export async function initiationData(db: Db, body: Record<string, unknown>, now = new Date()): Promise<Record<string, unknown> | null> {
  const col = collections(db).outboundCalls
  const headers = (body.sip_header_dynamic_variables ?? body.dynamic_variables ?? {}) as Record<string, unknown>
  const hinted = [body.call_id, headers.sip_vaani_call, headers.vaani_call].find((v) => typeof v === "string" && /^oc_[a-f0-9]{12}$/.test(v)) as string | undefined
  let call = hinted ? await col.findOne({ _id: hinted, status: { $in: ["queued", "calling"] } }) : null
  if (!call) {
    const recent = await col.find({ provider: { $in: ["twilio_sip", "twilio_conf"] }, status: "calling", conversationId: { $exists: false }, startedAt: { $gte: new Date(now.getTime() - 3 * 60_000) } }).sort({ startedAt: -1 }).limit(2).toArray()
    if (recent.length === 1) call = recent[0]
  }
  if (!call) return null
  const conversationId = typeof body.conversation_id === "string" ? body.conversation_id : undefined
  await col.updateOne({ _id: call._id }, { $set: { ...(conversationId && { conversationId }), answeredAt: call.answeredAt ?? now, updatedAt: now } })
  const init = (call as OutboundCallDoc & { initiation?: { variables: Record<string, string>; override: Record<string, unknown> } }).initiation
  return {
    type: "conversation_initiation_client_data",
    dynamic_variables: init?.variables ?? { call_id: call._id },
    ...(init?.override && Object.keys(init.override).length && { conversation_config_override: init.override }),
  }
}

// ---- For the clients ----

export async function listCalls(db: Db, session: SessionDoc, limit = 30, now = new Date()): Promise<OutboundCallDoc[]> {
  return settleFollowUps(db, await collections(db).outboundCalls.find({ sessionId: session._id }).sort({ createdAt: -1 }).limit(limit).toArray(), now)
}

export async function callForCaller(db: Db, session: SessionDoc, id: string, now = new Date()): Promise<OutboundCallDoc | null> {
  const call = await collections(db).outboundCalls.findOne({ _id: id, sessionId: session._id })
  return call ? (await settleFollowUps(db, [await checkCall(db, call, now)], now))[0] : null
}

/**
 * A change still shown as "waiting for your yes" that a yes can't make any more: the time has
 * passed, the request expired, approving it failed (the meeting was deleted), or it was decided
 * somewhere the call never heard about. Settled here, so no app keeps asking about it.
 */
export async function settleFollowUps(db: Db, calls: OutboundCallDoc[], now = new Date()): Promise<OutboundCallDoc[]> {
  const waiting = calls.filter((c) => c.followUp?.status === "waiting" && c.followUp.proposalId)
  if (!waiting.length) return calls
  const found = await collections(db).proposals.find({ _id: { $in: waiting.map((c) => c.followUp!.proposalId!) } }, { projection: { status: 1, error: 1 } }).toArray()
  const byId = new Map(found.map((p) => [p._id, p]))
  for (const c of waiting) {
    const p = byId.get(c.followUp!.proposalId!)
    const passed = Boolean(c.outcome?.proposedStart && c.outcome.proposedStart <= nowLocal(c.timeZone, now))
    let next: Pick<NonNullable<OutboundCallDoc["followUp"]>, "status" | "note"> | null = null
    if (!p) next = { status: "expired", note: "The request expired, so nothing was moved." }
    else if (p.status === "failed") next = { status: "failed", note: p.error && /nothing was/i.test(p.error) ? p.error : `${(p.error ?? "It couldn't be done").replace(/\.$/, "")}, so nothing was moved.` }
    else if (p.status === "rejected") next = { status: "rejected" }
    else if (p.status === "approved") next = { status: "approved" }
    else if (p.status === "pending" && passed) next = { status: "expired", note: "That time has passed, so nothing was moved." }
    if (!next) continue
    c.followUp = { ...c.followUp!, ...next }
    await collections(db).outboundCalls.updateOne({ _id: c._id, "followUp.status": "waiting" }, { $set: { "followUp.status": next.status, ...(next.note && { "followUp.note": next.note }), updatedAt: now } })
  }
  return calls
}

export function publicCall(c: OutboundCallDoc) {
  return {
    id: c._id,
    status: c.status,
    contact: { name: c.contact.name, phone: c.contact.phone, shown: formatPhone(c.contact.phone), email: c.contact.email ?? null },
    purpose: c.purpose,
    message: c.message,
    script: c.script,
    meeting: c.meeting ?? null,
    /** Finding a time to meet: the meeting and the days looked in. */
    schedule: c.schedule ?? null,
    mayReschedule: c.mayReschedule,
    options: c.options,
    startedAt: c.startedAt?.toISOString() ?? null,
    endedAt: c.endedAt?.toISOString() ?? null,
    durationSecs: c.durationSecs ?? null,
    summary: tidySummary(c.summary, c.provider === "link"),
    outcome: c.outcome ?? null,
    transcript: c.transcript ?? [],
    followUp: c.followUp ?? null,
    confirms: c.confirms ?? null,
    error: plainError(c.error),
    createdAt: c.createdAt.toISOString(),
    /** "link": a WhatsApp link they talk through in the browser; "phone": a phone call. */
    via: c.provider === "link" ? "link" : "phone",
    openedAt: c.talk?.openedAt?.toISOString() ?? null,
    channels: c.talk?.channels ?? [],
    emailed: Boolean(c.talk?.emailedAt),
    /** Opens WhatsApp with the message filled in, for the user to send (until the link is used or expires). */
    whatsappUrl: c.talk?.whatsappUrl && (c.status === "calling" || c.status === "queued") && c.talk.expiresAt.getTime() > Date.now() ? c.talk.whatsappUrl : null,
    /** A channel asked for that didn't go ("No WhatsApp: I don't have a number for Priya."). */
    note: c.talk?.note ?? null,
    /** Reaching them again later, as asked: when, and what became of it. */
    checkBack: c.checkBack ? { at: c.checkBack.at, ask: c.checkBack.ask, status: c.checkBack.status === "starting" ? "scheduled" : c.checkBack.status, note: c.checkBack.note ?? null, callId: c.checkBack.callId ?? null } : null,
    /** This conversation checks back on that one. */
    checksBackOn: c.checksBackOn ?? null,
    /** A check-back sent a fresh link before this one was opened. */
    superseded: Boolean(c.supersededBy),
    /** Sent with the same message to several people: reported back together. */
    grouped: Boolean(c.groupId),
    /** They wrote back to the link's email: what they said. */
    emailReply: c.emailReply ? { subject: c.emailReply.subject, summary: c.emailReply.summary, receivedAt: c.emailReply.receivedAt } : null,
  }
}

export const publicContact = (c: PhoneContactDoc) => ({ id: c._id, name: c.name, phone: c.phone, shown: formatPhone(c.phone), email: c.email ?? null, source: c.source })
