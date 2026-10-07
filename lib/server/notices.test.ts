import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { cleanNotify } from "@/lib/notify-kinds"
import { deliveryFor, digestToday, inQuiet, notice, noticesSince, publicNotice, sendDeferred } from "./notices"
import { wrapScript } from "./wrapup"

const pushes = vi.hoisted(() => ({ sent: [] as { title: string }[] }))
vi.mock("./push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./push")>()),
  pushConfigured: () => true,
  sendToSession: async (_db: unknown, _id: string, p: { title: string }) => (pushes.sent.push(p), 1),
}))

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
}, 60_000)
let me: SessionDoc
beforeEach(async () => {
  db = client.db(`t_${crypto.randomUUID().slice(0, 8)}`)
  await ensureIndexes(db)
  pushes.sent.splice(0)
  me = await createSession(db, "Asia/Kolkata")
  await collections(db).sessions.updateOne({ _id: me._id }, { $set: { expiresAt: new Date("2027-01-01") } })
})
const ist = (hhmm: string, date = "2026-10-07") => new Date(`${date}T${hhmm}:00+05:30`)
const setNotify = (notify: SessionDoc["notify"]) => collections(db).sessions.updateOne({ _id: me._id }, { $set: { notify } })

describe("quiet hours", () => {
  it("cross midnight, end at the 'to' minute, and the same-day kind works too", () => {
    const night = { from: "22:00", to: "07:00" }
    expect([inQuiet(night, "21:59"), inQuiet(night, "22:00"), inQuiet(night, "03:10"), inQuiet(night, "06:59"), inQuiet(night, "07:00")]).toEqual([false, true, true, true, false])
    const lunch = { from: "13:00", to: "14:00" }
    expect([inQuiet(lunch, "12:59"), inQuiet(lunch, "13:30"), inQuiet(lunch, "14:00")]).toEqual([false, true, false])
    expect(inQuiet(undefined, "03:00")).toBe(false)
  })
})

describe("how an update is delivered", () => {
  const s = (notify: SessionDoc["notify"]) => ({ timeZone: "Asia/Kolkata", notify })
  it("now by default; off when switched off; held in quiet hours (by the user's own clock)", () => {
    expect(deliveryFor(null, "reply", ist("23:00"))).toBe("now")
    expect(deliveryFor(s(undefined), "reply", ist("23:00"))).toBe("now")
    expect(deliveryFor(s({ off: ["birthday"] }), "birthday", ist("10:00"))).toBe("off")
    expect(deliveryFor(s({ off: [], quiet: { from: "22:00", to: "07:00" } }), "reply", ist("23:00"))).toBe("later")
    expect(deliveryFor(s({ off: [], quiet: { from: "22:00", to: "07:00" } }), "reply", ist("08:00"))).toBe("now")
    // Asked for at their time: not held.
    expect(deliveryFor(s({ off: [], quiet: { from: "22:00", to: "07:00" } }), "reminder", ist("23:00"))).toBe("now")
    expect(deliveryFor(s({ off: [], quiet: { from: "22:00", to: "07:00" } }), "travel", ist("05:00"))).toBe("now")
  })
  it("bundles only what can wait; reminders, trips and check-ins still come at their time", () => {
    const d = s({ off: [], digest: true })
    expect(deliveryFor(d, "reply", ist("10:00"))).toBe("digest")
    expect(deliveryFor(d, "birthday", ist("10:00"))).toBe("digest")
    for (const k of ["reminder", "travel", "checkin", "reach_out", "wrapup"] as const) expect(deliveryFor(d, k, ist("10:00"))).toBe("now")
    // Off beats bundling.
    expect(deliveryFor(s({ off: ["reply"], digest: true }), "reply", ist("10:00"))).toBe("off")
  })
})

describe("notices with preferences", () => {
  const p = (key: string, kind: "reply" | "birthday" | "reminder" = "reply") => ({ kind, key, title: `Update ${key}`, body: "b" })

  it("switched off: listed (silent) but no push; the iPhone is told it's silent", async () => {
    await setNotify({ off: ["reply"] })
    expect(await notice(db, me._id, p("a"), ist("10:00"))).toBe(true)
    expect(pushes.sent).toEqual([])
    const [n] = await noticesSince(db, me._id, null, ist("10:01"))
    expect(publicNotice(n)).toMatchObject({ title: "Update a", silent: true })
  })

  it("quiet hours: held, then pushed once when they end (not twice, and not while still quiet)", async () => {
    await setNotify({ off: [], quiet: { from: "22:00", to: "07:00" } })
    await notice(db, me._id, p("a"), ist("23:30"))
    await notice(db, me._id, p("b", "birthday"), ist("23:30"))
    await notice(db, me._id, p("r", "reminder"), ist("23:30"))
    expect(pushes.sent.map((x) => x.title)).toEqual(["Update r"])
    expect(await sendDeferred(db, ist("05:00", "2026-10-08"))).toBe(0)
    expect(await sendDeferred(db, ist("07:01", "2026-10-08"))).toBe(2)
    expect(await sendDeferred(db, ist("07:02", "2026-10-08"))).toBe(0)
    const n = await collections(db).notices.findOne({ _id: `${me._id}:reply:a` })
    expect(n).not.toHaveProperty("silent")
  })

  it("held ones are dropped after a day rather than pushed stale; quiet hours turned off releases them", async () => {
    await setNotify({ off: [], quiet: { from: "22:00", to: "07:00" } })
    await notice(db, me._id, p("old"), ist("23:30", "2026-10-05"))
    await notice(db, me._id, p("new"), ist("23:30"))
    await setNotify({ off: [] })
    expect(await sendDeferred(db, ist("23:40"))).toBe(1)
    expect(pushes.sent.map((x) => x.title)).toEqual(["Update new"])
  })

  it("bundled: no push, and the evening wrap-up names them (three, then a count)", async () => {
    await setNotify({ off: [], digest: true })
    for (const k of ["a", "b", "c", "d", "e"]) await notice(db, me._id, p(k), ist("10:00"))
    await notice(db, me._id, p("r", "reminder"), ist("10:00"))
    expect(pushes.sent.map((x) => x.title)).toEqual(["Update r"])
    const titles = await digestToday(db, me._id, ist("00:00"))
    expect(titles).toEqual(["Update a", "Update b", "Update c", "Update d", "Update e"])
    expect(await digestToday(db, me._id, ist("00:00", "2026-10-08"))).toEqual([])
    const base = { firstName: "A", met: [], promisesDone: 0, itemsDone: 0, pending: [], todosLeft: 0, approvals: 0, unanswered: 0, tomorrow: { count: 0, birthdays: [] } }
    expect(wrapScript({ ...base, bundled: titles }).find((x) => x.id === "attention")?.text).toBe("Today's updates: Update a, Update b, Update c and 2 more.")
    expect(wrapScript({ ...base, bundled: ["Say hi to Mom?", "Rahul replied."] }).find((x) => x.id === "attention")?.text).toBe("Today's updates: Say hi to Mom and Rahul replied.")
    expect(wrapScript(base).find((x) => x.id === "attention")).toBeUndefined()
  })
})

describe("the settings as saved", () => {
  it("keeps known kinds once, real quiet hours only, and refuses a body without a list", () => {
    expect(cleanNotify({ off: ["reply", "reply", "nonsense", 3], quiet: { from: "22:00", to: "07:00" }, digest: true })).toEqual({ off: ["reply"], quiet: { from: "22:00", to: "07:00" }, digest: true })
    expect(cleanNotify({ off: [], quiet: { from: "25:00", to: "07:00" } })).toEqual({ off: [], digest: false })
    expect(cleanNotify({ off: [], quiet: { from: "07:00", to: "07:00" } })).toEqual({ off: [], digest: false })
    expect(cleanNotify({ off: [], quiet: null, digest: "yes" })).toEqual({ off: [], digest: false })
    expect(cleanNotify({ off: "reply" })).toBeNull()
    expect(cleanNotify(null)).toBeNull()
  })
})
