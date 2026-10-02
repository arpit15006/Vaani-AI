import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { wordTimings } from "@/lib/tts/elevenlabs"

const quota = { used: 0, limit: 10_000, resetsAt: null, tier: "free" }
const synth = vi.fn(async (text: string) => ({ mp3: Buffer.from(`mp3:${text}`), words: [{ t: 0, i: 0, n: text.split(" ")[0].length }], duration: 1.2 }))
vi.mock("@/lib/tts/elevenlabs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tts/elevenlabs")>()),
  elevenConfigured: () => true,
  subscription: vi.fn(async () => ({ ...quota })),
  voices: vi.fn(async () => [{ id: "EXAVITQu4vr4xnSDxMaL", name: "Sarah", style: "", gender: "female", accent: "american", preview: null }]),
  synthesize: (text: string) => synth(text),
}))

const { speakRealistic, ttsStatus } = await import("./tts")
const { ElevenError } = await import("@/lib/tts/elevenlabs")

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
  quota.used = 0
  synth.mockClear()
})

const owner = async () => ({ ...(await createSession(db, "Asia/Kolkata")), google: { sub: "1", email: "a@b.com" } }) as unknown as SessionDoc
const visitor = () => createSession(db, "Asia/Kolkata")

describe("word timings", () => {
  it("places each word on the text as sent", () => {
    const text = "Good morning, Arpit."
    const chars = [..."Good morning, Arpit."]
    const starts = chars.map((_, i) => i * 0.1)
    expect(wordTimings(text, chars, starts)).toEqual([
      { t: 0, i: 0, n: 4 },
      { t: 0.5, i: 5, n: 8 },
      { t: 1.4000000000000001, i: 14, n: 6 },
    ])
  })
})

describe("the realistic voice", () => {
  it("makes a sentence once, then serves it from the cache for free", async () => {
    const s = await owner()
    const a = await speakRealistic(db, s, { text: "Is this a good time for your briefing?", purpose: "call" })
    const b = await speakRealistic(db, s, { text: "Is this a good time for your briefing?", purpose: "call" })
    expect(a.cached).toBe(false)
    expect(b.cached).toBe(true)
    expect(Buffer.from(b.audio, "base64").toString()).toBe("mp3:Is this a good time for your briefing?")
    expect(synth).toHaveBeenCalledTimes(1)
  })

  it("keeps a reserve for calls: chat stops first, calls go on until the credits run out", async () => {
    const s = await owner()
    quota.used = 8_500 // 15% left
    await expect(speakRealistic(db, s, { text: "A chat reply.", purpose: "chat" })).rejects.toThrow("Saving the rest")
    await expect(speakRealistic(db, s, { text: "Good morning.", purpose: "call" })).resolves.toMatchObject({ cached: false })
    quota.used = 10_000
    await db.collection("tool_cache").deleteMany({})
    await expect(speakRealistic(db, s, { text: "Good evening.", purpose: "call" })).rejects.toThrow("used up")
  })

  it("never gives the demo workspace the realistic voice, not even from the cache", async () => {
    const s = await owner()
    await speakRealistic(db, s, { text: "Hello there.", purpose: "chat" })
    const v = await visitor()
    await expect(speakRealistic(db, v, { text: "Hello there.", purpose: "chat" })).rejects.toThrow("connected Google accounts")
    await expect(speakRealistic(db, v, { text: "Good morning.", purpose: "call" })).rejects.toThrow("connected Google accounts")
    const st = await ttsStatus(db, v)
    expect(st).toMatchObject({ available: false, voices: [] })
    expect(synth).toHaveBeenCalledTimes(1)
  })

  it("stops asking ElevenLabs for a while after a refusal that won't change", async () => {
    const s = await owner()
    synth.mockRejectedValueOnce(new ElevenError("Free users cannot use library voices via the API.", 402, true))
    await expect(speakRealistic(db, s, { text: "First try.", purpose: "call" })).rejects.toThrow("library voices")
    await expect(speakRealistic(db, s, { text: "Second try.", purpose: "call" })).rejects.toThrow("unavailable")
    expect(synth).toHaveBeenCalledTimes(1)
    expect((await ttsStatus(db, s)).available).toBe(false)
  })

  it("refuses empty and very long text without spending anything", async () => {
    const s = await owner()
    await expect(speakRealistic(db, s, { text: "   ", purpose: "chat" })).rejects.toThrow("Nothing to say")
    await expect(speakRealistic(db, s, { text: "x".repeat(501), purpose: "chat" })).rejects.toThrow("too long")
    expect(synth).not.toHaveBeenCalled()
  })

  it("tells the pickers what's available", async () => {
    const st = await ttsStatus(db, await owner())
    expect(st).toMatchObject({ available: true, forCalls: true, forChat: true, credits: { limit: 10_000 }, attribution: "Voice by ElevenLabs" })
    expect(st.voices[0].name).toBe("Sarah")
  })
})

describe("long lines and the shared daily cap", () => {
  it("a call's long line is made sentence by sentence and joined, with words in their place", async () => {
    const me = await owner()
    const sentence = "Priya opened my link and suggested moving the design review to tomorrow at four in the afternoon."
    const text = Array.from({ length: 7 }, () => sentence).join(" ") + " Shall I move it and let her know?"
    expect(text.length).toBeGreaterThan(500)
    const out = await speakRealistic(db, me, { text, purpose: "call" })
    expect(out.duration).toBeGreaterThan(1.2)
    const firstWords = out.words.map((w) => text.slice(w.i, w.i + w.n))
    expect(firstWords.every((w) => w.length > 0 && text.includes(w))).toBe(true)
    // The same sentence is made once, then served from the cache.
    expect(new Set(synth.mock.calls.map((c) => c[0])).size).toBe(synth.mock.calls.length)
    // Chat still refuses a long line.
    await expect(speakRealistic(db, me, { text, purpose: "chat" })).rejects.toThrow("too long")
  })

  it("stops for everyone once today's characters are spent", async () => {
    const { GLOBAL_DAILY_CHARS } = await import("./tts")
    const me = await owner()
    const now = new Date("2026-10-01T10:00:00Z")
    await db.collection("rate_limits").insertOne({ _id: `tts-chars:all:${Math.floor(now.getTime() / 86_400_000)}` as never, count: GLOBAL_DAILY_CHARS - 5, expiresAt: new Date(now.getTime() + 86_400_000) })
    await expect(speakRealistic(db, me, { text: "A sentence that is long enough.", purpose: "call", now })).rejects.toThrow("enough for today")
    expect(synth).not.toHaveBeenCalled()
  })
})
