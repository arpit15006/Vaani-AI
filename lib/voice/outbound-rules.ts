// The rules of a phone call Vaani makes for the user, pure: what she'll say,
// when she may call, how the month's minutes are spent, and what to make of
// the call once it's over. No I/O here, so every edge case has a test.

import type { OutboundCallDoc, OutboundPurpose, OutboundStatus, OutcomeKind } from "@/lib/db/schema"
import { addMinutes, minutesBetween } from "@/lib/time"
import type { Conversation } from "./eleven-agents"

/** The free plan gives 15 minutes a month; one is kept back so a call never cuts out mid-sentence. */
export const MINUTES_PER_MONTH = Number(process.env.VOICE_MINUTES_PER_MONTH) || 14
/** A call is cut off here, whatever happens: the budget can't be blown by one chatty contact. */
export const MAX_CALL_SECS = 180
/** A short "it's moved" confirmation call. */
export const CONFIRM_CALL_SECS = 60
export const CALLS_PER_DAY = 6
export const CALLS_PER_CONTACT_PER_DAY = 2
/** Nobody wants an assistant ringing at 23:00: calls go out between these local hours. */
export const CALL_HOURS = { from: 8, to: 21 }

export type Draft = {
  userName: string
  contactName: string
  purpose: OutboundPurpose
  message: string
  meeting?: { title: string; start: string; end: string }
  mayReschedule: boolean
  options: { start: string; end: string }[]
  /** The time the user asked for, when they named one. */
  wanted?: { start: string }
  /** Finding a time to meet: what and how long. */
  schedule?: { title: string; durationMinutes: number }
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

/** "16:00" -> "4 pm", "09:30" -> "9:30 am". */
export function spokenClock(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number)
  const suffix = h < 12 ? "am" : "pm"
  const hour = h % 12 === 0 ? 12 : h % 12
  return m ? `${hour}:${String(m).padStart(2, "0")} ${suffix}` : `${hour} ${suffix}`
}

/** "2026-10-03T16:00" -> "Friday the 3rd of October at 4 pm"; relative to today when near. */
export function spokenWhen(local: string, today?: string): string {
  const day = local.slice(0, 10)
  const d = new Date(`${day}T12:00:00Z`)
  const clock = spokenClock(local.slice(11, 16))
  if (today) {
    const diff = Math.round((d.getTime() - Date.parse(`${today}T12:00:00Z`)) / 86_400_000)
    if (diff === 0) return `today at ${clock}`
    if (diff === 1) return `tomorrow at ${clock}`
    if (diff > 1 && diff < 7) return `${DAYS[d.getUTCDay()]} at ${clock}`
  }
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} at ${clock}`
}

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

/** What she's calling about, for the prompt and the card. */
export function purposeLine(purpose: OutboundPurpose, meeting?: { title: string; start: string }, today?: string, wanted?: { start: string }, schedule?: { title: string; durationMinutes: number }): string {
  const about = meeting ? `the ${meeting.title} ${spokenWhen(meeting.start, today)}` : "something"
  const to = wanted ? ` to ${spokenWhen(wanted.start, today)}` : ""
  switch (purpose) {
    case "schedule":
      return `find a time for a ${schedule?.durationMinutes ?? 30}-minute meeting (${schedule?.title ?? "a meeting"}): offer the open times, or take the time they suggest and check it with check_time; once they pick one, report it as reschedule with that time`
    case "remind":
      return `remind them about ${about}`
    case "reschedule":
      return meeting ? `ask whether they can move ${about}${to}` : `ask about moving a meeting${to}`
    case "ask":
      return "ask them a question and note the answer"
    default:
      return meeting ? `pass on a message about ${about}` : "pass on a message"
  }
}

/**
 * Shown before the call, so the user knows exactly how she'll open and what she'll say. It's read
 * later than it's written, so days are named ("Saturday 3 October"), never "today" or "tomorrow".
 */
export function scriptFor(d: Draft): { opening: string; says: string; ifAsked: string } {
  const user = firstName(d.userName)
  const contact = firstName(d.contactName)
  const opening = `Hi ${contact}, this is Vaani, ${user}'s assistant. Is this a good moment?`
  const says = d.message.trim().replace(/\s+/g, " ")
  const first = d.wanted ? `She asks for ${spokenWhen(d.wanted.start)} first. ` : ""
  const offers = d.options.length ? ` She can offer ${d.options.map((o) => spokenWhen(o.start)).join(", ")}.` : ""
  const ifAsked = d.schedule
    ? `${first}${d.options.length ? `She offers ${d.options.map((o) => spokenWhen(o.start)).join(", ")}. ` : `She asks when they're free. `}If ${contact} suggests another time, she checks your calendar first. Nothing is booked until you say yes; then ${contact} gets the invite.`
    : d.mayReschedule
    ? `${first}If ${contact} asks for another time, she'll take it, check your calendar, say she'll confirm with you, and then ask you.${offers} She never agrees to anything for you.`
    : `If ${contact} asks to move it, she'll say she'll check with you and get back. She never agrees to anything for you.`
  return { opening, says, ifAsked }
}

/** Why she can't start a call right now, or null. All times are the user's local clock. */
export function startProblem(p: { localNow: string; monthSecs: number; todayCount: number; contactToday: number; reserveSecs?: number; capMinutes?: number; anyHour?: boolean; link?: boolean }): string | null {
  const hour = Number(p.localNow.slice(11, 13))
  // A link waits until they open it, so it can go at any hour; only a ringing phone keeps quiet hours.
  if (!p.anyHour && !p.link && (hour < CALL_HOURS.from || hour >= CALL_HOURS.to)) {
    const next = hour >= CALL_HOURS.to ? "tomorrow" : "this"
    return `It's ${spokenClock(p.localNow.slice(11, 16))}: too late for a call. I can call from ${CALL_HOURS.from} ${next} morning.`
  }
  const cap = (p.capMinutes ?? MINUTES_PER_MONTH) * 60
  if (p.monthSecs + (p.reserveSecs ?? MAX_CALL_SECS) > cap) return p.link ? "This month's talk minutes are used up. They reset next month." : "This month's calling minutes are used up. They reset next month."
  if (p.todayCount >= CALLS_PER_DAY) return p.link ? `That's ${CALLS_PER_DAY} people reached today already. More tomorrow.` : `That's ${CALLS_PER_DAY} calls today already. More tomorrow.`
  if (p.contactToday >= CALLS_PER_CONTACT_PER_DAY) return p.link ? `I've already sent them a link ${CALLS_PER_CONTACT_PER_DAY} times today. Once more would be a lot.` : `I've already called them ${CALLS_PER_CONTACT_PER_DAY} times today. Once more would be a lot.`
  return null
}

/** "2026-10-03 16:00", "2026-10-03T16:00", "2026-10-03 4pm" -> "2026-10-03T16:00"; null when it isn't a time. */
export function parseProposedTime(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  const s = raw.trim()
  let m = s.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{1,2}):(\d{2})/)
  if (m) return finish(m[1], Number(m[2]), Number(m[3]))
  m = s.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{1,2})(?::(\d{2}))?\s*(am|pm)/i)
  if (m) {
    let h = Number(m[2]) % 12
    if (m[4].toLowerCase() === "pm") h += 12
    return finish(m[1], h, Number(m[3] ?? 0))
  }
  return null
}

function finish(day: string, h: number, min: number): string | null {
  if (h > 23 || min > 59 || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) return null
  return `${day}T${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`
}

const OUTCOMES: OutcomeKind[] = ["agreed", "reschedule", "declined", "message_left", "callback_later", "no_answer", "unknown"]
export const asOutcome = (v: unknown): OutcomeKind | null => (typeof v === "string" && (OUTCOMES as string[]).includes(v.trim().toLowerCase()) ? (v.trim().toLowerCase() as OutcomeKind) : null)

export interface Settled {
  status: OutboundStatus
  durationSecs: number
  transcript: { role: "agent" | "user"; text: string; at: number }[]
  summary?: string
  outcome: NonNullable<OutboundCallDoc["outcome"]>
}

/**
 * What came of the call. Trusts, in order: what she reported from the call
 * itself, then the post-call analysis, then the shape of the transcript
 * (nobody spoke: no answer).
 */
export function settle(call: Pick<OutboundCallDoc, "outcome" | "reported" | "meeting"> & { schedule?: OutboundCallDoc["schedule"] }, conv: Conversation): Settled {
  const transcript = (conv.transcript ?? [])
    .filter((t) => t.message?.trim())
    .map((t) => ({ role: t.role, text: t.message!.trim().slice(0, 600), at: Math.max(0, Math.round(t.time_in_call_secs ?? 0)) }))
    .slice(0, 80)
  const durationSecs = Math.max(0, Math.round(conv.metadata?.call_duration_secs ?? transcript.at(-1)?.at ?? 0))
  const spoke = transcript.some((t) => t.role === "user")
  const voicemail = (conv.transcript ?? []).some((t) => t.tool_calls?.some((c) => c.tool_name === "voicemail_detection"))
  const summary = conv.analysis?.transcript_summary?.trim().slice(0, 600) || undefined
  const collected = conv.analysis?.data_collection_results ?? {}

  let outcome: Settled["outcome"]
  if (call.reported && call.outcome) outcome = call.outcome
  else {
    const kind = asOutcome(collected.outcome?.value) ?? (voicemail ? "message_left" : !spoke ? "no_answer" : "unknown")
    const proposedStart = kind === "reschedule" ? parseProposedTime(collected.proposed_time?.value) : null
    const notes = typeof collected.notes?.value === "string" ? collected.notes.value.trim().slice(0, 300) : undefined
    outcome = { kind, ...(proposedStart && { proposedStart, proposedEnd: endFor(proposedStart, call.meeting, call.schedule?.durationMinutes) }), ...(notes && { notes }) }
  }
  if (voicemail && outcome.kind !== "reschedule") outcome = { ...outcome, kind: "message_left" }
  if (!spoke && !voicemail) outcome = { ...outcome, kind: "no_answer" }

  const status: OutboundStatus = conv.status === "failed" ? "failed" : voicemail ? "voicemail" : !spoke ? "no_answer" : "done"
  return { status, durationSecs, transcript, summary, outcome }
}

/** A moved meeting keeps its length; a new one (`minutes`) is as long as asked; otherwise a 30-minute slot. */
export function endFor(start: string, meeting?: { start: string; end: string }, minutes?: number): string {
  return addMinutes(start, meeting ? Math.max(5, minutesBetween(meeting.start, meeting.end)) : minutes && minutes > 0 ? minutes : 30)
}

/** Outside the hours a meeting would normally be moved to (same as check_time). */
const offHours = (local: string) => Number(local.slice(11, 13)) < 8 || Number(local.slice(11, 13)) >= 21

/**
 * What she tells the user afterwards, and the one question if a change is waiting.
 * `localNow`: a suggested time already behind it is reported, never asked about.
 * `changeReady: false`: the change couldn't be set up, so there's nothing a yes could do.
 */
export function callbackFor(
  call: Pick<OutboundCallDoc, "contact" | "outcome" | "status" | "meeting" | "summary" | "purpose"> & { provider?: OutboundCallDoc["provider"]; error?: string; meetingGone?: boolean; schedule?: OutboundCallDoc["schedule"] },
  today: string,
  opts: { localNow?: string; changeReady?: boolean } = {},
): { say: string; question?: string } {
  const who = firstName(call.contact.name)
  const link = call.provider === "link"
  const o = call.outcome ?? { kind: "unknown" as const }
  const notes = o.notes ? ` ${o.notes.replace(/\s+/g, " ").trim().replace(/[.!?]?$/, ".")}` : ""
  // Reached through a link: nobody "picked up", they opened it or didn't.
  if (link && call.status === "no_answer") return { say: `I sent ${who} a link to talk to me, but they haven't opened it. Want me to send it again?` }
  // A conversation that broke off still counts for whatever was settled in it.
  const settled = o.kind !== "unknown" && o.kind !== "no_answer"
  if (link && call.status === "failed" && !settled) return { say: `${who} opened my link, but the connection dropped before we could really talk. Want me to send it again?` }
  const kind = call.status === "done" || call.status === "voicemail" || (call.status === "failed" && settled) ? o.kind : call.status
  switch (kind) {
    case "no_answer":
      return { say: `I called ${who}, but there was no answer. Want me to try again later, or send a message instead?` }
    case "failed":
      return { say: `I couldn't get through to ${who}; the call didn't connect. Want me to try again?` }
    case "message_left":
      return { say: `${who} didn't pick up, so I left the message on their voicemail.${notes}` }
    case "agreed": {
      // Finding a time, and they agreed to meet but no time came of it.
      if (call.schedule) return { say: `I spoke to ${who}. They're happy to meet for the ${call.schedule.title}, but we didn't settle on a time.${notes} Want me to ask again with other times?` }
      // A question's answer is in the notes; with none, "agreed" is a yes.
      const said = call.meeting ? " They're all set for it." : call.purpose === "ask" ? (notes ? "" : " They said yes.") : " They've got the message."
      return { say: `I spoke to ${who}.${said}${notes}` }
    }
    case "declined":
      if (call.schedule) return { say: `I spoke to ${who}. None of those times work for them.${notes} Want me to ask about other days?` }
      return call.meeting ? { say: `I spoke to ${who}. They can't make the ${call.meeting.title}.${notes} Want me to find another time?` } : { say: `I spoke to ${who}. They said no.${notes}` }
    case "callback_later":
      return link
        ? { say: `${who} opened my link but couldn't talk just now.${notes || " They asked to talk later."} Want me to send it again later?` }
        : { say: `${who} couldn't talk just now.${notes || " They asked me to try again later."}` }
    case "reschedule": {
      if (call.schedule) {
        const what = `the ${call.schedule.title}`
        if (!o.proposedStart) return { say: `I spoke to ${who}. They'd like to meet for ${what}, but we didn't settle on a time.${notes}` }
        const at = spokenWhen(o.proposedStart, today)
        if (opts.localNow && o.proposedStart <= opts.localNow) return { say: `I spoke to ${who}. They picked ${at} for ${what}, but that time has already passed, so nothing is booked.${notes} Want me to ask again?` }
        const fits = offHours(o.proposedStart) ? " That's outside working hours." : o.free === false ? " That clashes with something in your calendar." : o.free ? " You're free then." : ""
        if (opts.changeReady === false) return { say: `I spoke to ${who}. They can do ${at} for ${what}.${fits}${notes} I couldn't set that up for you to approve, so nothing is booked.` }
        return { say: `I spoke to ${who}. They can do ${at} for ${what}.${fits}${notes}`, question: `Shall I book it${call.contact.email ? ` and send ${who} the invite` : ""}?` }
      }
      const meeting = call.meeting ? `the ${call.meeting.title}` : "a meeting"
      if (!o.proposedStart) return { say: `I spoke to ${who}. They'd like to move ${meeting}, but we didn't settle on a time.${notes}` }
      const when = spokenWhen(o.proposedStart, today)
      if (opts.localNow && o.proposedStart <= opts.localNow) return { say: `I spoke to ${who}. They suggested ${when} for ${meeting}, but that time has already passed, so nothing has changed.${notes} Want me to ask them for another time?` }
      const fit = offHours(o.proposedStart) ? " That's outside working hours." : o.free === false ? " That clashes with something in your calendar." : o.free ? " You're free then." : ""
      if (call.meeting && call.meetingGone) return { say: `I spoke to ${who}. They'd like to move ${meeting} to ${when}, but it's no longer in your calendar, so nothing has changed.${notes} Want me to set it up again at that time?` }
      // Which meeting is unknown (none with them this week, or more than one): there's no change to approve.
      if (!call.meeting) return { say: `I spoke to ${who}. They'd like to move a meeting with you to ${when}, but I couldn't tell which one, so nothing has changed.${fit}${notes} Tell me which meeting and I'll set it up for you to approve.` }
      if (opts.changeReady === false) return { say: `I spoke to ${who}. They'd like to move ${meeting} to ${when}.${fit}${notes} I couldn't set that up as a change for you to approve, so nothing has moved.` }
      return { say: `I spoke to ${who}. They'd like to move ${meeting} to ${when}.${fit}${notes}`, question: `Shall I move it to ${when} and let ${who} know?` }
    }
    default:
      return { say: `I spoke to ${who}.${call.summary ? ` ${call.summary}` : ""}${notes}${call.summary || notes ? "" : " I couldn't make out how it ended; what they said is in the app."}` }
  }
}

/** The short confirmation call once the user said yes. */
export function confirmMessage(userName: string, contactName: string, meeting: { title: string }, start: string, today: string): string {
  return `Hi ${firstName(contactName)}, Vaani again, ${firstName(userName)}'s assistant. ${firstName(userName)} is fine with ${spokenWhen(start, today)}, so the ${meeting.title} is moved; it's in the calendar. Thanks, bye.`
}

/**
 * What a screen may show for a failure: Vaani's own sentences as they are,
 * anything from a provider ("ContentSid Required", SIP codes) as plain words.
 */
export function plainError(raw?: string | null): string | null {
  if (!raw?.trim()) return null
  const t = raw.trim().replace(/\s+/g, " ")
  const technical = /twilio|contentsid|sip\b|invite|http|status|register-call|elevenlabs|groq|api|[a-z]+_[a-z]+|\b\d{3,}\b|ECONN|timeout/i.test(t)
  const sentence = /^[A-Z]/.test(t) && /[.!?]$/.test(t) && t.split(" ").length >= 4
  return sentence && !technical ? t : "It didn't go through."
}

/**
 * The provider's summary, in Vaani's words: it writes "The agent ... using a tool ... ended the call".
 * She's Vaani, and a talk link is a conversation, not a call.
 */
export function tidySummary(summary: string | null | undefined, link: boolean): string | null {
  if (!summary?.trim()) return null
  let s = summary
    .trim()
    .replace(/\b[Tt]he (?:AI )?(?:agent|assistant)(?:,? Vaani,?)?(?=[\s,.'’])/g, "Vaani")
    .replace(/\s+(?:using|via|with|through) (?:a|the|its) (?:[\w-]+ )?tool\b/gi, "")
  if (link) s = s.replace(/\b(?:phone )?call\b(?!ed|ing|s)/gi, "conversation").replace(/\bcalled\b/gi, "talked to")
  return s.replace(/\bVaani,? Vaani\b/g, "Vaani").replace(/\s{2,}/g, " ")
}

type GroupMember = Pick<OutboundCallDoc, "contact" | "status" | "outcome" | "purpose" | "meeting"> & { provider?: OutboundCallDoc["provider"]; openedAt?: Date | null; supersededBy?: string }

/** How one person in a group answered, in a few words: "yes", "can't (she's travelling)", "hasn't opened the link yet". */
export function memberLine(c: GroupMember, today: string): string {
  const link = c.provider === "link"
  const notes = c.outcome?.notes?.replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "")
  if (c.status === "queued" || c.status === "calling") return link ? (c.openedAt ? "is talking to me now" : "hasn't opened the link yet") : "hasn't answered yet"
  const settled = c.outcome && c.outcome.kind !== "unknown" && c.outcome.kind !== "no_answer"
  if (c.status === "failed" && !settled) return "didn't get it (it didn't go through)"
  if (c.status === "no_answer" || c.outcome?.kind === "no_answer") return link ? "didn't open the link" : "didn't answer"
  switch (c.outcome?.kind) {
    case "agreed":
      return c.purpose === "ask" ? (notes ? `yes (${notes})` : "yes") : c.meeting ? `all set${notes ? ` (${notes})` : ""}` : notes ? `got it (${notes})` : "got it"
    case "declined":
      return notes ? `can't (${notes})` : "can't"
    case "reschedule":
      return c.outcome.proposedStart ? `asked for ${spokenWhen(c.outcome.proposedStart, today)}${notes ? ` (${notes})` : ""}` : `wants another time${notes ? ` (${notes})` : ""}`
    case "callback_later":
      return notes ? `couldn't talk yet (${notes})` : "couldn't talk yet"
    case "message_left":
      return "got a voicemail"
    default:
      return notes ? `talked (${notes})` : "talked, but I couldn't tell how it ended"
  }
}

/**
 * One report for a message sent to several people: who answered and how, and who hasn't yet. The
 * title counts the answers ("3 of 4 got back"); for a question, the yeses too.
 */
export function groupSummary(calls: GroupMember[], today: string): { title: string; say: string; done: boolean } {
  const live = calls.filter((c) => c.status === "queued" || c.status === "calling")
  const answered = calls.filter((c) => c.status !== "queued" && c.status !== "calling" && c.outcome && ["agreed", "declined", "reschedule", "message_left", "callback_later"].includes(c.outcome.kind))
  const asked = calls.some((c) => c.purpose === "ask")
  const yes = calls.filter((c) => c.outcome?.kind === "agreed").length
  const n = calls.length
  // Everyone settled: a question's result ("2 of 3 said yes"); before that, how many are in so far.
  const title = live.length === 0 && asked ? `${yes} of ${n} said yes` : answered.length === n ? `All ${n} got back` : `${answered.length} of ${n} got back${asked && answered.length ? `, ${yes} yes` : ""}`
  // Answers first, then who's still to come.
  const order = [...calls].sort((a, b) => Number(live.includes(a)) - Number(live.includes(b)))
  const lines = order.map((c) => `${firstName(c.contact.name)}: ${memberLine(c, today)}`)
  return { title, say: `${title}. ${lines.join(". ")}.`, done: live.length === 0 }
}
