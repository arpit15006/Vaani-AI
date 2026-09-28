import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, ensureIndexes } from "@/lib/db/mongo"
import { cachedContacts, CONTACTS_FRESH_MS, forgetContacts, listAliases } from "@/lib/db/people"
import { createSession } from "@/lib/db/sessions"
import { buildDirectory } from "@/lib/people/directory"
import type { VaaniUIMessage } from "@/lib/agent/types"
import { DemoWorkspace, seedDemoState } from "@/lib/workspace/demo"
import { approvedRecipients, learnSpellings } from "./people"

let server: MongoMemoryServer
let client: MongoClient
let db: Db
beforeAll(async () => {
  server = await MongoMemoryServer.create()
  client = await new MongoClient(server.getUri(), CLIENT_OPTIONS).connect()
  db = client.db("t_people")
  await ensureIndexes(db)
}, 120_000)
afterAll(async () => {
  await client?.close()
  await server?.stop()
})

const priya = { name: "Priya", email: "p@x.example", source: "contacts" as const }

describe("contacts cache", () => {
  it("serves the cache while fresh, refreshes when stale, keeps the old copy if a refresh fails", async () => {
    const t0 = new Date("2026-09-28T10:00:00Z")
    let calls = 0
    const fetchOk = async () => (calls++, [priya])
    expect(await cachedContacts(db, "google:1", fetchOk, t0)).toEqual([priya])
    expect(await cachedContacts(db, "google:1", fetchOk, new Date(t0.getTime() + 1000))).toEqual([priya])
    expect(calls).toBe(1)
    const later = new Date(t0.getTime() + CONTACTS_FRESH_MS + 1)
    expect(await cachedContacts(db, "google:1", async () => { throw new Error("Google down") }, later)).toEqual([priya])
    await forgetContacts(db, "google:1")
    expect(await cachedContacts(db, "google:1", async () => [], later)).toEqual([])
  })
})

describe("learning misheard names", () => {
  const sent = (to: string, state = "output-available") =>
    ({ id: "a", role: "assistant", parts: [{ type: "tool-send_email", toolCallId: "c", state, input: { to, subject: "Hi", body: "Hi" }, output: {} }] }) as unknown as VaaniUIMessage

  it("learns 'Uttarj' -> Utkarsh only after an approved email to Utkarsh", async () => {
    const session = await createSession(db, "UTC")
    const dir = buildDirectory({ contacts: [{ name: "Utkarsh", email: "u@x.example", source: "other" }, priya] })
    expect(approvedRecipients(sent("u@x.example, p@x.example"))).toEqual(["u@x.example", "p@x.example"])

    // Rejected (never ran): nothing learned.
    expect(await learnSpellings(db, session, "Mail Uttarj the plan", dir, [sent("u@x.example", "output-denied")])).toBe(0)
    // Sent to someone else: nothing learned.
    expect(await learnSpellings(db, session, "Mail Uttarj the plan", dir, [sent("p@x.example")])).toBe(0)
    expect(await learnSpellings(db, session, "Mail Uttarj the plan", dir, [sent("u@x.example")])).toBe(1)
    const owner = `session:${session._id}`
    expect(await listAliases(db, owner)).toEqual([{ heard: "uttarj", name: "Utkarsh", email: "u@x.example" }])
  })
})

describe("demo contacts", () => {
  it("come from the sandbox inbox, sent mail and attendees", async () => {
    const contacts = await new DemoWorkspace(seedDemoState("Asia/Kolkata"), "Asia/Kolkata").listContacts()
    expect(contacts).toEqual(expect.arrayContaining([{ name: "Priya Sharma", email: "priya@acme.example", source: "inbox" }]))
    expect(contacts.some((c) => c.source === "calendar")).toBe(true)
  })
})
