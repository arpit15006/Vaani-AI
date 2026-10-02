import { execFileSync } from "node:child_process"
import { createECDH, randomBytes } from "node:crypto"
import { mkdtempSync, readFileSync } from "node:fs"
import { createServer, Agent, type Server } from "node:https"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import webpush from "web-push"
// @ts-expect-error: no types; http_ece ships with web-push and implements RFC 8188
import ece from "http_ece"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import { createWebPushSender, parseSubscription, runProactivePass, saveSubscription, type PushPayload, type Sender } from "./push"

// The briefing looks up weather; keep tests offline.
vi.mock("@/lib/weather", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/weather")>()),
  getWeather: vi.fn(async () => {
    throw new Error("offline")
  }),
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
})
beforeEach(async () => {
  db = client.db(`t_${crypto.randomUUID().slice(0, 8)}`)
  await ensureIndexes(db)
})

const SUB = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: "BPk", auth: "xyz" } }
const at = (iso: string) => new Date(iso)
const NOW = at("2026-09-25T03:00:00Z") // 08:30 in India; the demo has "Daily standup" at 10:00

function recorder(result: "ok" | "gone" = "ok") {
  const sent: PushPayload[] = []
  const send: Sender = async (_sub, payload) => {
    sent.push(payload)
    return result
  }
  return { sent, send }
}

async function subscribed(lang: "en" | "hi" = "en") {
  const session = await createSession(db, "Asia/Kolkata", NOW)
  await saveSubscription(db, session, SUB, { timeZone: "Asia/Kolkata", lang }, NOW)
  return session
}

describe("parseSubscription", () => {
  it("accepts real push services only (no SSRF to arbitrary hosts)", () => {
    expect(parseSubscription(SUB)).toEqual(SUB)
    expect(parseSubscription({ ...SUB, endpoint: "https://web.push.apple.com/QGx" })).not.toBeNull()
    expect(parseSubscription({ ...SUB, endpoint: "https://updates.push.services.mozilla.com/wpush/v2/x" })).not.toBeNull()
    for (const endpoint of ["http://fcm.googleapis.com/x", "https://169.254.169.254/latest", "https://localhost/x", "https://fcm.googleapis.com.evil.com/x", "not a url"]) {
      expect(parseSubscription({ ...SUB, endpoint })).toBeNull()
    }
    expect(parseSubscription({ endpoint: SUB.endpoint })).toBeNull()
    expect(parseSubscription(null)).toBeNull()
  })
})

describe("runProactivePass", () => {
  it("reminds about an upcoming meeting exactly once, even when cron runs overlap", async () => {
    await subscribed()
    const { sent, send } = recorder()
    const first = await runProactivePass(db, send, at("2026-09-25T04:15:00Z")) // 09:45 local
    expect(first.reminders).toBe(1)
    expect(sent[0]).toMatchObject({ title: "Daily standup", tag: expect.any(String) })
    expect(sent[0].body).toMatch(/^In 15 min, at 10:00/)
    await runProactivePass(db, send, at("2026-09-25T04:20:00Z"))
    await Promise.all([runProactivePass(db, send, at("2026-09-25T04:25:00Z")), runProactivePass(db, send, at("2026-09-25T04:25:00Z"))])
    expect(sent.filter((p) => p.title === "Daily standup")).toHaveLength(1)
  })

  it("speaks Hinglish to Hinglish users", async () => {
    await subscribed("hi")
    const { sent, send } = recorder()
    await runProactivePass(db, send, at("2026-09-25T04:15:00Z"))
    expect(sent[0].body).toMatch(/^15 minute mein, 10:00 baje/)
  })

  it("sends the morning briefing once, between 8 and 8:45 local", async () => {
    await subscribed()
    const { sent, send } = recorder()
    await runProactivePass(db, send, at("2026-09-25T02:00:00Z")) // 07:30: too early
    expect(sent).toHaveLength(0)
    const stats = await runProactivePass(db, send, NOW) // 08:30
    expect(stats.briefings).toBe(1)
    expect(sent[0]).toMatchObject({ title: "Good morning, Aarav!", url: "/chat?briefing=1", tag: "briefing" })
    expect(sent[0].body).toContain("Next: Daily standup at 10:00.")
    await runProactivePass(db, send, at("2026-09-25T03:10:00Z"))
    expect(sent.filter((p) => p.tag === "briefing")).toHaveLength(1)
  })

  it("drops subscriptions the browser revoked, and those of expired sessions", async () => {
    await subscribed()
    const { send } = recorder("gone")
    const stats = await runProactivePass(db, send, at("2026-09-25T04:15:00Z"))
    expect(stats.removed).toBe(1)
    expect(await collections(db).pushSubs.countDocuments()).toBe(0)

    const s = await subscribed()
    await collections(db).sessions.deleteOne({ _id: s._id })
    expect((await runProactivePass(db, recorder().send, NOW)).removed).toBe(1)
    expect(await collections(db).pushSubs.countDocuments()).toBe(0)
  })

  it("keeps going when one subscription fails", async () => {
    await subscribed()
    const s2 = await createSession(db, "Asia/Kolkata", NOW)
    await saveSubscription(db, s2, { ...SUB, endpoint: SUB.endpoint + "2" }, { timeZone: "Asia/Kolkata", lang: "en" }, NOW)
    let calls = 0
    const flaky: Sender = async () => {
      if (calls++ === 0) throw new Error("push service down")
      return "ok"
    }
    const stats = await runProactivePass(db, flaky, at("2026-09-25T04:15:00Z"))
    expect(stats).toMatchObject({ subscriptions: 2, errors: 1, reminders: 1 })
  })
})

describe("passes cut short by the deadline", () => {
  it("the subscriptions that waited longest go first, so nobody is starved", async () => {
    const a = await subscribed()
    const b = await createSession(db, "Asia/Kolkata", NOW)
    await saveSubscription(db, b, { ...SUB, endpoint: SUB.endpoint + "b" }, { timeZone: "Asia/Kolkata", lang: "en" }, NOW)
    const send: Sender = async () => {
      await new Promise((r) => setTimeout(r, 40))
      return "ok"
    }
    // A pass with time for only one (the first send outlasts the deadline), twice: each subscription gets its turn.
    await runProactivePass(db, send, at("2026-09-25T04:15:00Z"), { deadline: Date.now() + 10 })
    expect((await collections(db).pushSubs.find({ processedAt: { $exists: true } }).toArray()).length).toBe(1)
    await runProactivePass(db, send, at("2026-09-25T04:16:00Z"), { deadline: Date.now() + 10 })
    const after = await collections(db).pushSubs.find({}).toArray()
    expect(new Set(after.map((x) => x.processedAt?.toISOString())).size).toBe(2)
    // The pass with no time left does nothing.
    const none = await runProactivePass(db, send, at("2026-09-25T04:17:00Z"), { deadline: Date.now() - 1 })
    expect(none.subscriptions).toBe(0)
    void a
  })
})

describe("createWebPushSender", () => {
  let https: Server
  let port = 0
  let status = 201
  const received: { headers: Record<string, string | string[] | undefined>; body: Buffer }[] = []

  beforeAll(async () => {
    // A local stand-in for FCM/Mozilla/Apple push, with a throwaway self-signed certificate.
    const dir = mkdtempSync(join(tmpdir(), "vaani-push-"))
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=localhost", "-days", "1", "-keyout", join(dir, "k.pem"), "-out", join(dir, "c.pem")], { stdio: "ignore" })
    https = createServer({ key: readFileSync(join(dir, "k.pem")), cert: readFileSync(join(dir, "c.pem")) }, (req, res) => {
      const chunks: Buffer[] = []
      req.on("data", (c) => chunks.push(c))
      req.on("end", () => {
        received.push({ headers: req.headers, body: Buffer.concat(chunks) })
        res.statusCode = status
        res.end()
      })
    })
    await new Promise<void>((r) => https.listen(0, "127.0.0.1", r))
    port = (https.address() as { port: number }).port
    const vapid = webpush.generateVAPIDKeys()
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", vapid.publicKey)
    vi.stubEnv("VAPID_PRIVATE_KEY", vapid.privateKey)
  })
  afterAll(() => {
    https?.close()
    vi.unstubAllEnvs()
  })

  it("delivers an encrypted payload only the browser can read, signed with VAPID", async () => {
    const browser = createECDH("prime256v1")
    browser.generateKeys()
    const auth = randomBytes(16)
    const subscription = { endpoint: `https://127.0.0.1:${port}/push/abc`, keys: { p256dh: browser.getPublicKey("base64url"), auth: auth.toString("base64url") } }
    const send = createWebPushSender({ agent: new Agent({ rejectUnauthorized: false }) })

    expect(await send(subscription, { title: "Daily standup", body: "In 10 min", url: "/chat" })).toBe("ok")
    const req = received.at(-1)!
    expect(req.headers["content-encoding"]).toBe("aes128gcm")
    expect(req.headers.authorization).toMatch(/^vapid t=.+, k=/)
    expect(req.body.toString()).not.toContain("standup") // encrypted on the wire
    const plain = ece.decrypt(req.body, { version: "aes128gcm", privateKey: browser, authSecret: auth.toString("base64url") })
    expect(JSON.parse(plain.toString())).toEqual({ title: "Daily standup", body: "In 10 min", url: "/chat" })

    status = 410
    expect(await send(subscription, { title: "x", body: "y" })).toBe("gone")
    status = 500
    await expect(send(subscription, { title: "x", body: "y" })).rejects.toThrow()
  })
})
