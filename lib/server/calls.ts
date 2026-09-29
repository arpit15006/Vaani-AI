// The morning call, server side: settings, preparing the briefing before the
// call (triage done, facts gathered, script written and checked), ringing the
// browser, the missed-call nudge, and pairing the iPhone app. Every step is
// claimed atomically in MongoDB, so overlapping schedulers never duplicate work.

import { createHash, randomBytes, randomInt } from "node:crypto"
import type { LanguageModel } from "ai"
import type { Db } from "mongodb"
import { getModel } from "@/lib/agent/model"
import { buildCallFacts, type Category } from "@/lib/calls/facts"
import { callNear, MISSED_AFTER_MIN, nextCall, READY_BY_MIN, RING_WINDOW_MIN, spokenTime, timeOn } from "@/lib/calls/schedule"
import { addDepth, writeScript } from "@/lib/calls/script"
import { collections } from "@/lib/db/mongo"
import type { CallBriefingDoc, CallFollowUps, CallSettingsDoc, DeviceTokenDoc, SessionDoc } from "@/lib/db/schema"
import { SESSION_TTL_MS, touchSession } from "@/lib/db/sessions"
import { cached, cacheKey } from "@/lib/db/tool-cache"
import { addMinutes, minutesBetween, nowLocal } from "@/lib/time"
import { getWeather } from "@/lib/weather"
import type { VoipSender } from "./apns"
import { sendToSession, type Sender } from "./push"
import { triageSession } from "./triage"
import { buildWorkspace } from "./workspace"

const DEMO_CITY = "Bengaluru"
const BRIEFING_TTL_MS = 3 * 24 * 60 * 60_000
/** How long one worker owns a preparation before another may take over. */
const LEASE_MS = 2 * 60_000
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
    ? { enabled: s.enabled, time: s.time, days: s.days, timeZone: s.timeZone, city: s.city ?? null, webPush: s.webPush, ring: s.ring ?? "alarm", perDay: s.perDay ?? {}, overrides: upcoming(s.overrides, s.timeZone) }
    : { ...DEFAULT_SETTINGS, timeZone: session.timeZone, city: null }
}

export async function saveCallSettings(
  db: Db,
  session: SessionDoc,
  patch: { enabled: boolean; time: string; days: number[]; timeZone: string; city?: string | null; webPush?: boolean; ring?: "alarm" | "call"; perDay?: Record<string, string>; overrides?: Record<string, string> },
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
    updatedAt: now,
    expiresAt: new Date(now.getTime() + DEVICE_TTL_MS),
  }
  await collections(db).callSettings.replaceOne({ _id: session._id }, doc, { upsert: true })
  // A changed time invalidates a briefing prepared for the old one (not a test or a snooze).
  const timing = (d: Pick<CallSettingsDoc, "time" | "timeZone" | "perDay" | "overrides">) => JSON.stringify([d.time, d.timeZone, d.perDay ?? {}, d.overrides ?? {}])
  if (existing && timing(existing) !== timing(doc)) {
    await collections(db).callBriefings.deleteMany({ sessionId: session._id, rungAt: { $exists: false }, answeredAt: { $exists: false }, _id: { $not: /(:test|~\d{4})$/ } })
  }
  return getCallSettings(db, session)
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
  opts: { timeZone: string; callAt: string; city?: string | null; model?: LanguageModel | null; triage?: boolean; now?: Date },
) {
  const now = opts.now ?? new Date()
  const ws = buildWorkspace(session, opts.timeZone)
  const day = opts.callAt.slice(0, 10)
  // model === null means "ring now, no model": skip triage too, the template must be instant.
  if (opts.triage !== false && opts.model !== null) await triageSession(db, session, { now }).catch((err) => console.warn("[vaani] call triage skipped:", err instanceof Error ? err.message : err))

  const city = session.google ? opts.city : DEMO_CITY
  const [events, unread, weather, waiting] = await Promise.allSettled([
    ws.listEvents({ from: `${day}T00:00`, to: `${day}T23:59` }),
    ws.listEmails({ unreadOnly: true, limit: 10 }),
    city ? cached(db, cacheKey("weather", { city, days: 1 }), 30 * 60_000, () => getWeather(city, 1)) : Promise.reject(new Error("no city")),
    collections(db).proposals.countDocuments({ sessionId: session._id, status: "pending" }),
  ])
  const mail = unread.status === "fulfilled" ? unread.value : []
  const triaged = await collections(db)
    .triage.find({ sessionId: session._id, emailId: { $in: mail.map((m) => m.id) } })
    .toArray()
  const facts = buildCallFacts({
    ownerName: ws.owner().name,
    callAt: opts.callAt,
    events: events.status === "fulfilled" ? events.value : [],
    unread: mail,
    triage: new Map(triaged.map((t) => [t.emailId, { category: t.category as Category, summary: t.summary, hasDraft: Boolean(t.proposalId) }])),
    waiting: waiting.status === "fulfilled" ? waiting.value : 0,
    weather: weather.status === "fulfilled" ? weather.value : null,
  })
  // Real Gmail never goes to a provider that may train on it (see getModel).
  let model = opts.model
  if (model === undefined) {
    try {
      model = getModel({ privateData: Boolean(session.google) })
    } catch {
      model = null
    }
  }
  const script = await writeScript(model, facts)
  if (script.by === "template" && script.problems.length) console.warn("[vaani] call script fell back to the template:", script.problems.join(" | "))
  // What to do after the call: the emails worth acting on, and the next meetings.
  const followUps: CallFollowUps = {
    emails: facts.emails
      .filter((m) => m.category === "urgent" || m.category === "needs_reply" || m.relatedEvent)
      .slice(0, 4)
      .map((m) => ({ id: m.id, from: m.from, subject: m.subject, category: m.category, ...(session.google && { url: `https://mail.google.com/mail/u/0/#all/${m.id}` }) })),
    events: facts.events
      .filter((e) => e.end > opts.callAt)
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
  opts: { model?: LanguageModel | null; now?: Date; id?: string } = {},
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
    const b = await buildBriefing(db, session, { timeZone: settings.timeZone, callAt: call.callAt, city: settings.city, model: opts.model, now })
    const done = await c.findOneAndUpdate({ _id }, { $set: { ...b, status: "ready", preparedAt: new Date(), callAt: call.callAt }, $unset: { leaseUntil: "" } }, { returnDocument: "after" })
    return done
  } catch (err) {
    // Let the next minute's pass retry straight away.
    await c.updateOne({ _id, status: "preparing" }, { $set: { leaseUntil: new Date(0) } })
    throw err
  }
}

// ---- The scheduler pass (every minute) ----

export async function runCallPass(db: Db, opts: { send?: Sender; voip?: VoipSender; now?: Date; model?: LanguageModel | null; deadline?: number } = {}) {
  const now = opts.now ?? new Date()
  const stats = { checked: 0, prepared: 0, rung: 0, called: 0, missed: 0, errors: 0 }
  const c = collections(db)
  // Snoozed calls: prepared again, fresh, a few minutes before they ring back (the phone rings itself).
  for (const b of await c.callBriefings.find({ snoozeOf: { $exists: true }, status: "preparing", leaseUntil: { $lt: now } }).limit(20).toArray()) {
    if (opts.deadline && Date.now() > opts.deadline) break
    try {
      const [session, s] = await Promise.all([c.sessions.findOne({ _id: b.sessionId, expiresAt: { $gt: now } }), c.callSettings.findOne({ _id: b.sessionId })])
      if (session && (await prepareCall(db, session, { timeZone: b.timeZone, city: s?.city }, { date: b.date, callAt: b.callAt }, { now, model: opts.model, id: b._id }))) stats.prepared++
    } catch (err) {
      stats.errors++
      console.error("[vaani] snoozed call failed to prepare:", err instanceof Error ? err.message : err)
    }
  }
  for (const s of await c.callSettings.find({ enabled: true, expiresAt: { $gt: now } }).limit(1000).toArray()) {
    if (opts.deadline && Date.now() > opts.deadline) break
    const call = callNear(s, nowLocal(s.timeZone, now))
    if (!call) continue
    stats.checked++
    try {
      const session = await c.sessions.findOne({ _id: s._id, expiresAt: { $gt: now } })
      if (!session) continue
      // A call someone relies on keeps its session alive.
      await touchSession(db, session._id, undefined, now)
      const _id = `${session._id}:${call.date}`
      let briefing = await c.callBriefings.findOne({ _id })
      if (briefing?.status !== "ready") {
        // Ringing time and still not ready (every model down?): the template is instant.
        const late = call.minutesToCall <= 0
        const ready = await prepareCall(db, session, s, call, { now, model: late ? null : opts.model })
        if (ready) {
          briefing = ready
          stats.prepared++
        }
      }
      if (!briefing || briefing.status !== "ready") continue
      const ringing = call.minutesToCall <= 0 && call.minutesToCall > -RING_WINDOW_MIN

      // The iPhone, as a real call (VoIP push), once. Its own backup alarm covers a missed one.
      if (ringing && s.ring === "call" && opts.voip) {
        const claim = await c.callBriefings.updateOne({ _id, callRungAt: { $exists: false }, answeredAt: { $exists: false } }, { $set: { callRungAt: now } })
        if (claim.modifiedCount === 1 && (await ringPhones(db, session._id, { id: call.date }, opts.voip)) > 0) stats.called++
      }
      if (!s.webPush || !opts.send) continue

      // Ring the browser once, inside the ring window.
      if (ringing) {
        const claim = await c.callBriefings.updateOne({ _id, rungAt: { $exists: false }, answeredAt: { $exists: false } }, { $set: { rungAt: now } })
        if (claim.modifiedCount === 1) {
          await sendToSession(db, session._id, { title: "Vaani is calling", body: "Your morning briefing", url: `/call?id=${encodeURIComponent(call.date)}`, tag: "vaani-call", kind: "call" }, opts.send)
          stats.rung++
        }
      }
      // One missed-call nudge if nobody answered.
      if (briefing.rungAt && !briefing.answeredAt && now.getTime() - briefing.rungAt.getTime() >= MISSED_AFTER_MIN * 60_000) {
        const claim = await c.callBriefings.updateOne({ _id, missedAt: { $exists: false }, answeredAt: { $exists: false } }, { $set: { missedAt: now } })
        if (claim.modifiedCount === 1) {
          await sendToSession(db, session._id, { title: "Missed call from Vaani", body: "Tap to hear your morning briefing", url: `/call?id=${encodeURIComponent(call.date)}`, tag: "vaani-call" }, opts.send)
          stats.missed++
        }
      }
    } catch (err) {
      stats.errors++
      console.error("[vaani] call pass failed for a session:", err instanceof Error ? err.message : err)
    }
  }
  return stats
}

// ---- Serving a briefing ----

/** What changed on today's calendar since the briefing was prepared, in one sentence (or null). */
export function changesSince(seen: CallBriefingDoc["eventsSeen"], now: { id: string; title: string; start: string }[]): string | null {
  const before = new Map(seen.map((e) => [e.id, e]))
  const after = new Map(now.map((e) => [e.id, e]))
  const at = (start: string) => {
    const [h, m] = start.slice(11, 16).split(":").map(Number)
    const h12 = h % 12 === 0 ? 12 : h % 12
    return `${m ? `${h12}:${String(m).padStart(2, "0")}` : h12} ${h < 12 ? "AM" : "PM"}`
  }
  const parts: string[] = []
  for (const e of now) if (!before.has(e.id)) parts.push(`${e.title} was added at ${at(e.start)}`)
  for (const e of seen) if (!after.has(e.id)) parts.push(`${e.title} was cancelled`)
  for (const e of now) {
    const old = before.get(e.id)
    if (old && old.start !== e.start) parts.push(`${e.title} moved to ${at(e.start)}`)
  }
  return parts.length ? `One update since I prepared this: ${parts.slice(0, 3).join(", ")}.` : null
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
  }
}

/**
 * Today's briefing for a client that's about to play it: the prepared one if
 * it exists (plus anything that changed since), otherwise one made now.
 * `test` makes a fresh one regardless ("Test call").
 */
export async function briefingForCaller(db: Db, session: SessionDoc, opts: { timeZone: string; test?: boolean; date?: string; now?: Date }) {
  const now = opts.now ?? new Date()
  const settings = await getCallSettings(db, session)
  const timeZone = settings.enabled ? settings.timeZone : opts.timeZone
  const local = nowLocal(timeZone, now)
  // "test" plays the test briefing already prepared (the web's test call); test: true makes a fresh one.
  const replayTest = opts.date === "test"
  // "2026-09-29~0610": a snoozed call ringing back.
  const snooze = opts.date && /^\d{4}-\d{2}-\d{2}~\d{4}$/.test(opts.date) ? opts.date : null
  const date = snooze ? snooze.slice(0, 10) : opts.date && /^\d{4}-\d{2}-\d{2}$/.test(opts.date) ? opts.date : local.slice(0, 10)
  const c = collections(db).callBriefings
  const id = opts.test || replayTest ? `${session._id}:test` : snooze ? `${session._id}:${snooze}` : `${session._id}:${date}`
  if (opts.test) await c.deleteOne({ _id: id })

  let b = await c.findOne({ _id: id })
  if (b?.status !== "ready") {
    const callAt = opts.test || replayTest || snooze ? local : `${date}T${timeOn(settings, date) ?? settings.time}`
    // Someone else is preparing it right now: wait for them rather than duplicating the work.
    b = await prepareCall(db, session, { timeZone, city: settings.city }, { date, callAt }, { now, id })
    for (let i = 0; !b && i < 20; i++) {
      await new Promise((r) => setTimeout(r, 1000))
      const again = await c.findOne({ _id: id })
      if (again?.status === "ready") b = again
    }
    if (!b) throw new Error("The briefing is still being prepared. Try again in a moment.")
  }
  const ws = buildWorkspace(session, timeZone)
  const today = await ws.listEvents({ from: `${date}T00:00`, to: `${date}T23:59` }).catch(() => null)
  const timed = today?.filter((e) => !(e.start.endsWith("T00:00") && e.end.endsWith("T00:00")))
  const update = timed && !opts.test && !replayTest && !snooze ? changesSince(b.eventsSeen, timed.map((e) => ({ id: e.id, title: e.title, start: e.start }))) : null
  return publicBriefing(b, { ownerName: ws.owner().name, update })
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
  // Ready five minutes before, like the morning call; a short snooze starts now.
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
        leaseUntil: prepareAt,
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

/** An hour between the call and the first meeting; never earlier than this. */
const WAKE_GAP_MIN = 60
const EARLIEST = "04:30"

/**
 * Smart wake: the next call, the first meeting that day, and an earlier time
 * to suggest when the meeting leaves under an hour after the call.
 */
export async function nextCallPlan(db: Db, session: SessionDoc, now = new Date()) {
  const s = await getCallSettings(db, session)
  if (!s.enabled) return null
  const local = nowLocal(s.timeZone, now)
  const next = nextCall(s, local)
  if (!next || minutesBetween(local, next) > 36 * 60) return next ? { callAt: next, first: null, suggest: null } : null
  const date = next.slice(0, 10)
  const events = await buildWorkspace(session, s.timeZone)
    .listEvents({ from: `${date}T00:00`, to: `${date}T23:59` })
    .catch(() => [])
  const first = events
    .filter((e) => !(e.start.endsWith("T00:00") && minutesBetween(e.start, e.end) >= 24 * 60) && e.start > `${date}T${EARLIEST}`)
    .sort((a, b) => a.start.localeCompare(b.start))[0]
  if (!first) return { callAt: next, first: null, suggest: null }
  let suggest: string | null = null
  if (minutesBetween(next, first.start) < WAKE_GAP_MIN && !s.overrides[date]) {
    const at = addMinutes(first.start, -WAKE_GAP_MIN).slice(11, 16)
    const [h, m] = at.split(":").map(Number)
    const rounded = `${String(h).padStart(2, "0")}:${String(m - (m % 5)).padStart(2, "0")}`
    const candidate = rounded < EARLIEST ? EARLIEST : rounded
    if (candidate < next.slice(11, 16)) suggest = candidate
  }
  return { callAt: next, first: { title: first.title, start: first.start, at: spokenTime(first.start.slice(11, 16)) }, suggest }
}

export async function markAnswered(db: Db, session: SessionDoc, id: string, now = new Date()) {
  const r = await collections(db).callBriefings.updateOne({ _id: `${session._id}:${id}`, answeredAt: { $exists: false } }, { $set: { answeredAt: now } })
  return r.matchedCount === 1
}

// ---- Pairing a phone ----

/** A six-digit code shown on the web, valid for ten minutes, to pair the iPhone app. */
export async function createPairCode(db: Db, session: SessionDoc, now = new Date()) {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0")
  const c = collections(db).pairCodes
  await c.deleteMany({ sessionId: session._id })
  const expiresAt = new Date(now.getTime() + 10 * 60_000)
  await c.insertOne({ _id: hash(code), sessionId: session._id, createdAt: now, expiresAt })
  return { code, expiresAt }
}

/** Trades a pairing code for a long-lived device token (shown once; only its hash is stored). */
export async function redeemPairCode(db: Db, code: string, name: string, now = new Date()): Promise<{ token: string; session: SessionDoc } | null> {
  if (!/^\d{6}$/.test(code)) return null
  const pair = await collections(db).pairCodes.findOneAndDelete({ _id: hash(code), expiresAt: { $gt: now } })
  if (!pair) return null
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
  const device = await collections(db).deviceTokens.findOneAndUpdate(
    { _id: hash(token), expiresAt: { $gt: now } },
    { $set: { lastUsedAt: now, expiresAt: new Date(now.getTime() + DEVICE_TTL_MS) } },
    { returnDocument: "after" },
  )
  if (!device) return null
  // A paired phone keeps its session from expiring.
  await collections(db).sessions.updateOne({ _id: device.sessionId, expiresAt: { $gt: now } }, { $max: { expiresAt: new Date(now.getTime() + SESSION_TTL_MS) } })
  return touchSession(db, device.sessionId, undefined, now)
}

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
