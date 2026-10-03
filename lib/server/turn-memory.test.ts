import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, ensureIndexes } from "@/lib/db/mongo"
import { compact, recallHistory, saveLookups, turnKey } from "./turn-memory"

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

const MIN = 60_000
const user = "Remind Utkarsh about the meeting"
const answer = "How would you like me to reach Utkarsh: by email, WhatsApp, or both?"
const contact = { id: "c1", tool: "find_contact", input: { name: "Utkarsh" }, output: { matches: [{ name: "Utkarsh", email: "utkarsh@example.com" }], next: "Use it" }, at: 0 }
const events = { id: "c2", tool: "list_events", input: { fromDate: "2026-10-04" }, output: { events: [{ id: "e1", title: "Meeting with Utkarsh" }] }, at: 0 }

describe("look-ups carried to the next turn", () => {
  it("finds a turn again however its words were spaced or punctuated", () => {
    expect(turnKey("s", "chat", user, answer)).toBe(turnKey("s", "chat", `  ${user}.`, "How would you like me to reach Utkarsh — by email, WhatsApp, or both ?"))
    expect(turnKey("s", "chat", user, answer)).not.toBe(turnKey("s", "talk", user, answer))
    expect(turnKey("s", "chat", user, answer)).not.toBe(turnKey("other", "chat", user, answer))
  })

  it("puts them back between what the user said and the answer, with their age", async () => {
    const t0 = Date.now()
    await saveLookups(db, "s", "chat", user, answer, [{ ...contact, at: t0 }, { ...events, at: t0 }], t0)
    const { messages, tools } = await recallHistory(db, "s", "chat", [{ role: "user", text: user }, { role: "assistant", text: answer }], t0 + 3 * MIN)
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "tool", "assistant"])
    expect(JSON.stringify(messages[2])).toContain("utkarsh@example.com")
    expect(JSON.stringify(messages[2])).toContain('"lookedUpMinutesAgo":3')
    // The instruction meant for the turn it came from is gone.
    expect(JSON.stringify(messages[2])).not.toContain("Use it")
    expect([...tools].sort()).toEqual(["find_contact", "list_events"])
  })

  it("drops the calendar once it's stale, keeps the contact", async () => {
    const t0 = Date.now()
    await saveLookups(db, "s", "chat", user, answer, [{ ...contact, at: t0 }, { ...events, at: t0 }], t0)
    const { messages } = await recallHistory(db, "s", "chat", [{ role: "user", text: user }, { role: "assistant", text: answer }], t0 + 30 * MIN)
    expect(JSON.stringify(messages)).toContain("utkarsh@example.com")
    expect(JSON.stringify(messages)).not.toContain("Meeting with Utkarsh")
  })

  it("a conversation it never saw stays plain text", async () => {
    const { messages, tools } = await recallHistory(db, "s", "chat", [{ role: "user", text: "Hi" }, { role: "assistant", text: "Hello!" }])
    expect(messages).toEqual([{ role: "user", content: "Hi" }, { role: "assistant", content: "Hello!" }])
    expect(tools.size).toBe(0)
  })

  it("never keeps changes, only look-ups", async () => {
    const t0 = Date.now()
    await saveLookups(db, "s", "chat", user, answer, [{ id: "w", tool: "send_email", input: {}, output: { status: "waiting_for_user_approval" }, at: t0 }], t0)
    const { messages } = await recallHistory(db, "s", "chat", [{ role: "user", text: user }, { role: "assistant", text: answer }], t0)
    expect(messages).toHaveLength(2)
  })

  it("keeps a big result small", () => {
    const big = { events: Array.from({ length: 200 }, (_, i) => ({ id: `e${i}`, title: `Event number ${i}`, attendees: ["a@example.com", "b@example.com"] })) }
    expect(JSON.stringify(compact("list_events", big)).length).toBeLessThanOrEqual(1700)
  })
})
