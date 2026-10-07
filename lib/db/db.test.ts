import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { ChatOwnershipError, claimApprovals, claimTurn, getChat, getLatestChat, releaseTurn, saveChat, saveTurn } from "./chats"
import { createRoutine } from "./routines"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "./mongo"
import { hitLimit } from "./rate-limit"
import { getAssistantMetrics, getMetrics } from "./metrics"
import { cached, cacheKey } from "./tool-cache"
import { addMemory, deleteMemory, listMemories, MAX_MEMORIES, memoryNote, memoryOwner, MemoryLimitError, updateMemory } from "./memories"
import { recordRun } from "./runs"
import { createSession, forgetGoogleData, linkGoogle, resetSession, saveWorkspace, SESSION_TTL_MS, touchSession, unlinkGoogle } from "./sessions"
import { validateUIMessages } from "ai"
import { createTools } from "@/lib/agent/tools"
import type { VaaniUIMessage } from "@/lib/agent/types"
import { DemoWorkspace, seedDemoState } from "@/lib/workspace/demo"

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
  db = client.db(`test_${crypto.randomUUID().slice(0, 8)}`)
  await ensureIndexes(db)
})

const msg = (id: string, text: string): VaaniUIMessage => ({ id, role: "user", parts: [{ type: "text", text }] })

describe("sessions", () => {
  it("creates a session with a seeded sandbox and an unguessable id", async () => {
    const s = await createSession(db, "Asia/Kolkata")
    expect(s._id.length).toBeGreaterThanOrEqual(32)
    expect(s.workspace.events.length).toBeGreaterThan(0)
    expect(s.expiresAt.getTime() - s.createdAt.getTime()).toBe(SESSION_TTL_MS)
  })

  it("slides expiry forward on touch and treats expired sessions as gone", async () => {
    const created = new Date("2026-01-01T00:00:00Z")
    const s = await createSession(db, "UTC", created)

    const later = new Date(created.getTime() + 60_000)
    const touched = await touchSession(db, s._id, "Asia/Kolkata", later)
    expect(touched?.timeZone).toBe("Asia/Kolkata")
    expect(touched?.expiresAt.getTime()).toBe(later.getTime() + SESSION_TTL_MS)

    const afterExpiry = new Date(later.getTime() + SESSION_TTL_MS + 1)
    expect(await touchSession(db, s._id, undefined, afterExpiry)).toBeNull()
  })

  it("persists workspace changes and resets them along with chats", async () => {
    const s = await createSession(db, "UTC")
    await saveWorkspace(db, s._id, { ...s.workspace, events: [] })
    expect((await touchSession(db, s._id))?.workspace.events).toEqual([])

    await saveChat(db, s._id, "chat_one", [msg("u1", "hi")])
    const fresh = await resetSession(db, s._id, "UTC")
    expect(fresh.events.length).toBeGreaterThan(0)
    expect(await getLatestChat(db, s._id)).toBeNull()
  })
})

describe("what lives as long as the session", () => {
  it("slides with the session: routines, push subscriptions (and their time zone) and sandbox memories", async () => {
    const t0 = new Date("2026-09-01T00:00:00Z")
    const s = await createSession(db, "Asia/Kolkata", t0)
    const c = collections(db)
    await createRoutine(db, { sessionId: s._id, title: "Daily", instruction: "Summarise my day", schedule: { days: [], time: "08:00" }, timeZone: "Asia/Kolkata", expiresAt: s.expiresAt }, t0)
    await c.pushSubs.insertOne({ _id: "sub1", sessionId: s._id, subscription: { endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "k", auth: "a" } }, timeZone: "Asia/Kolkata", lang: "en", createdAt: t0, expiresAt: s.expiresAt })
    await addMemory(db, memoryOwner(s), "Vegetarian", t0)

    // Six days later the user is back (from another time zone): nothing made on day 0 may expire tomorrow.
    const t6 = new Date(t0.getTime() + 6 * 24 * 3600_000)
    const touched = (await touchSession(db, s._id, "Europe/London", t6))!
    expect(touched.expiresAt.getTime()).toBe(t6.getTime() + SESSION_TTL_MS)
    expect((await c.routines.findOne({ sessionId: s._id }))?.expiresAt).toEqual(touched.expiresAt)
    expect(await c.pushSubs.findOne({ _id: "sub1" })).toMatchObject({ expiresAt: touched.expiresAt, timeZone: "Europe/London" })
    expect((await c.memories.findOne({ owner: `session:${s._id}` }))?.expiresAt).toEqual(touched.expiresAt)

    // No time zone given: the subscription keeps its own.
    await touchSession(db, s._id, undefined, new Date(t6.getTime() + 1000))
    expect((await c.pushSubs.findOne({ _id: "sub1" }))?.timeZone).toBe("Europe/London")
  })
})

describe("what lives with a connected account", () => {
  it("phone contacts and the account's memories slide with the session; a touch within a minute writes nothing", async () => {
    const t0 = new Date("2026-09-01T00:00:00Z")
    const s = await createSession(db, "Asia/Kolkata", t0)
    const google = { sub: "g1", email: "a@b.co", name: "A", refreshToken: "r", scopes: [], connectedAt: t0 }
    await linkGoogle(db, s._id, google)
    const c = collections(db)
    await c.phoneContacts.insertOne({ _id: "pc_1", sessionId: s._id, name: "Priya", phone: "+919876543210", source: "manual", createdAt: t0, expiresAt: new Date(t0.getTime() + SESSION_TTL_MS) })
    await addMemory(db, memoryOwner({ ...s, google }), "Prefers mornings", t0)
    expect((await c.memories.findOne({ owner: "google:g1" }))?.expiresAt).toBeInstanceOf(Date)
    const t6 = new Date(t0.getTime() + 6 * 24 * 3600_000)
    const touched = (await touchSession(db, s._id, undefined, t6))!
    expect((await c.phoneContacts.findOne({ _id: "pc_1" }))?.expiresAt).toEqual(touched.expiresAt)
    expect((await c.memories.findOne({ owner: "google:g1" }))?.expiresAt).toEqual(touched.expiresAt)
    // Seconds later: the same session back, nothing written.
    const again = await touchSession(db, s._id, undefined, new Date(t6.getTime() + 20_000))
    expect(again?.lastSeenAt).toEqual(t6)
  })

  it("disconnecting Google takes the account's data with it, and leaves the demo's", async () => {
    const t0 = new Date("2026-09-01T00:00:00Z")
    const s = await createSession(db, "UTC", t0)
    const c = collections(db)
    const exp = new Date(t0.getTime() + SESSION_TTL_MS)
    await c.triage.insertOne({ _id: `${s._id}:m1`, sessionId: s._id, emailId: "m1", from: "x", subject: "y", category: "fyi", summary: "", by: "code", createdAt: t0, expiresAt: exp })
    await c.chats.insertMany([
      { _id: "chat_google", sessionId: s._id, mode: "google", title: "t", messages: [], createdAt: t0, updatedAt: t0, expiresAt: exp },
      { _id: "chat_demo", sessionId: s._id, mode: "demo", title: "t", messages: [], createdAt: t0, updatedAt: t0, expiresAt: exp },
    ])
    await c.memories.insertMany([
      { _id: "mem_g", owner: "google:g1", text: "a", createdAt: t0, updatedAt: t0 },
      { _id: "mem_d", owner: `session:${s._id}`, text: "b", createdAt: t0, updatedAt: t0 },
    ])
    await c.phoneContacts.insertOne({ _id: "pc_1", sessionId: s._id, name: "Priya", phone: "+919876543210", source: "manual", createdAt: t0, expiresAt: exp })
    await forgetGoogleData(db, s._id, "g1")
    expect(await c.triage.countDocuments({ sessionId: s._id })).toBe(0)
    expect((await c.chats.find({ sessionId: s._id }).toArray()).map((x) => x._id)).toEqual(["chat_demo"])
    expect((await c.memories.find({}).toArray()).map((m) => m._id)).toEqual(["mem_d"])
    expect(await c.phoneContacts.countDocuments({ sessionId: s._id })).toBe(0)
  })
})

describe("approval claims", () => {
  const waiting = {
    id: "a1",
    role: "assistant",
    parts: [{ type: "tool-send_email", toolCallId: "c1", state: "approval-requested", input: { to: "x@y.example", subject: "s", body: "b" }, approval: { id: "appr_1" } }],
  } as unknown as VaaniUIMessage
  const answered = { ...waiting, parts: [{ ...(waiting.parts[0] as object), state: "approval-responded", approval: { id: "appr_1", approved: true } }] } as unknown as VaaniUIMessage

  it("lets only one of two identical approvals through", async () => {
    await saveChat(db, "s1", "chat1", [msg("u1", "Email x"), waiting])
    const results = await Promise.all([1, 2].map(() => claimApprovals(db, "s1", "chat1", "a1", ["appr_1"], [msg("u1", "Email x"), answered])))
    expect(results.sort()).toEqual([false, true])
    expect(await claimApprovals(db, "s1", "chat1", "a1", ["appr_1"], [msg("u1", "Email x"), answered])).toBe(false) // a later retry too
    expect(await claimApprovals(db, "other", "chat1", "a1", ["appr_1"], [])).toBe(false)
  })
})

describe("chats", () => {
  it("saves, updates and loads a chat for its owner", async () => {
    const s = await createSession(db, "UTC")
    await saveChat(db, s._id, "chat_one", [msg("u1", "What's on tomorrow?")])
    await saveChat(db, s._id, "chat_one", [msg("u1", "What's on tomorrow?"), msg("u2", "thanks")])

    const chat = await getChat(db, s._id, "chat_one")
    expect(chat?.title).toBe("What's on tomorrow?")
    expect(chat?.messages).toHaveLength(2)
  })

  it("round-trips an agent turn so it still validates on the next request", async () => {
    // Regression: the driver used to store optional undefined fields as null.
    const s = await createSession(db, "UTC")
    const turn = {
      id: "a1",
      role: "assistant",
      metadata: { model: "m", durationMs: 12, inputTokens: undefined },
      parts: [
        { type: "step-start" },
        {
          type: "tool-list_events",
          toolCallId: "c1",
          state: "output-available",
          input: { fromDate: "2026-09-27", toDate: "2026-09-27", query: undefined },
          output: { events: [] },
          providerExecuted: undefined,
          preliminary: undefined,
        },
        { type: "text", text: "Kal free ho.", state: "done" },
      ],
    } as unknown as VaaniUIMessage
    await saveChat(db, s._id, "chat_rt", [msg("u1", "kal kya hai?"), turn])

    const stored = (await getChat(db, s._id, "chat_rt"))!.messages
    const tools = createTools(new DemoWorkspace(seedDemoState("UTC"), "UTC"))
    await expect(validateUIMessages({ messages: stored, tools })).resolves.toHaveLength(2)
  })

  it("never lets one session read or overwrite another session's chat", async () => {
    const alice = await createSession(db, "UTC")
    const mallory = await createSession(db, "UTC")
    await saveChat(db, alice._id, "chat_alice", [msg("u1", "private")])

    await expect(getChat(db, mallory._id, "chat_alice")).rejects.toThrow(ChatOwnershipError)
    await expect(saveChat(db, mallory._id, "chat_alice", [msg("x", "overwrite")])).rejects.toThrow(ChatOwnershipError)
    expect((await getChat(db, alice._id, "chat_alice"))?.messages[0].parts).toEqual([{ type: "text", text: "private" }])
  })
})

describe("google link", () => {
  it("links and unlinks a Google account and keeps chats per workspace", async () => {
    const s = await createSession(db, "UTC")
    const link = { sub: "1", email: "a@gmail.example", name: "A", refreshToken: "v1.sealed", scopes: ["openid"], connectedAt: new Date() }
    await saveChat(db, s._id, "demo_chat", [msg("u1", "demo question")])
    await linkGoogle(db, s._id, link)
    expect((await touchSession(db, s._id))?.google?.email).toBe("a@gmail.example")

    // Switching to Google starts fresh; the demo chat is kept for later.
    expect(await getLatestChat(db, s._id, "google")).toBeNull()
    await saveChat(db, s._id, "google_chat", [msg("u2", "real question")], new Date(), "google")
    expect((await getLatestChat(db, s._id, "google"))?._id).toBe("google_chat")
    expect((await getLatestChat(db, s._id, "demo"))?._id).toBe("demo_chat")

    await unlinkGoogle(db, s._id)
    expect((await touchSession(db, s._id))?.google).toBeUndefined()
  })
})

describe("rate limits", () => {
  it("counts atomically under concurrency", async () => {
    const now = Date.UTC(2026, 0, 1, 12, 0, 30)
    const results = await Promise.all(Array.from({ length: 25 }, () => hitLimit(db, "chat-ip", "1.2.3.4", 20, 60_000, now)))
    const counts = results.map((r) => r.count).sort((a, b) => a - b)
    expect(counts).toEqual(Array.from({ length: 25 }, (_, i) => i + 1))
    expect(results.filter((r) => r.ok)).toHaveLength(20)
    expect(Math.max(...results.map((r) => r.retryAfterS))).toBe(30)
  })

  it("starts a fresh count in the next window", async () => {
    const t = Date.UTC(2026, 0, 1, 12, 0, 59)
    await hitLimit(db, "b", "k", 1, 60_000, t)
    expect((await hitLimit(db, "b", "k", 1, 60_000, t)).ok).toBe(false)
    expect((await hitLimit(db, "b", "k", 1, 60_000, t + 2_000)).ok).toBe(true)
  })
})

describe("metrics", () => {
  it("aggregates latency percentiles, tokens, models, tools and outcomes over a window", async () => {
    const now = new Date("2026-09-26T12:00:00Z")
    const base = { sessionId: "s", chatId: "c", inputTokens: 1000, outputTokens: 100 }
    for (let i = 1; i <= 10; i++) {
      await recordRun(db, {
        ...base,
        model: i <= 8 ? "openai/gpt-oss-120b" : "openai/gpt-oss-20b",
        durationMs: i * 100,
        tools: i % 2 ? [{ name: "list_events", state: "output-available" }] : [],
        outcome: i === 10 ? "unverified-claim" : "completed",
      }, new Date(now.getTime() - i * 60_000))
    }
    // Outside the 7-day window: must not count.
    await recordRun(db, { ...base, model: "old", durationMs: 99_999, tools: [], outcome: "error" }, new Date("2026-09-01T00:00:00Z"))

    const m = await getMetrics(db, 7, now)
    expect(m.turns).toBe(10)
    expect(m.latencyMs.p50).toBe(500)
    expect(m.latencyMs.p95).toBe(1000)
    expect(m.tokensPerTurn.p50).toBe(1100)
    expect(m.models).toEqual([{ name: "openai/gpt-oss-120b", turns: 8 }, { name: "openai/gpt-oss-20b", turns: 2 }])
    expect(m.tools).toEqual([{ name: "list_events", calls: 5 }])
    expect(m.outcomes).toEqual([{ name: "completed", turns: 9 }, { name: "unverified-claim", turns: 1 }])
  })

  it("the assistant's numbers: what happened to her proposals, the paid-plan cost, and updates by kind", async () => {
    const now = new Date("2026-09-26T12:00:00Z")
    await recordRun(db, { sessionId: "s", chatId: "c", inputTokens: 1_000_000, outputTokens: 100_000, model: "m", durationMs: 1, tools: [], outcome: "completed" }, new Date(now.getTime() - 60_000))
    await recordRun(db, { sessionId: "s", chatId: "c", inputTokens: 1_000_000, outputTokens: 100_000, model: "m", durationMs: 1, tools: [], outcome: "completed" }, new Date(now.getTime() - 120_000))
    const p = (status: string, at = now) => ({ _id: `prp_${crypto.randomUUID()}`, sessionId: "s", status, createdAt: new Date(at.getTime() - 60_000) })
    await collections(db).proposals.insertMany([p("approved"), p("approved"), p("rejected"), p("pending"), p("approved", new Date("2026-09-01T00:00:00Z"))] as never)
    await collections(db).notices.insertMany([{ _id: "n1", kind: "reply" }, { _id: "n2", kind: "reply" }, { _id: "n3", kind: "birthday" }] as never)
    const a = await getAssistantMetrics(db, 7, now)
    expect(a.approvals).toEqual([{ status: "approved", count: 2 }, { status: "pending", count: 1 }, { status: "rejected", count: 1 }])
    // 2M in at $0.15 + 0.2M out at $0.60 = $0.42; $210 per 1,000 turns.
    expect(a.tokens).toMatchObject({ input: 2_000_000, output: 200_000, turns: 2 })
    expect(a.tokens.usd).toBeCloseTo(0.42)
    expect(a.tokens.usdPer1000Turns).toBeCloseTo(210)
    expect(a.proactive).toEqual([{ kind: "reply", count: 2 }, { kind: "birthday", count: 1 }])
    const empty = await getAssistantMetrics(client.db(`t_${crypto.randomUUID().slice(0, 8)}`), 7, now)
    expect(empty).toEqual({ approvals: [], tokens: { input: 0, output: 0, turns: 0, usd: 0, usdPer1000Turns: 0 }, proactive: [] })
  })

  it("handles an empty window", async () => {
    const m = await getMetrics(db)
    expect(m).toMatchObject({ turns: 0, latencyMs: { p50: null, p95: null }, models: [], tools: [] })
  })
})

describe("memories", () => {
  it("adds, dedupes, edits and deletes, scoped to the owner", async () => {
    const s = await createSession(db, "UTC")
    const who = memoryOwner(s)
    const a = await addMemory(db, who, "  Prefers   no meetings before 10:00 ")
    expect(a.text).toBe("Prefers no meetings before 10:00")
    expect((await addMemory(db, who, "prefers no meetings before 10:00"))._id).toBe(a._id) // same fact, different case
    await updateMemory(db, who.owner, a._id, "Prefers no meetings before 11:00")
    expect((await listMemories(db, who.owner)).map((m) => m.text)).toEqual(["Prefers no meetings before 11:00"])

    const stranger = memoryOwner(await createSession(db, "UTC"))
    expect(await deleteMemory(db, stranger.owner, a._id)).toBe(false)
    expect(await deleteMemory(db, who.owner, a._id)).toBe(true)
  })

  it("keeps a Google user's memories across sessions, and caps how many are stored", async () => {
    const google = { sub: "123", email: "a@x", name: "A", refreshToken: "v1.x", scopes: [], connectedAt: new Date() }
    const s1 = { ...(await createSession(db, "UTC")), google }
    const s2 = { ...(await createSession(db, "UTC")), google }
    await addMemory(db, memoryOwner(s1), "Vegetarian")
    expect((await listMemories(db, memoryOwner(s2).owner)).map((m) => m.text)).toEqual(["Vegetarian"])

    for (let i = 1; i < MAX_MEMORIES; i++) await addMemory(db, memoryOwner(s1), `fact ${i}`)
    await expect(addMemory(db, memoryOwner(s1), "one too many")).rejects.toBeInstanceOf(MemoryLimitError)
  })

  it("renders a bounded context note", async () => {
    const who = memoryOwner(await createSession(db, "UTC"))
    for (let i = 0; i < 20; i++) await addMemory(db, who, `memory number ${i} `.repeat(8))
    const note = memoryNote(await listMemories(db, who.owner), 500)
    expect(note.length).toBeLessThanOrEqual(500)
    expect(note).toMatch(/^Memories: \[mem_/)
  })

  it("shows the newest memories first and says how many didn't fit", async () => {
    const who = memoryOwner(await createSession(db, "UTC"))
    const t0 = Date.UTC(2026, 0, 1)
    for (let i = 0; i < 20; i++) await addMemory(db, who, `memory number ${i} `.repeat(8), new Date(t0 + i * 60_000))
    const note = memoryNote(await listMemories(db, who.owner), 500)
    expect(note.length).toBeLessThanOrEqual(500)
    expect(note).toContain("memory number 19")
    expect(note).not.toContain("memory number 0 ")
    expect(note).toMatch(/\(\d+ more not shown\)$/)
  })
})

describe("tool cache", () => {
  it("serves repeat requests from MongoDB until the TTL passes", async () => {
    let upstream = 0
    const load = async () => ({ forecast: ++upstream })
    const key = cacheKey("weather", { city: " Bengaluru ", days: 3 })
    expect(key).toBe(cacheKey("weather", { days: 3, city: "bengaluru" })) // normalised
    const t = Date.UTC(2026, 0, 1)
    expect(await cached(db, key, 60_000, load, t)).toEqual({ forecast: 1 })
    await new Promise((r) => setTimeout(r, 50)) // the write is fire-and-forget
    expect(await cached(db, key, 60_000, load, t + 30_000)).toEqual({ forecast: 1 })
    expect(await cached(db, key, 60_000, load, t + 61_000)).toEqual({ forecast: 2 })
    expect(upstream).toBe(2)
  })
})

describe("indexes", () => {
  it("expires sessions, chats, runs and rate limits with TTL indexes", async () => {
    const c = collections(db)
    for (const col of [c.sessions, c.chats, c.runs, c.rateLimits, c.toolCache]) {
      const ttl = (await col.indexes()).find((i) => i.key.expiresAt === 1)
      expect(ttl?.expireAfterSeconds, col.collectionName).toBe(0)
    }
  })
})

describe("connecting to the database", () => {
  it("doesn't keep a failed connection attempt: the next request tries again", async () => {
    const { getDb } = await import("./mongo")
    const before = process.env.MONGODB_URI
    process.env.MONGODB_URI = "mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=200&connectTimeoutMS=200"
    const g = globalThis as unknown as { __vaaniMongo?: Promise<unknown>; __vaaniIndexes?: Promise<unknown> }
    const saved = { client: g.__vaaniMongo, indexes: g.__vaaniIndexes }
    g.__vaaniMongo = undefined
    g.__vaaniIndexes = undefined
    try {
      await expect(getDb()).rejects.toThrow()
      expect(g.__vaaniMongo).toBeUndefined()
    } finally {
      process.env.MONGODB_URI = before
      g.__vaaniMongo = saved.client
      g.__vaaniIndexes = saved.indexes
    }
  }, 20_000)
})


describe("one turn at a time per chat", () => {
  const u = (id: string, text: string) => ({ id, role: "user" as const, parts: [{ type: "text" as const, text }] })

  it("a new message waits for the turn before it, then reads what it saved", async () => {
    const s = await createSession(db, "UTC")
    expect(await claimTurn(db, { sessionId: s._id, chatId: "chat_lease1", turnId: "t1", mode: "demo", title: "hi" })).toBe("claimed")
    await saveTurn(db, { sessionId: s._id, chatId: "chat_lease1", turnId: "t1", messages: [u("u1", "hi")], done: false })
    // The first turn finishes 300 ms later; the second waits for it.
    setTimeout(() => void saveTurn(db, { sessionId: s._id, chatId: "chat_lease1", turnId: "t1", messages: [u("u1", "hi"), { id: "a1", role: "assistant", parts: [{ type: "text", text: "Hello" }] }], done: true }), 300)
    expect(await claimTurn(db, { sessionId: s._id, chatId: "chat_lease1", turnId: "t2", mode: "demo", title: "x" }, { waitMs: 5000, pollMs: 50 })).toBe("claimed")
    expect((await getChat(db, s._id, "chat_lease1"))?.messages.map((m) => m.id)).toEqual(["u1", "a1"])
  })

  it("a turn still holding on is overtaken, and its late save is dropped", async () => {
    const s = await createSession(db, "UTC")
    await claimTurn(db, { sessionId: s._id, chatId: "chat_lease2", turnId: "old", mode: "demo", title: "hi" })
    expect(await claimTurn(db, { sessionId: s._id, chatId: "chat_lease2", turnId: "new", mode: "demo", title: "x" }, { waitMs: 100, pollMs: 20 })).toBe("overtook")
    expect(await saveTurn(db, { sessionId: s._id, chatId: "chat_lease2", turnId: "new", messages: [u("u2", "newer")], done: true })).toBe(true)
    expect(await saveTurn(db, { sessionId: s._id, chatId: "chat_lease2", turnId: "old", messages: [u("u1", "stale")], done: true })).toBe(false)
    expect((await getChat(db, s._id, "chat_lease2"))?.messages.map((m) => m.id)).toEqual(["u2"])
    // Released: the next claim is immediate.
    await releaseTurn(db, s._id, "chat_lease2", "new")
    expect(await claimTurn(db, { sessionId: s._id, chatId: "chat_lease2", turnId: "next", mode: "demo", title: "x" }, { waitMs: 0 })).toBe("claimed")
  })

  it("never takes another session's chat", async () => {
    const a = await createSession(db, "UTC")
    const b = await createSession(db, "UTC")
    await claimTurn(db, { sessionId: a._id, chatId: "chat_lease3", turnId: "t1", mode: "demo", title: "hi" })
    await releaseTurn(db, a._id, "chat_lease3", "t1")
    await expect(claimTurn(db, { sessionId: b._id, chatId: "chat_lease3", turnId: "t2", mode: "demo", title: "x" }, { waitMs: 50, pollMs: 10 })).rejects.toThrow(ChatOwnershipError)
    void saveChat
  })
})
