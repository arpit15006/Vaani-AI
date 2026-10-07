import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { selectToolsForText } from "@/lib/agent/router"
import { addReminder, cancelReminder, checkReminder, describeReminder, runReminders, timesOf } from "./reminders"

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
}, 120_000)
afterAll(async () => {
  await client?.close()
  await server?.stop()
}, 60_000)
beforeEach(async () => {
  db = client.db(`t_${crypto.randomUUID().slice(0, 8)}`)
  await ensureIndexes(db)
  pushes.sent.splice(0)
})
const ist = (hhmm: string, date = "2026-10-01") => new Date(`${date}T${hhmm}:00+05:30`)

describe("a repeating reminder", () => {
  it("is checked and said plainly", () => {
    expect(() => checkReminder({ text: "Tablet" })).toThrow(/At what time/)
    expect(() => checkReminder({ text: "Water", everyMinutes: 5 })).toThrow(/15 minutes/)
    expect(() => checkReminder({ text: "Water", everyMinutes: 30, from: "06:00", to: "22:00" })).toThrow(/more than 12 times/)
    expect(describeReminder(checkReminder({ text: "Tablet", time: "21:00" }))).toBe("every day at 21:00")
    expect(describeReminder(checkReminder({ text: "Gym", time: "07:00", days: [5, 1, 3] }))).toBe("Mon, Wed, Fri at 07:00")
    const water = checkReminder({ text: "Drink water", everyMinutes: 120, from: "09:00", to: "19:00" })
    expect(describeReminder(water)).toBe("every 2 hours, 09:00 to 19:00")
    expect(timesOf(water)).toEqual(["09:00", "11:00", "13:00", "15:00", "17:00", "19:00"])
  })

  it("browsers get it at its time on its days, once; a cancelled one stops; the iPhone isn't sent it", async () => {
    await collections(db).sessions.insertOne({ _id: "s1", timeZone: "Asia/Kolkata" } as never)
    const r = await addReminder(db, "s1", { text: "Take the tablet", time: "21:00", days: [4] }, ist("09:00"))
    expect(await runReminders(db, ist("21:00"))).toBe(0) // no browser subscribed
    await collections(db).pushSubs.insertOne({ _id: "p", sessionId: "s1", expiresAt: ist("09:00", "2026-12-01") } as never)
    expect(await runReminders(db, ist("20:59"))).toBe(0)
    expect(await runReminders(db, ist("21:01"))).toBe(1)
    expect(await runReminders(db, ist("21:02"))).toBe(0)
    expect(await runReminders(db, ist("21:00", "2026-10-02"))).toBe(0) // Friday: not its day
    expect(pushes.sent).toEqual([expect.objectContaining({ title: "Reminder", body: "Take the tablet" })])
    expect(await cancelReminder(db, "s1", r._id)).toBe(true)
    expect(await runReminders(db, ist("21:00", "2026-10-08"))).toBe(0)
  })

  it("is routed, apart from routines and one-offs", () => {
    const all = ["create_event", "set_reminder", "create_routine"]
    for (const text of ["Remind me to take my tablet at 9 pm every day", "Remind me to drink water every 2 hours", "रोज़ रात 9 बजे दवा की याद दिलाना"]) expect(selectToolsForText(text, all), text).toContain("set_reminder")
    expect(selectToolsForText("Remind me at 5 pm to call mom", all)).not.toContain("set_reminder")
  })
})
