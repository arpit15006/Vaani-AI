import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, ensureIndexes } from "@/lib/db/mongo"
import { recordAction, scheduleEmail, transition } from "@/lib/db/actions"
import { createSession } from "@/lib/db/sessions"
import type { VaaniUIMessage } from "@/lib/agent/types"
import { annotateReversals } from "./agent-context"

let server: MongoMemoryServer
let client: MongoClient
let db: Db
beforeAll(async () => {
  server = await MongoMemoryServer.create()
  client = await new MongoClient(server.getUri(), CLIENT_OPTIONS).connect()
  db = client.db("t_ctx")
  await ensureIndexes(db)
}, 120_000)
afterAll(async () => {
  await client?.close()
  await server?.stop()
})

const toolMessage = (id: string, type: string, output: object): VaaniUIMessage =>
  ({ id, role: "assistant", parts: [{ type, toolCallId: `c_${id}`, state: "output-available", input: {}, output }] }) as unknown as VaaniUIMessage

describe("annotateReversals", () => {
  it("marks cancelled emails and undone changes in the history, and leaves the rest alone", async () => {
    const s = await createSession(db, "UTC")
    const event = s.workspace.events[0]
    const kept = await recordAction(db, { sessionId: s._id, mode: "demo", tool: "create_event", after: event })
    const undone = await recordAction(db, { sessionId: s._id, mode: "demo", tool: "delete_event", before: event })
    const email = await scheduleEmail(db, { sessionId: s._id, mode: "demo", email: { to: "me@x.test", subject: "Hi", body: "Hi" } })
    await transition(db, s._id, undone, "done", "undone")
    await transition(db, s._id, email.actionId, "scheduled", "cancelled")

    const out = await annotateReversals(db, s._id, [
      toolMessage("a", "tool-create_event", { actionId: kept }),
      toolMessage("b", "tool-delete_event", { actionId: undone }),
      toolMessage("c", "tool-send_email", { scheduled: { actionId: email.actionId } }),
    ])
    const outputs = out.map((m) => (m.parts[0] as { output: { userReversed?: string } }).output.userReversed)
    expect(outputs).toEqual([undefined, "The user undid this change; it is reversed.", "The user cancelled this email before it was sent."])
  })

  it("tells the model when an email failed to send, and why", async () => {
    const s = await createSession(db, "UTC")
    const email = await scheduleEmail(db, { sessionId: s._id, mode: "demo", email: { to: "me@x.test", subject: "Hi", body: "Hi" } })
    await transition(db, s._id, email.actionId, "scheduled", "failed", { error: "Gmail said no" })
    const [out] = await annotateReversals(db, s._id, [toolMessage("c", "tool-send_email", { scheduled: { actionId: email.actionId } })])
    expect((out.parts[0] as { output: { deliveryFailed?: string } }).output.deliveryFailed).toBe("This email was NOT sent: Gmail said no.")
  })

  it("only sees its own session's actions", async () => {
    const mine = await createSession(db, "UTC")
    const other = await createSession(db, "UTC")
    const email = await scheduleEmail(db, { sessionId: other._id, mode: "demo", email: { to: "me@x.test", subject: "Hi", body: "Hi" } })
    await transition(db, other._id, email.actionId, "scheduled", "cancelled")
    const out = await annotateReversals(db, mine._id, [toolMessage("c", "tool-send_email", { scheduled: { actionId: email.actionId } })])
    expect((out[0].parts[0] as { output: { userReversed?: string } }).output.userReversed).toBeUndefined()
  })
})

describe("the reply language on auto", () => {
  it("follows the latest message: English stays English, Hinglish stays Roman, Hindi script gets Hindi", async () => {
    const { autoLanguageNote } = await import("./agent-context")
    expect(autoLanguageNote("What's the weather on Sunday?")).toMatch(/reply in English only/)
    expect(autoLanguageNote("kal ka weather kya hai yaar")).toMatch(/Roman-script Hinglish/)
    expect(autoLanguageNote("कल मौसम कैसा है?")).toMatch(/reply in Hindi/)
  })
})
