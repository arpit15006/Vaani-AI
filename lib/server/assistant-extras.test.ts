// The newer assistant tools against the real agent context: WhatsApp messages in the user's words.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { agentContext } from "./agent-context"

// The caller check reaches the database through getDb(): this test's database.
vi.mock("@/lib/db/mongo", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/db/mongo")>()), getDb: async () => db }))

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
  me = await createSession(db, "Asia/Kolkata")
})
const contact = (name: string, phone: string) =>
  collections(db).phoneContacts.insertOne({ _id: `pc_${crypto.randomUUID().slice(0, 8)}`, sessionId: me._id, name, phone, source: "manual", createdAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000) })

describe("WhatsApp messages", () => {
  it("a saved number: the message ready to send, in the user's words", async () => {
    await contact("Rahul Verma", "+919812345678")
    const r = await agentContext(db, me).deps.whatsapp!("Rahul", "Running 10 minutes late, sorry!")
    expect(r.to).toBe("Rahul Verma")
    expect(r.whatsappUrl).toBe("https://wa.me/919812345678?text=Running%2010%20minutes%20late%2C%20sorry!")
  })

  it("a number the user gave; none known (ask); two people with the name (ask which)", async () => {
    const ctx = agentContext(db, me)
    expect((await ctx.deps.whatsapp!("Mom", "Reached", "98123 45678")).whatsappUrl).toBe("https://wa.me/919812345678?text=Reached")
    expect((await ctx.deps.whatsapp!("Mom", "Reached", "12")).note).toMatch(/doesn't look like a phone number/)
    expect(await ctx.deps.whatsapp!("Kabir", "Hi")).toEqual({ note: expect.stringContaining("No number for Kabir") })
    await contact("Priya Sharma", "+919800000001")
    await contact("Priya Nair", "+919800000002")
    expect((await ctx.deps.whatsapp!("Priya", "Hi")).note).toMatch(/More than one Priya/)
  })
})

describe("the journal", () => {
  it("kept in the user's words; read back by days or by a word; found with the notes too", async () => {
    const ctx = agentContext(db, me)
    await ctx.deps.notes!.journal("Finished the deck. Long walk with Mom in the evening.")
    await ctx.deps.notes!.journal("Gym in the morning, felt great.")
    expect((await ctx.deps.notes!.readJournal()).map((e) => e.text)).toEqual(["Gym in the morning, felt great.", "Finished the deck. Long walk with Mom in the evening."])
    expect((await ctx.deps.notes!.readJournal("when did I last go to the gym?")).map((e) => e.text)).toEqual(["Gym in the morning, felt great."])
    expect(await ctx.deps.notes!.readJournal("what did I write about swimming")).toEqual([])
    expect((await ctx.deps.notes!.recall("walk with Mom"))[0]).toMatchObject({ from: "your journal" })
    await expect(ctx.deps.notes!.journal("  ")).rejects.toThrow()
  })
})

describe("splitting a bill", () => {
  it("asks for the UPI ID once, keeps it, and gets a message ready for each person with a number", async () => {
    await contact("Priya Sharma", "+919800000001")
    const ctx = agentContext(db, me)
    const first = await ctx.deps.split!({ total: 2400, people: ["Priya", "Rahul"], includeMe: true, what: "dinner" })
    expect(first).toMatchObject({ shares: [{ name: "Priya", amount: 800 }, { name: "Rahul", amount: 800 }], yours: 800, messages: [] })
    expect(first.note).toMatch(/UPI ID/)
    expect((await ctx.deps.split!({ total: 2400, people: ["Priya"], includeMe: true, what: "dinner", upiId: "not an id" })).note).toMatch(/doesn't look like a UPI ID/)

    const r = await ctx.deps.split!({ total: 2400, people: ["Priya", "Rahul"], includeMe: true, what: "dinner", upiId: "arpit@okhdfc" })
    expect(r.messages[0].to).toBe("Priya Sharma")
    expect(decodeURIComponent(r.messages[0].url!)).toContain("Hi Priya, your share of dinner is ₹800. UPI: arpit@okhdfc")
    expect(r.messages[1]).toEqual({ to: "Rahul", note: expect.stringContaining("No number for Rahul") })
    // Kept: next time it isn't asked.
    expect((await collections(db).sessions.findOne({ _id: me._id }))?.upiId).toBe("arpit@okhdfc")
    const fresh = await collections(db).sessions.findOne({ _id: me._id })
    expect((await agentContext(db, fresh!).deps.split!({ total: 900, people: ["Priya"], includeMe: true, what: "cab" })).messages[0].url).toContain("450")
  })
})

describe("limits", () => {
  it("changes per session are limited (a person never meets it; a script stops there); looking isn't", async () => {
    const { requireCaller, WRITES_PER_10_MIN } = await import("./caller")
    const { createPairCode, redeemPairCode } = await import("./calls")
    const code = await createPairCode(db, me)
    const paired = await redeemPairCode(db, code.code, "iPhone")
    const req = (method: string) => new Request("https://vaani.example/api/lists", { method, headers: { authorization: `Bearer ${paired!.token}` } })
    for (let i = 0; i < WRITES_PER_10_MIN; i++) expect(await requireCaller(req("POST"))).not.toBeInstanceOf(Response)
    const stopped = await requireCaller(req("POST"))
    expect(stopped).toBeInstanceOf(Response)
    expect((stopped as Response).status).toBe(429)
    expect((stopped as Response).headers.get("Retry-After")).toBeTruthy()
    // Reading still works.
    expect(await requireCaller(req("GET"))).not.toBeInstanceOf(Response)
  }, 60_000)

  it("notes stop at the cap", async () => {
    const { MAX_NOTES } = await import("./notes")
    await collections(db).notes.insertMany(Array.from({ length: MAX_NOTES }, (_, i) => ({ _id: `nt_${i}`, sessionId: me._id, about: "x", people: [], text: "x", source: "chat", day: "2026-10-01", createdAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000) })) as never)
    await expect(agentContext(db, me).deps.notes!.journal("One more line")).rejects.toThrow(/a lot of notes/)
  })
})
