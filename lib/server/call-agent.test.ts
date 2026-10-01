import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { scriptedStreamModel } from "@/lib/test/mock-model"
import { addMinutes, nowLocal } from "@/lib/time"
import { callAgentTurn, confirmOnCall, type CallAgentEvent, modeInstructions } from "./call-agent"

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

const TZ = "Asia/Kolkata"
const tomorrow = () => addMinutes(nowLocal(TZ), 24 * 60).slice(0, 10)

async function run(session: SessionDoc, text: string, model: ReturnType<typeof scriptedStreamModel>["model"], extra: Partial<Parameters<typeof callAgentTurn>[2]> = {}) {
  const events: CallAgentEvent[] = []
  for await (const e of callAgentTurn(db, session, { text, history: [], timeZone: TZ, model, ...extra })) events.push(e)
  return events
}

describe("the live agent on the call", () => {
  it("looks things up, announces the look-up, and answers sentence by sentence", async () => {
    const session = await createSession(db, TZ)
    const { model } = scriptedStreamModel([
      { toolCalls: [{ name: "list_events", input: { fromDate: tomorrow(), toDate: tomorrow() } }] },
      { text: "Tomorrow you have two meetings. The first is at 10 AM." },
    ])
    const events = await run(session, "What's on tomorrow?", model)
    expect(events[0]).toEqual({ type: "working", label: "Checking your calendar." })
    expect(events.filter((e) => e.type === "say").map((e) => (e as { text: string }).text)).toEqual(["Tomorrow you have two meetings.", "The first is at 10 AM."])
    expect(events.at(-1)).toMatchObject({ type: "done", via: "model" })
  })

  it("never makes a change until they say yes, then makes it", async () => {
    const session = await createSession(db, TZ)
    const standup = session.workspace.events.find((e) => e.title === "Daily standup")!
    const { model } = scriptedStreamModel([
      { toolCalls: [{ name: "update_event", input: { eventId: standup.id, newDate: tomorrow(), newStartTime: "11:00" } }] },
      { text: "I'll move your standup to 11 AM tomorrow. Shall I go ahead?" },
    ])
    const events = await run(session, "Move standup to 11 tomorrow", model)
    const confirm = events.find((e) => e.type === "confirm") as Extract<CallAgentEvent, { type: "confirm" }>
    expect(confirm.ids).toHaveLength(1)
    // Nothing moved yet.
    let now = await collections(db).sessions.findOne({ _id: session._id })
    expect(now!.workspace.events.find((e) => e.id === standup.id)!.start).toBe(standup.start)

    const yes = await confirmOnCall(db, now!, confirm.ids, true)
    expect(yes.say).toBe("Done.")
    now = await collections(db).sessions.findOne({ _id: session._id })
    expect(now!.workspace.events.find((e) => e.id === standup.id)!.start).toBe(`${tomorrow()}T11:00`)
  })

  it("asks plainly when the model forgot to", async () => {
    const session = await createSession(db, TZ)
    const { model } = scriptedStreamModel([
      { toolCalls: [{ name: "send_email", input: { to: "priya@acme.example", subject: "Re: Onboarding", body: "I'll send it by noon." } }] },
      { text: "Drafted it." },
    ])
    const events = await run(session, "Tell Priya I'll send it by noon", model)
    const said = events.filter((e) => e.type === "say").map((e) => (e as { text: string }).text)
    expect(said.at(-1)).toBe("Shall I go ahead?")
    expect(events.some((e) => e.type === "confirm")).toBe(true)
  })

  it("a no withdraws the change", async () => {
    const session = await createSession(db, TZ)
    const { model } = scriptedStreamModel([
      { toolCalls: [{ name: "send_email", input: { to: "priya@acme.example", subject: "Hi", body: "Hello" } }] },
      { text: "I'll email Priya saying hello. Shall I go ahead?" },
    ])
    const confirm = (await run(session, "Email Priya hello", model)).find((e) => e.type === "confirm") as Extract<CallAgentEvent, { type: "confirm" }>
    const no = await confirmOnCall(db, session, confirm.ids, false)
    expect(no.say).toBe("Okay, I won't.")
    expect((await collections(db).proposals.findOne({ _id: confirm.ids[0] }))!.status).toBe("rejected")
  })

  it("saying something else instead of yes withdraws the pending change and tells the model", async () => {
    const session = await createSession(db, TZ)
    const first = scriptedStreamModel([
      { toolCalls: [{ name: "send_email", input: { to: "priya@acme.example", subject: "Hi", body: "Hello" } }] },
      { text: "I'll email Priya. Shall I go ahead?" },
    ])
    const confirm = (await run(session, "Email Priya hello", first.model)).find((e) => e.type === "confirm") as Extract<CallAgentEvent, { type: "confirm" }>
    const second = scriptedStreamModel([{ text: "Sure, it's sunny today." }])
    await run(session, "Actually what's the weather", second.model, { pending: { ids: confirm.ids, summary: "email Priya" } })
    expect((await collections(db).proposals.findOne({ _id: confirm.ids[0] }))!.status).toBe("rejected")
    expect(JSON.stringify(second.prompts[0])).toContain("that change was NOT made")
  })

  it("when every model fails, answers simple things offline, and apologises for the rest", async () => {
    const session = await createSession(db, TZ)
    const failing = () => scriptedStreamModel([])
    const date = await run(session, "What's the date today?", failing().model)
    expect(date.at(-1)).toMatchObject({ type: "done", via: "offline" })
    const hard = await run(session, "Plan my whole quarter please", failing().model)
    expect((hard.find((e) => e.type === "say") as { text: string }).text).toMatch(/trouble thinking/)
  })
})

describe("where she's talking", () => {
  it("speaks on the call and in the Talk tab, writes in the chat", () => {
    expect(modeInstructions("call")).toContain("live phone call")
    expect(modeInstructions("talk")).toContain("by voice in the Vaani app")
    expect(modeInstructions("talk")).not.toContain("phone call")
    expect(modeInstructions("talk")).toContain("suggest the chat")
    expect(modeInstructions("chat")).toContain("chatting with the user by text")
    expect(modeInstructions("chat")).toContain("Approve and Cancel")
  })
})
