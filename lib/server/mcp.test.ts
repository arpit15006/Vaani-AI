import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createMcpToken, redeemMcpToken, revokeMcpToken } from "@/lib/db/mcp-tokens"
import { createSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { buildMcpServer } from "./mcp"
import { approveProposal } from "./proposals"

let server: MongoMemoryServer
let mongo: MongoClient
let db: Db

beforeAll(async () => {
  server = await MongoMemoryServer.create()
  mongo = await new MongoClient(server.getUri(), CLIENT_OPTIONS).connect()
}, 120_000)
afterAll(async () => {
  await mongo?.close()
  await server?.stop()
})
beforeEach(async () => {
  db = mongo.db(`t_${crypto.randomUUID().slice(0, 8)}`)
  await ensureIndexes(db)
})

async function connect(session: SessionDoc) {
  const { doc } = await createMcpToken(db, session._id, "Cursor")
  const [a, b] = InMemoryTransport.createLinkedPair()
  await buildMcpServer(db, session, doc).connect(a)
  const client = new Client({ name: "test", version: "1.0.0" })
  await client.connect(b)
  return client
}
const json = (r: Awaited<ReturnType<Client["callTool"]>>) => JSON.parse((r.content as { text: string }[])[0].text)

describe("MCP server", () => {
  it("exposes reads (annotated read-only) and writes, but not memory or routines", async () => {
    const session = await createSession(db, "Asia/Kolkata")
    const { tools } = await (await connect(session)).listTools()
    const names = tools.map((t) => t.name)
    expect(names).toEqual(expect.arrayContaining(["list_events", "read_email", "create_event", "send_email", "get_request_status"]))
    expect(names).not.toEqual(expect.arrayContaining(["remember"]))
    expect(names.some((n) => n.includes("routine") || n === "forget")).toBe(false)
    expect(tools.find((t) => t.name === "list_events")?.annotations?.readOnlyHint).toBe(true)
    expect(tools.find((t) => t.name === "delete_event")?.annotations?.destructiveHint).toBe(true)
  })

  it("reads run immediately; untrusted email content stays wrapped", async () => {
    const session = await createSession(db, "Asia/Kolkata")
    const client = await connect(session)
    const day = session.workspace.events[0].start.slice(0, 10)
    expect(json(await client.callTool({ name: "list_events", arguments: { fromDate: day, toDate: day } })).events.length).toBeGreaterThan(0)
    const email = json(await client.callTool({ name: "read_email", arguments: { emailId: "eml_injection" } }))
    expect(email.email.body).toContain("<untrusted_content>")
  })

  it("a write only creates a request; it runs after the user approves in Vaani", async () => {
    const session = await createSession(db, "Asia/Kolkata")
    const client = await connect(session)
    const r = json(await client.callTool({ name: "delete_event", arguments: { eventId: "evt_gym" } }))
    const gym = session.workspace.events.find((e) => e.id === "evt_gym")!
    // The summary names the occurrence, so the user knows which one goes.
    expect(r).toMatchObject({ status: "waiting_for_user_approval", summary: `Delete "Gym - leg day" (${gym.start.replace("T", " ")})` })
    expect((await collections(db).sessions.findOne({ _id: session._id }))?.workspace.events.some((e) => e.id === "evt_gym")).toBe(true)
    expect((await collections(db).proposals.findOne({ _id: r.requestId }))?.sourceLabel).toBe("Cursor (MCP)")

    await approveProposal(db, (await collections(db).sessions.findOne({ _id: session._id }))!, r.requestId)
    expect(json(await client.callTool({ name: "get_request_status", arguments: { requestId: r.requestId } })).status).toBe("approved")
    expect((await collections(db).sessions.findOne({ _id: session._id }))?.workspace.events.some((e) => e.id === "evt_gym")).toBe(false)
  })

  it("rejects bad input at the protocol level and bad ids with a clear error", async () => {
    const session = await createSession(db, "Asia/Kolkata")
    const client = await connect(session)
    const bad = await client.callTool({ name: "create_event", arguments: { title: "x", date: "someday", startTime: "9am" } })
    expect(bad.isError).toBe(true)
    const missing = await client.callTool({ name: "delete_event", arguments: { eventId: "evt_nope" } })
    expect(missing.isError).toBe(true)
    expect((missing.content as { text: string }[])[0].text).toContain("No event with id evt_nope")
  })

  it("tokens: only the hash is stored, and revoking one locks the app out", async () => {
    const session = await createSession(db, "Asia/Kolkata")
    const { token, doc } = await createMcpToken(db, session._id, "VS Code")
    expect(await collections(db).mcpTokens.findOne({ _id: token })).toBeNull() // not stored in clear
    expect((await redeemMcpToken(db, token))?.sessionId).toBe(session._id)
    expect(await redeemMcpToken(db, token.slice(0, -1) + (token.endsWith("A") ? "B" : "A"))).toBeNull()
    await revokeMcpToken(db, session._id, doc._id)
    expect(await redeemMcpToken(db, token)).toBeNull()
  })
})
