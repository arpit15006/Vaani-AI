import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { MockLanguageModelV4 } from "ai/test"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession, saveWorkspace } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { briefingForCaller, CallError, changesSince, createPairCode, getCallSettings, markAnswered, markDeclined, nextCallPlan, prepareCall, redeemDeviceToken, redeemPairCode, runCallPass, saveCallSettings, snoozeCall } from "./calls"
import type { PushPayload, Sender } from "./push"
import { triageSession } from "./triage"

// Offline: no weather, and triage (a model call per email) is tested elsewhere.
vi.mock("@/lib/weather", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/weather")>()),
  getWeather: vi.fn(async () => {
    throw new Error("offline")
  }),
}))
vi.mock("./triage", () => ({ triageSession: vi.fn(async () => ({ triaged: 0 })) }))

let server: MongoMemoryServer
let client: MongoClient
let db: Db
beforeAll(async () => {
  server = await MongoMemoryServer.create()
  client = await new MongoClient(server.getUri(), CLIENT_OPTIONS).connect()
}, 120_000)
afterAll(async () => {
  await client?.close()
  await server?.stop()
})
beforeEach(async () => {
  db = client.db(`t_${crypto.randomUUID().slice(0, 8)}`)
  await ensureIndexes(db)
})

const TZ = "Asia/Kolkata"
/** A UTC instant for an Indian wall-clock time on 25 September 2026 (a Friday). */
const ist = (hhmm: string, date = "2026-09-25") => new Date(new Date(`${date}T${hhmm}:00+05:30`).getTime())
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6]

async function setup(time = "06:00") {
  const session = await createSession(db, TZ, ist("05:00"))
  await saveCallSettings(db, session, { enabled: true, time, days: EVERY_DAY, timeZone: TZ, webPush: true }, ist("05:00"))
  await collections(db).pushSubs.insertOne({ _id: "sub1", sessionId: session._id, subscription: { endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "k", auth: "a" } }, timeZone: TZ, lang: "en", createdAt: ist("05:00"), expiresAt: ist("05:00", "2026-10-30") })
  const pushes: { at: Date; payload: PushPayload }[] = []
  let clock = ist("05:00")
  const send: Sender = async (_s, payload) => {
    pushes.push({ at: clock, payload })
    return "ok"
  }
  return { session, pushes, send, setClock: (d: Date) => (clock = d) }
}

/** Runs the scheduler once a minute between two wall-clock times. */
async function simulate(s: Awaited<ReturnType<typeof setup>>, from: string, to: string, onMinute?: (hhmm: string) => Promise<void>) {
  for (let t = ist(from).getTime(); t <= ist(to).getTime(); t += 60_000) {
    const now = new Date(t)
    s.setClock(now)
    await runCallPass(db, { send: s.send, now, model: null })
    await onMinute?.(now.toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }))
  }
}

describe("the morning call timeline", () => {
  it("prepares by 05:55, rings once at 06:00 and nudges once at 06:03", async () => {
    const s = await setup()
    let readyAt: string | null = null
    await simulate(s, "05:40", "06:30", async (hhmm) => {
      const b = await collections(db).callBriefings.findOne({ _id: `${s.session._id}:2026-09-25` })
      if (!readyAt && b?.status === "ready") readyAt = hhmm
    })
    expect(readyAt).toBe("05:45")
    const times = s.pushes.map((p) => `${p.at.toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" })} ${p.payload.title}`)
    expect(times).toEqual(["06:00 Vaani is calling", "06:03 Missed call from Vaani"])
    expect(s.pushes[0].payload).toMatchObject({ kind: "call", url: "/call?id=2026-09-25" })
  })

  it("doesn't nudge after the call was answered", async () => {
    const s = await setup()
    await simulate(s, "05:50", "06:20", async (hhmm) => {
      if (hhmm === "06:01") await markAnswered(db, s.session, "2026-09-25")
    })
    expect(s.pushes.map((p) => p.payload.title)).toEqual(["Vaani is calling"])
  })

  it("still rings when the scheduler first wakes up late", async () => {
    const s = await setup()
    await simulate(s, "06:04", "06:06")
    expect(s.pushes.map((p) => p.payload.title)).toEqual(["Vaani is calling"])
  })

  it("prepares a 00:05 call the evening before", async () => {
    const s = await setup("00:05")
    await simulate(s, "23:50", "23:51")
    expect(await collections(db).callBriefings.findOne({ _id: `${s.session._id}:2026-09-26` })).toMatchObject({ status: "ready", callAt: "2026-09-26T00:05" })
  })

  it("prepares once even when two schedulers overlap", async () => {
    const s = await setup()
    let calls = 0
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        calls++
        await new Promise((r) => setTimeout(r, 50))
        throw new Error("503")
      },
    })
    await Promise.all([runCallPass(db, { now: ist("05:46"), model }), runCallPass(db, { now: ist("05:46"), model })])
    expect(calls).toBe(2) // one worker: first attempt plus its retry
    expect(await collections(db).callBriefings.countDocuments({ sessionId: s.session._id })).toBe(1)
  })

  it("takes over a preparation whose worker died", async () => {
    const s = await setup()
    await collections(db).callBriefings.insertOne({
      _id: `${s.session._id}:2026-09-25`,
      sessionId: s.session._id,
      date: "2026-09-25",
      callAt: "2026-09-25T06:00",
      timeZone: TZ,
      status: "preparing",
      leaseUntil: ist("05:47"),
      sections: [],
      attention: [],
      stats: { events: 0, unread: 0, urgent: 0, waiting: 0 },
      eventsSeen: [],
      by: "template",
      createdAt: ist("05:45"),
      expiresAt: ist("05:45", "2026-09-28"),
    })
    expect(await prepareCall(db, s.session, { timeZone: TZ }, { date: "2026-09-25", callAt: "2026-09-25T06:00" }, { now: ist("05:46"), model: null })).toBeNull()
    expect(await prepareCall(db, s.session, { timeZone: TZ }, { date: "2026-09-25", callAt: "2026-09-25T06:00" }, { now: ist("05:48"), model: null })).toMatchObject({ status: "ready" })
  })
})

describe("serving the briefing", () => {
  it("returns the prepared briefing plus anything that changed since", async () => {
    const s = await setup()
    await simulate(s, "05:45", "05:45")
    const session = (await collections(db).sessions.findOne({ _id: s.session._id })) as SessionDoc
    const ws = { ...session.workspace, events: [...session.workspace.events, { id: "evt_new", title: "Coffee with Kabir", start: "2026-09-25T15:00", end: "2026-09-25T15:30" }] }
    await saveWorkspace(db, session._id, ws, ist("05:58"))
    // Each request loads the session fresh, as the API does.
    const fresh = (await collections(db).sessions.findOne({ _id: s.session._id })) as SessionDoc
    const b = await briefingForCaller(db, fresh, { timeZone: TZ, now: ist("06:00") })
    expect(b.sections[0].text).toMatch(/^Good morning, Aarav/)
    expect(b.update).toBe("One update since I prepared this: Coffee with Kabir was added at 3 PM.")
  })

  it("describes moves and cancellations", () => {
    const seen = [
      { id: "a", title: "Standup", start: "2026-09-25T10:00" },
      { id: "b", title: "Design review", start: "2026-09-25T16:00" },
    ]
    expect(changesSince(seen, [{ id: "a", title: "Standup", start: "2026-09-25T10:30" }])).toBe("A few updates since I prepared this: Design review is no longer on today's calendar and Standup moved to 10:30 AM.")
    expect(changesSince(seen, seen)).toBeNull()
  })
})

describe("pairing the iPhone app", () => {
  it("trades a one-time code for a device token that reaches the same session", async () => {
    const session = await createSession(db, TZ)
    const { code } = await createPairCode(db, session)
    expect(await redeemPairCode(db, "000000" === code ? "111111" : "000000", "iPhone")).toBeNull()
    const paired = await redeemPairCode(db, code, "Arpit's iPhone")
    expect(paired?.token).toMatch(/^vdev_[A-Za-z0-9_-]{43}$/)
    expect(await redeemPairCode(db, code, "again")).toBeNull() // single use
    expect((await redeemDeviceToken(db, paired!.token))?._id).toBe(session._id)
    expect(await redeemDeviceToken(db, "vdev_" + "x".repeat(43))).toBeNull()
  })
})

describe("ringing the iPhone as a real call", () => {
  it("sends one VoIP push at call time and drops dead tokens", async () => {
    const { redeemPairCode: redeem, createPairCode: code, saveCallSettings: save, saveVoipToken } = await import("./calls")
    const s = await setup()
    await save(db, s.session, { enabled: true, time: "06:00", days: EVERY_DAY, timeZone: TZ, webPush: false, ring: "call" }, ist("05:00"))
    const pair = async (name: string) => {
      const { code: c } = await code(db, s.session, ist("05:00"))
      const paired = await redeem(db, c, name, ist("05:00"))
      const id = (await import("node:crypto")).createHash("sha256").update(paired!.token).digest("base64url")
      return id
    }
    const live = await pair("iPhone")
    const dead = await pair("Old iPhone")
    await saveVoipToken(db, live, "a".repeat(64), "development")
    await saveVoipToken(db, dead, "b".repeat(64), "development")
    const pushes: { token: string; payload: Record<string, unknown>; at: Date }[] = []
    let clock = ist("05:00")
    const voip = async (d: { token: string }, payload: Record<string, unknown>) => {
      pushes.push({ token: d.token, payload, at: clock })
      return d.token.startsWith("b") ? ("gone" as const) : ("ok" as const)
    }
    for (let t = ist("05:50").getTime(); t <= ist("06:12").getTime(); t += 60_000) {
      clock = new Date(t)
      await runCallPass(db, { voip, send: s.send, now: clock, model: null })
    }
    expect(pushes.filter((p) => p.token.startsWith("a")).map((p) => p.at.toISOString())).toEqual([ist("06:00").toISOString()])
    expect(pushes[0].payload).toEqual({ kind: "vaani-call", id: "2026-09-25", caller: "Vaani" })
    expect((await collections(db).deviceTokens.findOne({ _id: dead }))?.voipToken).toBeUndefined()
    expect(s.pushes).toEqual([]) // the browser wasn't chosen
  })

  it("signs the APNs provider token with ES256", async () => {
    const { generateKeyPairSync, verify } = await import("node:crypto")
    const { providerToken } = await import("./apns")
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" })
    const token = providerToken({ keyId: "KEY123", teamId: "TEAM456", privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(), bundleId: "x" }, 1_790_000_000_000)
    const [h, c, sig] = token.split(".")
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "ES256", kid: "KEY123" })
    expect(JSON.parse(Buffer.from(c, "base64url").toString())).toEqual({ iss: "TEAM456", iat: 1_790_000_000 })
    expect(verify("sha256", Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url"))).toBe(true)
  })
})

describe("snooze", () => {
  it("prepares a fresh briefing a few minutes before it rings back", async () => {
    const s = await setup()
    const snoozed = await snoozeCall(db, s.session, { from: "2026-09-25", minutes: 10, now: ist("06:01") })
    expect(snoozed).toEqual({ id: "2026-09-25~0611", callAt: "2026-09-25T06:11", at: "6:11 AM" })
    const _id = `${s.session._id}:2026-09-25~0611`
    await runCallPass(db, { now: ist("06:02"), model: null })
    expect(await collections(db).callBriefings.findOne({ _id })).toMatchObject({ status: "preparing", snoozeOf: "2026-09-25" })
    await runCallPass(db, { now: ist("06:05"), model: null })
    expect(await collections(db).callBriefings.findOne({ _id })).toMatchObject({ status: "ready", callAt: "2026-09-25T06:11" })
    const b = await briefingForCaller(db, s.session, { timeZone: TZ, date: "2026-09-25~0611", now: ist("06:11") })
    expect(b.id).toBe("2026-09-25~0611")
    expect(b.sections[0].id).toBe("hello")
    expect(b.followUps.emails.length).toBeGreaterThan(0)
  })

  it("makes it on the spot if the scheduler never got to it", async () => {
    const s = await setup()
    await snoozeCall(db, s.session, { from: "2026-09-25", minutes: 5, now: ist("06:01") })
    const b = await briefingForCaller(db, s.session, { timeZone: TZ, date: "2026-09-25~0606", now: ist("06:06") })
    expect(b.sections.length).toBeGreaterThan(2)
  })
})

describe("per-day times and smart wake", () => {
  it("keeps per-day times and drops one-off dates once they pass", async () => {
    const s = await setup()
    await saveCallSettings(db, s.session, { enabled: true, time: "06:00", days: EVERY_DAY, timeZone: TZ, perDay: { "6": "08:30" }, overrides: { "2026-09-20": "05:00", "2099-01-01": "05:30" } })
    const got = await getCallSettings(db, s.session)
    expect(got.perDay).toEqual({ "6": "08:30" })
    expect(got.overrides).toEqual({ "2099-01-01": "05:30" })
  })

  it("ignores meetings that have already started or ended", async () => {
    // It's 19:45, the call is at 19:49, and the day's 10 AM standup is long over.
    const s = await setup("19:49")
    const plan = await nextCallPlan(db, s.session, ist("19:45"))
    expect(plan?.callAt).toBe("2026-09-25T19:49")
    expect(plan?.suggest).toBeNull()
  })

  it("never suggests a time that has passed or leaves no time to prepare", async () => {
    // At 09:45 the 10:00 standup is 15 minutes away: calling earlier can't help.
    const s = await setup("09:55")
    expect((await nextCallPlan(db, s.session, ist("09:45")))?.suggest).toBeNull()
    // At 08:50 an hour before (09:00) has passed, but 09:10 still leaves 50 minutes.
    expect((await nextCallPlan(db, s.session, ist("08:50")))?.suggest).toBe("09:10")
  })

  it("suggests an earlier call when the first meeting is too close", async () => {
    const s = await setup("09:30") // the demo's standup is at 10:00
    const plan = await nextCallPlan(db, s.session, ist("05:00"))
    expect(plan).toMatchObject({ callAt: "2026-09-25T09:30", first: { title: "Daily standup", at: "10 AM" }, suggest: "09:00" })
    await saveCallSettings(db, s.session, { enabled: true, time: "06:00", days: EVERY_DAY, timeZone: TZ })
    expect((await nextCallPlan(db, s.session, ist("05:00")))?.suggest).toBeNull()
  })
})

describe("edge cases", () => {
  it("answered hours late, it's a briefing as of now, not the stale morning one", async () => {
    const s = await setup()
    await simulate(s, "05:45", "05:46")
    const b = await briefingForCaller(db, s.session, { timeZone: TZ, now: ist("11:30") })
    expect(b.id).toBe("2026-09-25~1130")
    const today = b.sections.find((x) => x.id === "today")!.text
    // The 10 AM standup is over: it isn't read out, and nothing is "first" any more.
    expect(today).not.toMatch(/10 AM/)
    expect(b.sections[0].text).toMatch(/^Good morning/)
  })

  it("an evening briefing says good evening and only what's left of the day", async () => {
    const s = await setup()
    const b = await briefingForCaller(db, s.session, { timeZone: TZ, now: ist("19:45") })
    expect(b.sections[0].text).toMatch(/^Good evening/)
    expect(b.sections[0].title).toBe("Good evening")
    expect(b.sections.find((x) => x.id === "today")!.text).toMatch(/That's all your meetings for today/)
    expect(b.sections.at(-1)!.text).toMatch(/Have a good evening/)
  })

  it("refuses days far away and impossible dates", async () => {
    const s = await setup()
    await expect(briefingForCaller(db, s.session, { timeZone: TZ, date: "2020-01-01", now: ist("06:00") })).rejects.toBeInstanceOf(CallError)
    await expect(briefingForCaller(db, s.session, { timeZone: TZ, date: "2026-02-30", now: ist("06:00") })).rejects.toBeInstanceOf(CallError)
  })

  it("keeps the settings alive while calls are in use", async () => {
    const s = await setup()
    await collections(db).callSettings.updateOne({ _id: s.session._id }, { $set: { expiresAt: ist("06:30") } })
    await runCallPass(db, { now: ist("05:50"), model: null })
    const after = await collections(db).callSettings.findOne({ _id: s.session._id })
    expect(after!.expiresAt.getTime()).toBeGreaterThan(ist("06:30", "2026-10-30").getTime())
  })

  it("a declined call gets no missed-call nudge", async () => {
    const s = await setup()
    await simulate(s, "05:50", "06:20", async (hhmm) => {
      if (hhmm === "06:01") await markDeclined(db, s.session, "2026-09-25")
    })
    expect(s.pushes.map((p) => p.payload.title)).toEqual(["Vaani is calling"])
  })

  it("the missed-call nudge opens the briefing, not another ring", async () => {
    const s = await setup()
    await simulate(s, "05:50", "06:05")
    expect(s.pushes[1].payload.url).toBe("/call?id=2026-09-25&missed=1")
  })

  it("a call-back answered early is made at once", async () => {
    const s = await setup()
    await snoozeCall(db, s.session, { from: "2026-09-25", minutes: 30, now: ist("06:01") })
    const b = await briefingForCaller(db, s.session, { timeZone: TZ, date: "2026-09-25~0631", now: ist("06:10") })
    expect(b.sections.length).toBeGreaterThan(2)
  })

  it("changing the time after the phone rang as a call doesn't ring it again", async () => {
    const s = await setup()
    await simulate(s, "05:45", "05:46")
    const _id = `${s.session._id}:2026-09-25`
    await collections(db).callBriefings.updateOne({ _id }, { $set: { callRungAt: ist("06:00") } })
    await saveCallSettings(db, s.session, { enabled: true, time: "07:00", days: EVERY_DAY, timeZone: TZ }, ist("06:04"))
    expect(await collections(db).callBriefings.findOne({ _id })).not.toBeNull()
  })

  it("a changed time drops the briefing prepared for the old one", async () => {
    const s = await setup()
    await simulate(s, "05:45", "05:46")
    await saveCallSettings(db, s.session, { enabled: true, time: "07:00", days: EVERY_DAY, timeZone: TZ }, ist("05:50"))
    expect(await collections(db).callBriefings.findOne({ _id: `${s.session._id}:2026-09-25` })).toBeNull()
  })

  it("rings the next day's 00:05 call even right after a 23:50 one", async () => {
    const s = await setup("23:50")
    await saveCallSettings(db, s.session, { enabled: true, time: "23:50", days: EVERY_DAY, timeZone: TZ, webPush: true, perDay: { "6": "00:05" } }, ist("23:00"))
    await simulate(s, "23:35", "23:59")
    for (let t = new Date("2026-09-26T00:00:00+05:30").getTime(); t <= new Date("2026-09-26T00:07:00+05:30").getTime(); t += 60_000) {
      s.setClock(new Date(t))
      await runCallPass(db, { send: s.send, now: new Date(t), model: null })
    }
    expect(s.pushes.filter((p) => p.payload.title === "Vaani is calling").map((p) => p.payload.url)).toEqual(["/call?id=2026-09-25", "/call?id=2026-09-26"])
  })
})

describe("when the ring can't be delivered", () => {
  it("a push service error doesn't lose the ring: it's tried again next minute, and no 'missed call' for a call that never rang", async () => {
    await setup()
    let failUntil = ist("06:01")
    const pushes: { at: Date; title: string }[] = []
    let clock = ist("05:50")
    const send: Sender = async (_sub, payload) => {
      if (clock < failUntil) throw Object.assign(new Error("push service unavailable"), { statusCode: 503 })
      pushes.push({ at: clock, title: payload.title })
      return "ok"
    }
    for (let t = ist("05:50").getTime(); t <= ist("06:08").getTime(); t += 60_000) {
      clock = new Date(t)
      await runCallPass(db, { send, now: clock, model: null })
    }
    const at = (p: { at: Date; title: string }) => `${p.at.toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" })} ${p.title}`
    expect(pushes.map(at)).toEqual(["06:01 Vaani is calling", "06:04 Missed call from Vaani"])
    failUntil = new Date(0)
  })

  it("one browser failing doesn't stop the others ringing", async () => {
    const s = await setup()
    // The first browser (fcm.googleapis.com/x) is broken; this second one works.
    await collections(db).pushSubs.insertOne({ _id: "sub2", sessionId: s.session._id, subscription: { endpoint: "https://fcm.googleapis.com/works", keys: { p256dh: "k", auth: "a" } }, timeZone: TZ, lang: "en", createdAt: ist("04:00"), expiresAt: ist("05:00", "2026-10-30") })
    const delivered: string[] = []
    const send: Sender = async (sub, payload) => {
      if (sub.endpoint.endsWith("/x")) throw new Error("socket hang up")
      delivered.push(payload.title)
      return "ok"
    }
    await runCallPass(db, { send, now: ist("05:50"), model: null })
    await runCallPass(db, { send, now: ist("06:00"), model: null })
    expect(delivered).toEqual(["Vaani is calling"])
  })

  it("an APNs failure (a bad key) never blocks the ring for good, nor the browser's", async () => {
    const s = await setup()
    await saveCallSettings(db, s.session, { enabled: true, time: "06:00", days: EVERY_DAY, timeZone: TZ, webPush: true, ring: "call" }, ist("05:00"))
    const { code } = await createPairCode(db, s.session, ist("05:00"))
    const paired = await redeemPairCode(db, code, "iPhone", ist("05:00"))
    const { saveVoipToken } = await import("./calls")
    const id = (await import("node:crypto")).createHash("sha256").update(paired!.token).digest("base64url")
    await saveVoipToken(db, id, "a".repeat(64), "production")
    let broken = true
    const voipCalls: Date[] = []
    let clock = ist("05:50")
    const voip = async () => {
      if (broken) throw new Error("error:1E08010C:DECODER routines::unsupported")
      voipCalls.push(clock)
      return "ok" as const
    }
    await runCallPass(db, { voip, send: s.send, now: clock, model: null })
    clock = ist("06:00")
    s.setClock(clock)
    const stats = await runCallPass(db, { voip, send: s.send, now: clock, model: null })
    expect(stats.rung).toBe(1) // the browser still rang
    broken = false
    clock = ist("06:01")
    await runCallPass(db, { voip, send: s.send, now: clock, model: null })
    expect(voipCalls).toEqual([ist("06:01")])
  })
})

describe("pairing can't be brute-forced from many addresses", () => {
  it("pauses all pairing for the window once too many wrong codes were tried, then recovers", async () => {
    const { pairingPaused, PAIR_FAILURES_GLOBAL, PAIR_WINDOW_MS } = await import("./calls")
    const session = await createSession(db, TZ, ist("05:00"))
    const now = ist("05:00")
    for (let i = 0; i < PAIR_FAILURES_GLOBAL; i++) expect(await redeemPairCode(db, String(i).padStart(6, "9"), "x", now)).toBeNull()
    expect(await pairingPaused(db, now)).toBe(true)
    // A malformed code counts too.
    expect(await pairingPaused(db, new Date(now.getTime() + PAIR_WINDOW_MS))).toBe(false)
    const { code } = await createPairCode(db, session, new Date(now.getTime() + PAIR_WINDOW_MS))
    expect(await redeemPairCode(db, code, "iPhone", new Date(now.getTime() + PAIR_WINDOW_MS))).not.toBeNull()
  })
})

describe("demo calls share the background budget", () => {
  it("once today's background budget is spent, a demo call is prepared from the template, without a model", async () => {
    const s = await setup()
    const { BACKGROUND_DAILY_LIMIT } = await import("./routines")
    const now = ist("05:50")
    await collections(db).rateLimits.insertOne({ _id: `bg-global:all:${Math.floor(now.getTime() / 86_400_000)}`, count: BACKGROUND_DAILY_LIMIT, expiresAt: ist("05:00", "2026-09-27") })
    let calls = 0
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        calls++
        throw new Error("should not be asked")
      },
    })
    await runCallPass(db, { send: s.send, now, model })
    const b = await collections(db).callBriefings.findOne({ _id: `${s.session._id}:2026-09-25` })
    expect(b?.status).toBe("ready")
    expect(b?.by).toBe("template")
    expect(calls).toBe(0)
  })
})

describe("daylight saving", () => {
  it("a call at a time the clocks skip still rings, once, just after the jump; a repeated hour rings once", async () => {
    const NY = "America/New_York"
    const session = await createSession(db, NY, new Date("2026-03-07T12:00:00Z"))
    await saveCallSettings(db, session, { enabled: true, time: "02:30", days: EVERY_DAY, timeZone: NY, webPush: true }, new Date("2026-03-07T12:00:00Z"))
    await collections(db).pushSubs.insertOne({ _id: "subny", sessionId: session._id, subscription: { endpoint: "https://fcm.googleapis.com/ny", keys: { p256dh: "k", auth: "a" } }, timeZone: NY, lang: "en", createdAt: new Date("2026-03-07T12:00:00Z"), expiresAt: new Date("2026-04-30T00:00:00Z") })
    const rings: string[] = []
    let clock = new Date(0)
    const send: Sender = async (_s, p) => {
      if (p.title === "Vaani is calling") rings.push(clock.toISOString())
      return "ok"
    }
    // 01:00 EST (06:00Z) to 04:00 EDT (08:00Z) on the morning the clocks go forward.
    for (let t = Date.parse("2026-03-08T06:00:00Z"); t <= Date.parse("2026-03-08T08:00:00Z"); t += 60_000) {
      clock = new Date(t)
      await runCallPass(db, { send, now: clock, model: null })
    }
    expect(rings).toEqual(["2026-03-08T07:30:00.000Z"]) // 03:30 EDT
    // The night the clocks go back, 01:30 happens twice: one ring.
    const { touchSession } = await import("@/lib/db/sessions")
    await collections(db).sessions.updateOne({ _id: session._id }, { $set: { expiresAt: new Date("2026-11-30T00:00:00Z") } })
    await touchSession(db, session._id, undefined, new Date("2026-10-31T12:00:00Z"))
    await saveCallSettings(db, session, { enabled: true, time: "01:30", days: EVERY_DAY, timeZone: NY, webPush: true }, new Date("2026-10-31T12:00:00Z"))
    rings.length = 0
    for (let t = Date.parse("2026-11-01T05:00:00Z"); t <= Date.parse("2026-11-01T07:15:00Z"); t += 60_000) {
      clock = new Date(t)
      await runCallPass(db, { send, now: clock, model: null })
    }
    expect(rings).toEqual(["2026-11-01T05:30:00.000Z"]) // 01:30 EDT, the first time
  }, 60_000)
})

describe("an expired Google connection", () => {
  it("the call says to reconnect (not 'try later'), from the template", async () => {
    const { GoogleWorkspace, GoogleAuthExpiredError } = await import("@/lib/workspace/google")
    const expired = () => Promise.reject(new GoogleAuthExpiredError("The Google connection has expired."))
    const a = vi.spyOn(GoogleWorkspace.prototype, "listEvents").mockImplementation(expired)
    const b = vi.spyOn(GoogleWorkspace.prototype, "listEmails").mockImplementation(expired)
    try {
      const s = await createSession(db, TZ, ist("05:00"))
      const google = { sub: "g", email: "a@b.co", name: "Arpit Patel", refreshToken: "x", scopes: [], connectedAt: ist("05:00") }
      let asked = 0
      const model = new MockLanguageModelV4({
        doGenerate: async () => {
          asked++
          throw new Error("not needed")
        },
      })
      const b1 = await prepareCall(db, { ...s, google }, { timeZone: TZ, city: null }, { date: "2026-09-25", callAt: "2026-09-25T06:00" }, { now: ist("05:50"), model })
      const said = b1!.sections.map((x) => x.text).join(" ")
      expect(said).toMatch(/Google connection has expired.*Reconnect Google in Vaani/)
      expect(said).not.toMatch(/just now/)
      expect(asked).toBe(0)
    } finally {
      a.mockRestore()
      b.mockRestore()
    }
  })
})

describe("new mail is sorted before every briefing", () => {
  it("even a briefing that must start now gets a few seconds of triage, with a deadline", async () => {
    const mocked = vi.mocked(triageSession)
    mocked.mockClear()
    const s = await setup()
    await prepareCall(db, s.session, { timeZone: TZ }, { date: "2026-09-25", callAt: "2026-09-25T06:00" }, { now: ist("05:58"), model: null })
    expect(mocked).toHaveBeenCalledTimes(1)
    const opts = mocked.mock.calls[0][2] as { deadline: number; max: number }
    expect(opts.max).toBe(4)
    expect(opts.deadline - Date.now()).toBeLessThanOrEqual(4_000)
  })

  it("a triage that hangs never holds the briefing past its deadline", async () => {
    const mocked = vi.mocked(triageSession)
    mocked.mockImplementationOnce(() => new Promise(() => {}))
    const s = await setup()
    const started = Date.now()
    const b = await prepareCall(db, s.session, { timeZone: TZ }, { date: "2026-09-25", callAt: "2026-09-25T06:00" }, { now: ist("05:58"), model: null })
    expect(b).toMatchObject({ status: "ready" })
    expect(Date.now() - started).toBeLessThan(9_000)
  }, 15_000)
})
