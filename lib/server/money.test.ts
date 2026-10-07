import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import { selectToolsForText } from "@/lib/agent/router"
import type { Email, Workspace } from "@/lib/workspace/types"
import { runMoneySummaries, spending } from "./money"

const pushes = vi.hoisted(() => ({ sent: [] as { title: string; body: string }[] }))
vi.mock("./push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./push")>()),
  pushConfigured: () => true,
  sendToSession: async (_db: unknown, _id: string, p: { title: string; body: string }) => {
    pushes.sent.push(p)
    return 1
  },
}))
const alerts = vi.hoisted(() => ({ list: [] as Email[], queries: [] as string[] }))
vi.mock("./workspace", () => ({
  buildWorkspace: () => ({ listEmails: async (o: { query?: string }) => (alerts.queries.push(o.query ?? ""), alerts.list) }) as unknown as Workspace,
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
  alerts.queries.splice(0)
  alerts.list = [
    { id: "a", from: "alerts@bank.example", to: "", subject: "Transaction alert", body: "Rs.450.00 debited from a/c **1234 to VPA swiggy@icici.", receivedAt: "2026-10-05T12:00", unread: true },
    { id: "b", from: "alerts@bank.example", to: "", subject: "Credit alert", body: "Rs.25,000 credited to a/c **1234.", receivedAt: "2026-10-05T13:00", unread: true },
    { id: "c", from: "cards@bank.example", to: "", subject: "Card used", body: "INR 2,399.00 spent on your Credit Card XX1234 at AMAZON on 2026-10-04.", receivedAt: "2026-10-04T10:00", unread: true },
  ]
})
const ist = (hhmm: string, date: string) => new Date(`${date}T${hhmm}:00+05:30`)

describe("spending", () => {
  it("on request: only money going out, summed, from the alerts' own text", async () => {
    const s = await spending({ listEmails: async (o: { query?: string }) => (alerts.queries.push(o.query ?? ""), alerts.list) } as unknown as Workspace, 7)
    expect(s.text).toBe("You spent ₹2,849 this week across 2 payments, mostly shopping (₹2,399). The biggest was AMAZON, ₹2,399.")
    expect(alerts.queries[0]).toMatch(/^newer_than:7d /)
  })

  it("weekly, Sunday evening, only when turned on, once; nothing kept about money", async () => {
    const s = await createSession(db, "Asia/Kolkata")
    await collections(db).sessions.updateOne({ _id: s._id }, { $set: { google: { sub: "x", email: "a@x.example", name: "A", refreshToken: "r", scopes: [], connectedAt: new Date() } } })
    expect(await runMoneySummaries(db, { now: ist("19:10", "2026-10-11") })).toEqual({ sent: 0 })
    await collections(db).sessions.updateOne({ _id: s._id }, { $set: { money: { enabled: true } } })
    expect(await runMoneySummaries(db, { now: ist("19:10", "2026-10-10") })).toEqual({ sent: 0 }) // Saturday
    expect(await runMoneySummaries(db, { now: ist("19:10", "2026-10-11") })).toEqual({ sent: 1 })
    expect(await runMoneySummaries(db, { now: ist("19:20", "2026-10-11") })).toEqual({ sent: 0 })
    expect(pushes.sent[0]).toMatchObject({ title: "Your week in spending" })
    const names = (await db.listCollections().toArray()).map((c) => c.name)
    expect(names.some((n) => /money|spend/.test(n))).toBe(false)
  })

  it("is routed", () => {
    for (const text of ["How much did I spend this week?", "What are my expenses on food?", "Is hafte kitna kharcha hua?", "इस हफ्ते कितना खर्च हुआ?"]) expect(selectToolsForText(text, ["list_emails", "spending_summary"]), text).toContain("spending_summary")
  })
})
