// The morning call, server side: settings, preparing the briefing before the
// call (triage done, facts gathered, script written and checked), ringing the
// browser, the missed-call nudge, and pairing the iPhone app. Every step is
// claimed atomically in MongoDB, so overlapping schedulers never duplicate work.

import { createHash, randomBytes, randomInt } from "node:crypto"
import type { LanguageModel } from "ai"
import type { Db } from "mongodb"
import { after } from "next/server"
import { getModel } from "@/lib/agent/model"
import { buildCallFacts, type Category } from "@/lib/calls/facts"
import { CALL_OVER_MIN, callsNear, isDate, MISSED_AFTER_MIN, nextCall, PREP_LEAD_MIN, READY_BY_MIN, RING_WINDOW_MIN, shiftDate, spokenTime, timeOn } from "@/lib/calls/schedule"
import { addDepth, writeScript } from "@/lib/calls/script"
import { collections } from "@/lib/db/mongo"
import type { CallBriefingDoc, CallFollowUps, CallSettingsDoc, DeviceTokenDoc, SessionDoc } from "@/lib/db/schema"
import { SESSION_TTL_MS, touchSession } from "@/lib/db/sessions"
import { hitLimit, peekLimit } from "@/lib/db/rate-limit"
import { cached, cacheKey } from "@/lib/db/tool-cache"
import { addMinutes, minutesBetween, nowLocal } from "@/lib/time"
import { getWeather } from "@/lib/weather"
import { GoogleAuthExpiredError } from "@/lib/workspace/google"
import type { VoipSender } from "./apns"
import { sendToSession, type Sender } from "./push"
import { BACKGROUND_DAILY_LIMIT } from "./routines"
import { repliesSince } from "./replies"
import { promisesForCall } from "./promises"
import { isWrapId, wrapUpFor } from "./wrapup"
import { birthdaysForCall } from "./birthdays"
import { todoDue } from "./lists"
import { tripsForCall } from "./trips"
import { webSearch } from "@/lib/search"
import { sharedQuota } from "./quotas"
import { triageSession } from "./triage"
import { buildWorkspace } from "./workspace"

const DEMO_CITY = "Bengaluru"
const BRIEFING_TTL_MS = 3 * 24 * 60 * 60_000
/** How long one worker owns a preparation before another may take over. */
const LEASE_MS = 5 * 60_000
/** Unread mail fetched for the call; hitting it means "at least" this many. */
const UNREAD_LIMIT = 10
/** Preparing one briefing (mail, calendar, sorting, the script), under the 60 s function limit with room to save it. */
const BRIEFING_BUDGET_MS = 45_000
/** Kept for writing the script when sorting mail runs long. */
const SCRIPT_RESERVE_MS = 22_000
/** Briefings built on the spot (not by the scheduler), per session per day. */
const ON_THE_SPOT_PER_DAY = 40
const DAY_MS = 24 * 60 * 60_000

/** Something the caller asked for that can't be served, with the HTTP status to answer with. */
export class CallError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}
/** A paired phone stays paired this long without being used. */
const DEVICE_TTL_MS = 60 * 24 * 60 * 60_000
const hash = (s: string) => createHash("sha256").update(s).digest("base64url")

export const DEFAULT_SETTINGS = { enabled: false, time: "06:00", days: [0, 1, 2, 3, 4, 5, 6], webPush: false, ring: "alarm" as const, perDay: {} as Record<string, string>, overrides: {} as Record<string, string> }

/** One-off dates that haven't passed yet. */
const upcoming = (overrides: Record<string, string> | undefined, timeZone: string) => {
  const today = nowLocal(timeZone).slice(0, 10)
  return Object.fromEntries(Object.entries(overrides ?? {}).filter(([date]) => date >= today))
}

// ---- Settings ----

export async function getCallSettings(db: Db, session: SessionDoc) {
  const s = await collections(db).callSettings.findOne({ _id: session._id })
  return s
    ? { enabled: s.enabled, time: s.time, days: s.days, timeZone: s.timeZone, city: s.city ?? null, webPush: s.webPush, ring: s.ring ?? "alarm", perDay: s.perDay ?? {}, overrides: upcoming(s.overrides, s.timeZone), voice: s.voice ?? null }
    : { ...DEFAULT_SETTINGS, timeZone: session.timeZone, city: null }
}

export async function saveCallSettings(
  db: Db,
  session: SessionDoc,
  patch: { enabled: boolean; time: string; days: number[]; timeZone: string; city?: string | null; webPush?: boolean; ring?: "alarm" | "call"; perDay?: Record<string, string>; overrides?: Record<string, string>; voice?: string | null },
  now = new Date(),
) {
  const existing = await collections(db).callSettings.findOne({ _id: session._id })
  const doc: CallSettingsDoc = {
    _id: session._id,
    enabled: patch.enabled,
    time: patch.time,
    days: patch.days,
    timeZone: patch.timeZone,
    city: patch.city === undefined ? (existing?.city ?? null) : patch.city,
    webPush: patch.webPush ?? existing?.webPush ?? false,
    ring: patch.ring ?? existing?.ring ?? "alarm",
    perDay: patch.perDay ?? existing?.perDay ?? {},
    overrides: patch.overrides ?? existing?.overrides ?? {},
    ...((patch.voice === undefined ? existing?.voice : patch.voice) ? { voice: patch.voice === undefined ? existing?.voice : patch.voice! } : {}),
    updatedAt: now,
    expiresAt: new Date(now.getTime() + DEVICE_TTL_MS),
  }
  await collections(db).callSettings.replaceOne({ _id: session._id }, doc, { upsert: true })
  // A briefing prepared for a time that no longer applies is dropped, so the new time gets a fresh one.
  // Never one that already rang or was answered (that would ring again), a test, or a snooze.
  const c = collections(db).callBriefings
  const unrung = await c
    .find({ sessionId: session._id, rungAt: { $exists: false }, callRungAt: { $exists: false }, answeredAt: { $exists: false }, _id: { $not: /(:test|~\d{4}|:cb-[a-f0-9]+)$/ } })
    .project<Pick<CallBriefingDoc, "_id" | "date" | "callAt" | "timeZone">>({ date: 1, callAt: 1, timeZone: 1 })
    .toArray()
  const stale = unrung.filter((b) => b.timeZone !== doc.timeZone || b.callAt !== `${b.date}T${timeOn(doc, b.date) ?? "--:--"}`)
  if (stale.length) await c.deleteMany({ _id: { $in: stale.map((b) => b._id) } })
  return getCallSettings(db, session)
}

/** At most this many topics, each one headline (a cached news search, within the daily search budget). */
export const MAX_NEWS_TOPICS = 3

/** A headline for each topic the user picked, from the last day's news (cached an hour, shared by everyone asking). */
async function headlines(db: Db, session: SessionDoc): Promise<{ topic: string; headline: string; source: string }[]> {
  const topics = (await collections(db).callSettings.findOne({ _id: session._id }, { projection: { newsTopics: 1 } }))?.newsTopics?.slice(0, MAX_NEWS_TOPICS) ?? []
  const out: { topic: string; headline: string; source: string }[] = []
  for (const topic of topics) {
    const r = await cached(db, cacheKey("search", { query: topic, news: true, recency: "day" }), 60 * 60_000, () =>
      webSearch(topic, { news: true, recency: "day" }, { tavilyKey: process.env.TAVILY_API_KEY, allowTavily: async () => (await sharedQuota(db, "tavily", session)).ok }),
    ).catch(() => null)
    const top = r?.results.find((x) => x.title?.trim())
    if (top) out.push({ topic, headline: top.title.trim(), source: (() => { try { return new URL(top.url).hostname.replace(/^www\./, "") } catch { return r!.provider } })() })
  }
  return out
}

// ---- Preparing ----

/**
 * Builds the briefing for `callAt`: fresh triage of new mail, today's calendar,
 * weather and waiting requests, then a checked script. Any part that fails is
 * left out rather than failing the call.
 */
export async function buildBriefing(
  db: Db,
  session: SessionDoc,
  opts: { timeZone: string; callAt: string; city?: string | null; model?: LanguageModel | null; triage?: boolean; triageMs?: number; now?: Date; scriptTimeoutMs?: number; attempts?: number },
) {
  const now = opts.now ?? new Date()
  // Everything here ends well inside the 60-second function limit (a cut-off function leaves the call
  // with nothing, and its lease blocks a retry for minutes): sorting mail gets what the script can spare.
  const finishBy = Date.now() + BRIEFING_BUDGET_MS
  const ws = buildWorkspace(session, opts.timeZone)
  const day = opts.callAt.slice(0, 10)
  // Mail and calendar are always read fresh, and new mail is sorted first (urgent, needs a reply, phishing,
  // newsletters). A call that must start now gets a few seconds of it; whatever isn't sorted in time
  // falls back to the code's own rules in the facts, so phishing and bulk mail are never read as news.
  if (opts.triage !== false) {
    const quick = opts.model === null
    const triageMs = opts.triageMs ?? (quick ? 4_000 : 15_000)
    const deadline = Math.min(Date.now() + triageMs, finishBy - SCRIPT_RESERVE_MS)
    const triage = triageSession(db, session, { now, deadline, max: triageMs <= 5_000 ? 4 : 10, workspace: ws }).catch((err) => {
      console.warn("[vaani] call triage skipped:", err instanceof Error ? err.message : err)
    })
    // Never wait past the deadline for the email being sorted when time ran out.
    await Promise.race([triage, new Promise((resolve) => setTimeout(resolve, deadline - Date.now() + 2_000))])
  }

  const city = session.google ? opts.city : DEMO_CITY
  const [events, unread, weather, waiting, recent] = await Promise.allSettled([
    ws.listEvents({ from: `${day}T00:00`, to: `${day}T23:59` }),
    // The Primary tab only: promotions, social and newsletters never make the call.
    ws.listEmails({ unreadOnly: true, primaryOnly: true, limit: UNREAD_LIMIT }),
    // Two days: a call just after midnight (prepared the evening before) still gets its own day's forecast.
    city ? cached(db, cacheKey("weather", { city, days: 2 }), 30 * 60_000, () => getWeather(city, 2)) : Promise.reject(new Error("no city")),
    collections(db).proposals.countDocuments({ sessionId: session._id, status: "pending" }),
    // The latest mail, read or not: a recap when nothing is unread.
    ws.listEmails({ primaryOnly: true, limit: 3 }),
  ])
  // People who wrote back to what Vaani sent in the last day.
  const replies = await repliesSince(db, session._id, new Date(now.getTime() - 24 * 60 * 60_000)).catch(() => [])
  const promises = await promisesForCall(db, session._id, day).catch(() => [])
  const birthdays = await birthdaysForCall(db, session, day).catch(() => [])
  const todos = await todoDue(db, session._id, day).catch(() => [])
  const trips = await tripsForCall(db, session._id, day).catch(() => [])
  const news = await headlines(db, session).catch(() => [])
  const mail = unread.status === "fulfilled" ? unread.value : []
  // An expired Google connection won't fix itself: the call tells them to reconnect (from the template, no model).
  const reconnect = [events, unread].some((r) => r.status === "rejected" && r.reason instanceof GoogleAuthExpiredError)
  const triaged = await collections(db)
    .triage.find({ sessionId: session._id, emailId: { $in: mail.map((m) => m.id) } })
    .toArray()
  const facts = buildCallFacts({
    ownerName: ws.owner().name,
    callAt: opts.callAt,
    events: events.status === "fulfilled" ? events.value : [],
    unread: mail,
    recent: recent.status === "fulfilled" ? recent.value : [],
    triage: new Map(triaged.map((t) => [t.emailId, { category: t.category as Category, summary: t.summary, hasDraft: Boolean(t.proposalId) }])),
    waiting: waiting.status === "fulfilled" ? waiting.value : 0,
    weather: weather.status === "fulfilled" ? weather.value : null,
    // A failed fetch is said as "couldn't reach", never as "clear".
    calendarOk: events.status === "fulfilled",
    inboxOk: unread.status === "fulfilled",
    unreadCapped: mail.length >= UNREAD_LIMIT,
    reconnect,
    replies,
    promises,
    birthdays,
    todos,
    trips,
    news,
  })
  // Real Gmail never goes to a provider that may train on it (see getModel).
  let model = reconnect ? null : opts.model
  if (model === undefined) {
    try {
      // A model that hangs is left after 12 s, so the next one still fits in the script's time.
      model = getModel({ privateData: Boolean(session.google), generateMs: 12_000 })
    } catch {
      model = null
    }
  }
  const script = await writeScript(model, facts, { timeoutMs: opts.scriptTimeoutMs, attempts: opts.attempts, deadline: finishBy })
  // How many problems, never what they were: they quote names and subjects from the user's mail.
  if (script.by === "template" && script.problems.length) console.warn(`[vaani] call script fell back to the template (${script.problems.length} problem${script.problems.length === 1 ? "" : "s"})`)
  // What to do after the call: the emails worth acting on, and the next meetings.
  const followUps: CallFollowUps = {
    emails: facts.emails
      .filter((m) => m.category === "urgent" || m.category === "needs_reply" || m.relatedEvent)
      .slice(0, 4)
      .map((m) => ({ id: m.id, from: m.from, subject: m.subject, category: m.category, ...(session.google && { url: `https://mail.google.com/mail/u/0/#all/${m.id}` }) })),
    events: facts.events
      .slice(0, 3)
      .map((e) => ({ id: e.id, title: e.title, at: e.at, start: e.start, ...(e.joinUrl && { joinUrl: e.joinUrl }), ...(e.url && { url: e.url }) })),
  }
  return {
    sections: addDepth(script.sections, facts),
    followUps,
    attention: facts.attention,
    by: script.by,
    stats: { events: facts.events.length, unread: facts.counts.unread, urgent: facts.counts.urgent, waiting: facts.waiting },
    eventsSeen: facts.events.map((e) => ({ id: e.id, title: e.title, start: e.start })),
  }
}

/**
 * Prepares the briefing once: the first worker claims it with a lease, a
 * crashed worker's lease expires and another takes over, and a finished one
 * is left alone. Returns the ready briefing, or null if another worker holds it.
 */
export async function prepareCall(
  db: Db,
  session: SessionDoc,
  settings: Pick<CallSettingsDoc, "timeZone" | "city">,
  call: { date: string; callAt: string },
  opts: { model?: LanguageModel | null; now?: Date; id?: string; triage?: boolean; triageMs?: number; scriptTimeoutMs?: number; attempts?: number } = {},
): Promise<CallBriefingDoc | null> {
  const now = opts.now ?? new Date()
  const c = collections(db).callBriefings
  const _id = opts.id ?? `${session._id}:${call.date}`
  const existing = await c.findOne({ _id })
  if (existing?.status === "ready") return existing
  const lease = new Date(now.getTime() + LEASE_MS)
  let claimed = false
  if (!existing) {
    try {
      await c.insertOne({
        _id,
        sessionId: session._id,
        date: call.date,
        callAt: call.callAt,
        timeZone: settings.timeZone,
        status: "preparing",
        leaseUntil: lease,
        sections: [],
        attention: [],
        stats: { events: 0, unread: 0, urgent: 0, waiting: 0 },
        eventsSeen: [],
        by: "template",
        createdAt: now,
        expiresAt: new Date(now.getTime() + BRIEFING_TTL_MS),
      })
      claimed = true
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err
    }
  }
  if (!claimed) {
    const takeover = await c.updateOne({ _id, status: "preparing", leaseUntil: { $lt: now } }, { $set: { leaseUntil: lease } })
    if (takeover.modifiedCount === 0) return null
  }
  try {
    const b = await buildBriefing(db, session, { timeZone: settings.timeZone, callAt: call.callAt, city: settings.city, model: opts.model, now, triage: opts.triage, triageMs: opts.triageMs, scriptTimeoutMs: opts.scriptTimeoutMs, attempts: opts.attempts })
    // Only while this worker still holds the lease: a slower one never overwrites a newer result.
    const done = await c.findOneAndUpdate(
      { _id, status: "preparing", leaseUntil: lease },
      { $set: { ...b, status: "ready", preparedAt: new Date(), callAt: call.callAt }, $unset: { leaseUntil: "", prepareAt: "" } },
      { returnDocument: "after" },
    )
    const ready = done ?? (await c.findOne({ _id, status: "ready" }))
    // The realistic voice, made now so the call starts without a wait (its sentences are then cached).
    if (ready && session.google) {
      const warm = () => warmVoice(db, session, ready).catch((err) => console.warn("[vaani] voice warm-up skipped:", err instanceof Error ? err.message : err))
      // After the response, but still within this function's life: a plain promise is frozen with it.
      try {
        after(warm)
      } catch {
        void warm() // outside a request (tests, scripts)
      }
    }
    return ready
  } catch (err) {
    // Let the next minute's pass retry straight away.
    await c.updateOne({ _id, status: "preparing", leaseUntil: lease }, { $set: { leaseUntil: new Date(0) } })
    throw err
  }
}

/**
 * Makes every sentence of a prepared briefing in the phone's realistic voice,
 * so the morning call plays straight from the cache. Only when a voice is set
 * and credits allow; the phone falls back to the device voice otherwise.
 */
export async function warmVoice(db: Db, session: SessionDoc, b: CallBriefingDoc) {
  const s = await collections(db).callSettings.findOne({ _id: session._id }, { projection: { voice: 1 } })
  if (!s?.voice) return 0
  const { splitForSynthesis, takeSentences } = await import("@/lib/voice/speech")
  const { speakRealistic, TtsUnavailable } = await import("./tts")
  // What every call plays. The shorter and longer versions are asked for rarely, and made then:
  // warming them too tripled the credits a day costs.
  const texts = b.sections.map((sec) => sec.text).filter(Boolean)
  const sentences = [...new Set(texts.flatMap((t) => takeSentences(t, true).sentences).flatMap((sentence) => splitForSynthesis(sentence)))]
  let made = 0
  let stopped = false
  // A few at a time: one by one took longer than the function lives.
  for (let i = 0; i < sentences.length && !stopped; i += WARM_AT_ONCE) {
    const results = await Promise.allSettled(sentences.slice(i, i + WARM_AT_ONCE).map((text) => speakRealistic(db, session, { text, purpose: "call", voice: s.voice })))
    for (const r of results) {
      if (r.status === "fulfilled") made++
      else if (r.reason instanceof TtsUnavailable) stopped = true // no credits or not allowed: stop, don't keep asking
      else throw r.reason
    }
  }
  return made
}

const WARM_AT_ONCE = 3

// ---- The scheduler pass (every minute) ----

type Due = { settings: CallSettingsDoc; session: SessionDoc; call: { date: string; callAt: string; minutesToCall: number }; fresh?: boolean }

/**
 * Every minute: ring what's ready first (cheap, so nobody's ring waits behind
 * someone else's preparation), then prepare what's coming up, then the
 * snoozed call-backs. Stops at the deadline; the next minute carries on.
 */
export async function runCallPass(db: Db, opts: { send?: Sender; voip?: VoipSender; now?: Date; model?: LanguageModel | null; deadline?: number } = {}) {
  const now = opts.now ?? new Date()
  const stats = { checked: 0, prepared: 0, rung: 0, called: 0, missed: 0, errors: 0 }
  const c = collections(db)
  const late = () => Boolean(opts.deadline && Date.now() > opts.deadline)

  const due: Due[] = []
  for (const settings of await c.callSettings.find({ enabled: true, expiresAt: { $gt: now } }).limit(2000).toArray()) {
    const calls = callsNear(settings, nowLocal(settings.timeZone, now), { timeZone: settings.timeZone, now })
    if (!calls.length) continue
    const session = await c.sessions.findOne({ _id: settings._id, expiresAt: { $gt: now } })
    if (!session) continue
    // A call someone relies on keeps its session and its settings alive.
    await touchSession(db, session._id, undefined, now)
    await c.callSettings.updateOne({ _id: settings._id }, { $max: { expiresAt: new Date(now.getTime() + DEVICE_TTL_MS) } })
    for (const call of calls) due.push({ settings, session, call })
  }
  stats.checked = due.length

  // 1. Ring and nudge everything that's ready.
  const waiting: Due[] = []
  for (const d of due) {
    if (late()) break
    try {
      const b = await c.callBriefings.findOne({ _id: `${d.session._id}:${d.call.date}` })
      if (b?.status === "ready") await ringAndNudge(db, d, b, now, opts, stats)
      else waiting.push({ ...d, fresh: !b })
    } catch (err) {
      stats.errors++
      console.error("[vaani] call ring failed for a session:", err instanceof Error ? err.message : err)
    }
  }

  // 2. Prepare what's coming up (the soonest first); at ringing time without a briefing, the instant template.
  waiting.sort((a, b) => a.call.minutesToCall - b.call.minutesToCall)
  for (const d of waiting) {
    if (late()) break
    if (d.call.minutesToCall <= -RING_WINDOW_MIN) continue // too late to ring: served on the spot if they call back
    try {
      // A demo session's scripted call spends the shared background budget (a new preparation only); past it, the template.
      const scripted = d.call.minutesToCall > 0 && (d.session.google || !d.fresh || (await hitLimit(db, "bg-global", "all", BACKGROUND_DAILY_LIMIT, DAY_MS, now.getTime())).ok)
      const ready = await prepareCall(db, d.session, d.settings, d.call, { now, model: scripted ? opts.model : null })
      if (ready) {
        stats.prepared++
        await ringAndNudge(db, d, ready, now, opts, stats)
      }
    } catch (err) {
      stats.errors++
      console.error("[vaani] call preparation failed for a session:", err instanceof Error ? err.message : err)
    }
  }

  // 3. Snoozed call-backs: prepared fresh a few minutes before they ring (the phone rings itself).
  const snoozes = await c.callBriefings
    .find({ snoozeOf: { $exists: true }, status: "preparing", prepareAt: { $lte: now }, leaseUntil: { $lt: now } })
    .sort({ prepareAt: 1 })
    .limit(20)
    .toArray()
  for (const b of snoozes) {
    if (late()) break
    try {
      const [session, s] = await Promise.all([c.sessions.findOne({ _id: b.sessionId, expiresAt: { $gt: now } }), c.callSettings.findOne({ _id: b.sessionId })])
      // Gone, or long past its time: it will never be played, so it mustn't block the queue.
      if (!session || minutesBetween(b.callAt, nowLocal(b.timeZone, now)) > CALL_OVER_MIN) {
        await c.callBriefings.deleteOne({ _id: b._id, status: "preparing" })
        continue
      }
      if (await prepareCall(db, session, { timeZone: b.timeZone, city: s?.city }, { date: b.date, callAt: b.callAt }, { now, model: opts.model, id: b._id })) stats.prepared++
    } catch (err) {
      stats.errors++
      console.error("[vaani] snoozed call failed to prepare:", err instanceof Error ? err.message : err)
    }
  }
  return stats
}

/** The ring (browser push and/or the iPhone as a call), once each, and one missed-call nudge. */
async function ringAndNudge(db: Db, d: Due, briefing: CallBriefingDoc, now: Date, opts: { send?: Sender; voip?: VoipSender }, stats: { rung: number; called: number; missed: number }) {
  const c = collections(db)
  const { settings: s, session, call } = d
  const _id = briefing._id
  const ringing = call.minutesToCall <= 0 && call.minutesToCall > -RING_WINDOW_MIN
  const settled = { answeredAt: { $exists: false }, declinedAt: { $exists: false } }

  // The iPhone, as a real call (VoIP push). If Apple's push service fails (or throws), the next minute tries again.
  if (ringing && s.ring === "call" && opts.voip) {
    const claim = await c.callBriefings.updateOne({ _id, callRungAt: { $exists: false }, ...settled }, { $set: { callRungAt: now } })
    if (claim.modifiedCount === 1) {
      const phones = await ringPhones(db, session._id, { id: call.date }, opts.voip).catch((err) => {
        console.error("[vaani] VoIP ring failed:", err instanceof Error ? err.message : err)
        return 0
      })
      if (phones > 0) stats.called++
      else await c.callBriefings.updateOne({ _id, callRungAt: now }, { $unset: { callRungAt: "" } })
    }
  }
  if (!s.webPush || !opts.send) return

  if (ringing) {
    const claim = await c.callBriefings.updateOne({ _id, rungAt: { $exists: false }, ...settled }, { $set: { rungAt: now } })
    if (claim.modifiedCount === 1) {
      const browsers = await sendToSession(db, session._id, { title: "Vaani is calling", body: "Your briefing", url: `/call?id=${encodeURIComponent(call.date)}`, tag: "vaani-call", kind: "call" }, opts.send).catch((err) => {
        console.error("[vaani] call ring failed:", err instanceof Error ? err.message : err)
        return 0
      })
      // Nothing rang (the push service failed, or no browser is subscribed): release the claim, so the
      // next minute tries again and no "missed call" is sent for a call that never rang.
      if (browsers > 0) stats.rung++
      else await c.callBriefings.updateOne({ _id, rungAt: now }, { $unset: { rungAt: "" } })
    }
  }
  // One missed-call nudge if nobody answered or declined. It opens the briefing, not another ring.
  const rungAt = (await c.callBriefings.findOne({ _id }, { projection: { rungAt: 1 } }))?.rungAt
  if (rungAt && now.getTime() - rungAt.getTime() >= MISSED_AFTER_MIN * 60_000) {
    const claim = await c.callBriefings.updateOne({ _id, missedAt: { $exists: false }, ...settled }, { $set: { missedAt: now } })
    if (claim.modifiedCount === 1) {
      await sendToSession(db, session._id, { title: "Missed call from Vaani", body: "Tap to hear your briefing", url: `/call?id=${encodeURIComponent(call.date)}&missed=1`, tag: "vaani-call" }, opts.send)
      stats.missed++
    }
  }
}

// ---- Serving a briefing ----

/** What changed on the calendar since the briefing was prepared, in one sentence (or null). */
export function changesSince(seen: CallBriefingDoc["eventsSeen"], now: { id: string; title: string; start: string }[]): string | null {
  const before = new Map(seen.map((e) => [e.id, e]))
  const after = new Map(now.map((e) => [e.id, e]))
  const at = (start: string) => spokenTime(start.slice(11, 16))
  const parts: string[] = []
  for (const e of now) if (!before.has(e.id)) parts.push(`${e.title} was added at ${at(e.start)}`)
  // Gone from today: cancelled, or moved to another day. Either way, not today any more.
  for (const e of seen) if (!after.has(e.id)) parts.push(`${e.title} is no longer on today's calendar`)
  for (const e of now) {
    const old = before.get(e.id)
    if (old && old.start !== e.start) parts.push(`${e.title} moved to ${at(e.start)}`)
  }
  if (!parts.length) return null
  const shown = parts.slice(0, 3)
  const more = parts.length - shown.length
  const listed = shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`
  return `${parts.length === 1 ? "One update" : "A few updates"} since I prepared this: ${listed}${more ? `, plus ${more} more change${more === 1 ? "" : "s"}` : ""}.`
}

export function publicBriefing(b: CallBriefingDoc, extra: { ownerName: string; update?: string | null }) {
  return {
    id: b._id.split(":").slice(1).join(":"),
    date: b.date,
    callAt: b.callAt,
    preparedAt: b.preparedAt ?? null,
    by: b.by,
    owner: { name: extra.ownerName },
    update: extra.update ?? null,
    sections: b.sections,
    attention: b.attention,
    stats: b.stats,
    followUps: b.followUps ?? { emails: [], events: [] },
    answeredAt: b.answeredAt ?? null,
    callback: b.callback ?? null,
  }
}

/** A call-back after a phone call she made: "cb-<hex>". */
export const isCallbackId = (id: unknown): id is string => typeof id === "string" && /^cb-[a-f0-9]{8,16}$/.test(id)

/**
 * The briefing for a client that's about to play it:
 * - a test ("Test call"): made fresh, with the model;
 * - a snoozed call-back ("2026-09-29~0610"): the one prepared for it, or made now;
 * - around the scheduled call: the prepared one (made now, instantly, if the scheduler missed it);
 * - any other time ("Hear it now", a missed call answered hours later): a
 *   briefing as of now, so it never says "your first meeting starts at 10"
 *   at noon;
 * - an earlier day: what it said then, if it's still kept.
 * Plus one sentence for anything on the calendar that changed since it was prepared.
 */
export async function briefingForCaller(db: Db, session: SessionDoc, opts: { timeZone: string; test?: boolean; date?: string; now?: Date }) {
  const now = opts.now ?? new Date()
  const settings = await getCallSettings(db, session)
  const timeZone = settings.enabled ? settings.timeZone : opts.timeZone
  const local = nowLocal(timeZone, now)
  const today = local.slice(0, 10)
  const c = collections(db).callBriefings
  const sid = session._id
  const place = { timeZone, city: settings.city }
  // Made on the spot, outside the scheduler: rate-limited, since each one reads the whole workspace.
  const budget = async () => {
    if (!(await hitLimit(db, "call-build", sid, ON_THE_SPOT_PER_DAY, DAY_MS, now.getTime())).ok) throw new CallError("That's a lot of briefings today. Try again tomorrow.", 429)
  }

  let b: CallBriefingDoc | null
  let asOfNow = false
  const snooze = opts.date && /^\d{4}-\d{2}-\d{2}~\d{4}$/.test(opts.date) && isDate(opts.date.slice(0, 10)) ? opts.date : null

  // The evening wrap-up ("wrap-2026-10-07"): today's only, made now if it wasn't yet.
  if (isWrapId(opts.date)) {
    if (opts.date.slice(5) !== today) throw new CallError("That wrap-up isn't kept any more.", 404)
    return publicBriefing(await wrapUpFor(db, session, today, now), { ownerName: buildWorkspace(session, timeZone).owner().name })
  }
  if (isCallbackId(opts.date)) {
    // What she has to say after a call she made for the user: ready the moment the call ended.
    b = await c.findOne({ _id: `${sid}:${opts.date}`, status: "ready" })
    if (!b) throw new CallError("That call-back isn't kept any more.", 404)
    return publicBriefing(b, { ownerName: buildWorkspace(session, timeZone).owner().name })
  }
  if (opts.test || opts.date === "test") {
    const id = `${sid}:test`
    if (opts.test) await c.deleteOne({ _id: id })
    b = await c.findOne({ _id: id, status: "ready" })
    if (!b) {
      await budget()
      b = await prepareOrWait(db, session, place, { date: today, callAt: local }, { now, id })
    }
    asOfNow = true
  } else if (snooze) {
    const id = `${sid}:${snooze}`
    b = await c.findOne({ _id: id })
    if (b?.status !== "ready") {
      if (!b) await budget()
      // A queued call-back can be claimed early (answered before its time): nobody else is on it yet.
      if (b?.prepareAt) await c.updateOne({ _id: id, status: "preparing", prepareAt: { $exists: true } }, { $set: { leaseUntil: new Date(0) } })
      b = await prepareOrWait(db, session, place, { date: snooze.slice(0, 10), callAt: b?.callAt ?? local }, { now, id, model: null })
    }
  } else {
    const date = opts.date === undefined || opts.date === "today" ? today : isDate(opts.date) ? opts.date : null
    if (!date || date < shiftDate(today, -2) || date > shiftDate(today, 1)) throw new CallError("There's no briefing for that day.", 404)
    const time = settings.enabled ? timeOn(settings, date) : null
    const scheduledAt = time ? `${date}T${time}` : null
    const minutesToCall = scheduledAt ? minutesBetween(local, scheduledAt) : null
    if (date < today) {
      b = await c.findOne({ _id: `${sid}:${date}`, status: "ready" })
      if (!b) throw new CallError("That briefing isn't kept any more.", 404)
    } else if (scheduledAt && minutesToCall !== null && minutesToCall <= PREP_LEAD_MIN && minutesToCall > -CALL_OVER_MIN) {
      // Around the scheduled call: the prepared briefing, or (the scheduler missed it) one made now, instantly when it's due.
      const id = `${sid}:${date}`
      b = await c.findOne({ _id: id, status: "ready" })
      if (!b) b = await prepareOrWait(db, session, place, { date, callAt: scheduledAt }, { now, id, model: minutesToCall > READY_BY_MIN ? undefined : null })
    } else if (date === today) {
      // Any other time today: as of now, under its own id so the scheduled call keeps its own.
      // Made fresh every time (a minute-level id, deleted first): what's in the inbox right now.
      const id = `${sid}:${today}~${local.slice(11, 16).replace(":", "")}`
      await c.deleteOne({ _id: id })
      await budget()
      // Someone is waiting on it (the phone gives up after 20 s): a few seconds of mail sorting, then the script.
      b = await prepareOrWait(db, session, place, { date: today, callAt: local }, { now, id, triageMs: 5_000, scriptTimeoutMs: 8000, attempts: 1 })
      asOfNow = true
    } else {
      throw new CallError("Tomorrow's briefing is prepared shortly before the call.", 404)
    }
  }

  const ws = buildWorkspace(session, timeZone)
  let update: string | null = null
  if (!asOfNow && !snooze && b.date === today) {
    const events = await ws.listEvents({ from: `${b.date}T00:00`, to: `${b.date}T23:59` }).catch(() => null)
    // Compare like with like: the timed meetings still ahead of the call, as the briefing saw them.
    const ahead = events?.filter((e) => e.start >= `${b!.date}T00:00` && minutesBetween(e.start, e.end) < 24 * 60 && e.end > b!.callAt)
    if (ahead) update = changesSince(b.eventsSeen, ahead.map((e) => ({ id: e.id, title: e.title, start: e.start })))
  }
  return publicBriefing(b, { ownerName: ws.owner().name, update })
}

/** Prepares (or waits a little for whoever is preparing) and returns the ready briefing. */
async function prepareOrWait(
  db: Db,
  session: SessionDoc,
  place: Pick<CallSettingsDoc, "timeZone" | "city">,
  call: { date: string; callAt: string },
  opts: Parameters<typeof prepareCall>[4] & { id: string },
): Promise<CallBriefingDoc> {
  let b = await prepareCall(db, session, place, call, opts)
  // Someone else is preparing it right now: wait for them rather than duplicating the work.
  for (let i = 0; !b && i < 10; i++) {
    await new Promise((r) => setTimeout(r, 1000))
    b = await collections(db).callBriefings.findOne({ _id: opts.id, status: "ready" })
  }
  if (!b) throw new CallError("Your briefing is still being prepared. Try again in a moment.", 503)
  return b
}

// ---- Snooze and smart wake ----

/**
 * "Call me back in 10 minutes" (or "at 7:30", up to 16 hours on): a new call, prepared fresh by the scheduler
 * shortly before it rings (the phone schedules the ring itself). Returns its id.
 */
export async function snoozeCall(db: Db, session: SessionDoc, opts: { from: string; minutes: number; now?: Date }) {
  const now = opts.now ?? new Date()
  const minutes = Math.min(960, Math.max(1, Math.round(opts.minutes)))
  const settings = await getCallSettings(db, session)
  const callAt = addMinutes(nowLocal(settings.timeZone, now), minutes)
  const id = `${callAt.slice(0, 10)}~${callAt.slice(11, 16).replace(":", "")}`
  // Queued to be prepared five minutes before, like the morning call (a short snooze starts now).
  // Unclaimed until then, so answering early can still claim it.
  const prepareAt = new Date(now.getTime() + Math.max(0, minutes - READY_BY_MIN - 2) * 60_000)
  await collections(db).callBriefings.updateOne(
    { _id: `${session._id}:${id}` },
    {
      $setOnInsert: {
        sessionId: session._id,
        date: callAt.slice(0, 10),
        callAt,
        timeZone: settings.timeZone,
        status: "preparing",
        leaseUntil: new Date(0),
        prepareAt,
        sections: [],
        attention: [],
        stats: { events: 0, unread: 0, urgent: 0, waiting: 0 },
        eventsSeen: [],
        by: "template",
        snoozeOf: opts.from.slice(0, 20),
        createdAt: now,
        expiresAt: new Date(now.getTime() + BRIEFING_TTL_MS),
      } satisfies Omit<CallBriefingDoc, "_id">,
    },
    { upsert: true },
  )
  return { id, callAt, at: spokenTime(callAt.slice(11, 16)) }
}

/** Ideally an hour between the call and the first meeting. */
const WAKE_GAP_MIN = 60
/** An earlier call must still leave this long before the meeting to be worth it. */
const WAKE_MIN_GAP_MIN = 15
/** Time to prepare the briefing: never suggest a call sooner than this from now. */
const WAKE_PREP_MIN = 20
/** Never suggest calling earlier than this. */
const EARLIEST = "04:30"

const floor5 = (local: string) => `${local.slice(0, 14)}${String(Number(local.slice(14, 16)) - (Number(local.slice(14, 16)) % 5)).padStart(2, "0")}`
const ceil5 = (local: string) => (Number(local.slice(14, 16)) % 5 === 0 ? local : floor5(addMinutes(local, 5)))

/**
 * Smart wake: the next call and, when the first meeting that hasn't started
 * yet begins less than an hour after it (or before it), an earlier time that
 * day to call instead. Meetings already under way or over never count, and
 * the suggestion is always far enough ahead to prepare the briefing.
 */
export async function nextCallPlan(db: Db, session: SessionDoc, now = new Date()) {
  const s = await getCallSettings(db, session)
  if (!s.enabled) return null
  const local = nowLocal(s.timeZone, now)
  const next = nextCall(s, local)
  if (!next) return null
  const date = next.slice(0, 10)
  if (minutesBetween(local, next) > 36 * 60) return { callAt: next, first: null, suggest: null }
  const events = await buildWorkspace(session, s.timeZone)
    .listEvents({ from: `${date}T00:00`, to: `${date}T23:59` })
    .catch(() => [])
  // The first timed meeting on the call's day that hasn't started yet.
  const first = events
    .filter((e) => !(e.start.endsWith("T00:00") && minutesBetween(e.start, e.end) >= 24 * 60))
    .filter((e) => e.start > local && e.start >= `${date}T${EARLIEST}`)
    .sort((a, b) => a.start.localeCompare(b.start))[0]
  if (!first) return { callAt: next, first: null, suggest: null }
  const plan = { callAt: next, first: { title: first.title, start: first.start, at: spokenTime(first.start.slice(11, 16)) }, suggest: null as string | null }

  // Plenty of time already, or a one-off time is set for that day: nothing to suggest.
  if (minutesBetween(next, first.start) >= WAKE_GAP_MIN || s.overrides[date]) return plan
  const ideal = floor5(addMinutes(first.start, -WAKE_GAP_MIN))
  const soonest = ceil5(addMinutes(local, WAKE_PREP_MIN))
  let candidate = ideal > soonest ? ideal : soonest
  if (candidate < `${date}T${EARLIEST}`) candidate = `${date}T${EARLIEST}`
  const worthIt = candidate.slice(0, 10) === date && candidate < next && minutesBetween(candidate, first.start) >= WAKE_MIN_GAP_MIN
  return { ...plan, suggest: worthIt ? candidate.slice(11, 16) : null }
}

export async function markAnswered(db: Db, session: SessionDoc, id: string, now = new Date()) {
  const r = await collections(db).callBriefings.updateOne({ _id: `${session._id}:${id}`, answeredAt: { $exists: false } }, { $set: { answeredAt: now } })
  return r.matchedCount === 1
}

/** Declined on purpose: no "missed call" nudge afterwards. */
export async function markDeclined(db: Db, session: SessionDoc, id: string, now = new Date()) {
  const r = await collections(db).callBriefings.updateOne({ _id: `${session._id}:${id}`, answeredAt: { $exists: false }, declinedAt: { $exists: false } }, { $set: { declinedAt: now } })
  return r.matchedCount === 1
}

// ---- Pairing a phone ----

/** A six-digit code shown on the web, valid for ten minutes, to pair the iPhone app. */
export async function createPairCode(db: Db, session: SessionDoc, now = new Date()) {
  const c = collections(db).pairCodes
  await c.deleteMany({ sessionId: session._id })
  const expiresAt = new Date(now.getTime() + 10 * 60_000)
  // Six digits can collide with another visitor's live code: draw again.
  for (let attempt = 0; ; attempt++) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0")
    try {
      await c.insertOne({ _id: hash(code), sessionId: session._id, createdAt: now, expiresAt })
      return { code, expiresAt }
    } catch (err) {
      if ((err as { code?: number }).code !== 11000 || attempt >= 4) throw err
    }
  }
}

/** Wrong codes from everyone together in a window; past this, pairing pauses for the rest of the window. */
export const PAIR_FAILURES_GLOBAL = 200
export const PAIR_WINDOW_MS = 15 * 60_000

/** True while pairing is paused because too many wrong codes were tried (a distributed guessing attempt). */
export async function pairingPaused(db: Db, now = new Date()): Promise<boolean> {
  return (await peekLimit(db, "pair-fail", "all", PAIR_WINDOW_MS, now.getTime())) >= PAIR_FAILURES_GLOBAL
}

/** Trades a pairing code for a long-lived device token (shown once; only its hash is stored). */
export async function redeemPairCode(db: Db, code: string, name: string, now = new Date()): Promise<{ token: string; session: SessionDoc } | null> {
  const failed = async () => {
    // Six digits are a million guesses: counted across all callers, so many addresses can't share the work.
    await hitLimit(db, "pair-fail", "all", PAIR_FAILURES_GLOBAL, PAIR_WINDOW_MS, now.getTime())
    return null
  }
  if (!/^\d{6}$/.test(code)) return failed()
  const pair = await collections(db).pairCodes.findOneAndDelete({ _id: hash(code), expiresAt: { $gt: now } })
  if (!pair) return failed()
  const session = await touchSession(db, pair.sessionId, undefined, now)
  if (!session) return null
  const token = `vdev_${randomBytes(32).toString("base64url")}`
  const doc: DeviceTokenDoc = { _id: hash(token), sessionId: session._id, name: name.slice(0, 40) || "iPhone", prefix: token.slice(0, 10), createdAt: now, lastUsedAt: now, expiresAt: new Date(now.getTime() + DEVICE_TTL_MS) }
  await collections(db).deviceTokens.insertOne(doc)
  return { token, session }
}

/** The session behind a device token, sliding both expiries; null if revoked or expired. */
export async function redeemDeviceToken(db: Db, token: string, now = new Date()): Promise<SessionDoc | null> {
  if (!/^vdev_[A-Za-z0-9_-]{43}$/.test(token)) return null
  const c = collections(db)
  const device = await c.deviceTokens.findOne({ _id: hash(token), expiresAt: { $gt: now } })
  if (!device) return null
  // Every request from the phone (each poll, each spoken sentence) comes through here: the expiries
  // slide at most once a minute, not on every one.
  if (!device.lastUsedAt || now.getTime() - device.lastUsedAt.getTime() >= DEVICE_TOUCH_EVERY_MS) {
    await Promise.all([
      c.deviceTokens.updateOne({ _id: device._id }, { $set: { lastUsedAt: now, expiresAt: new Date(now.getTime() + DEVICE_TTL_MS) } }),
      // A paired phone keeps its session from expiring.
      c.sessions.updateOne({ _id: device.sessionId, expiresAt: { $gt: now } }, { $max: { expiresAt: new Date(now.getTime() + SESSION_TTL_MS) } }),
    ])
  }
  return touchSession(db, device.sessionId, undefined, now)
}

const DEVICE_TOUCH_EVERY_MS = 60_000

export async function listDevices(db: Db, session: SessionDoc) {
  const devices = await collections(db).deviceTokens.find({ sessionId: session._id }).sort({ createdAt: 1 }).toArray()
  return devices.map((d) => ({ id: d._id, name: d.name, prefix: d.prefix, createdAt: d.createdAt, lastUsedAt: d.lastUsedAt ?? null }))
}

export async function revokeDevice(db: Db, session: SessionDoc, id: string) {
  return (await collections(db).deviceTokens.deleteOne({ _id: id, sessionId: session._id })).deletedCount === 1
}

// ---- Ringing the iPhone as a call ----

/** Saves the phone's PushKit token so the server can ring it as a real call. */
export async function saveVoipToken(db: Db, deviceId: string, token: string, env: "development" | "production") {
  await collections(db).deviceTokens.updateOne({ _id: deviceId }, { $set: { voipToken: token, voipEnv: env } })
}

/**
 * Sends the VoIP push that makes each paired phone show the call screen.
 * Dead tokens are dropped. Returns how many phones were rung.
 */
export async function ringPhones(db: Db, sessionId: string, call: { id: string }, voip: VoipSender, onlyDevice?: string) {
  const c = collections(db).deviceTokens
  let rung = 0
  for (const d of await c.find({ sessionId, voipToken: { $exists: true }, ...(onlyDevice && { _id: onlyDevice }) }).toArray()) {
    const result = await voip({ token: d.voipToken!, env: d.voipEnv ?? "development" }, { kind: "vaani-call", id: call.id, caller: "Vaani" })
    if (result === "gone") await c.updateOne({ _id: d._id }, { $unset: { voipToken: "", voipEnv: "" } })
    if (result === "ok") rung++
  }
  return rung
}
