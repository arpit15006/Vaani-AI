// Reminders for a place: names matched however they're said, a reminder kept until the phone arms
// it, and the model told plainly when there's no phone or the place isn't saved yet.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { selectToolsForText } from "@/lib/agent/router"
import { createTools } from "@/lib/agent/tools"
import { DemoWorkspace, seedDemoState } from "@/lib/workspace/demo"
import { agentContext } from "./agent-context"
import { activePlaceReminders, addPlaceReminder, MAX_PLACE_REMINDERS, placeKey, setPlaceReminder, setPlaces } from "./places"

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
const pairPhone = () => collections(db).deviceTokens.insertOne({ _id: "dev1", sessionId: me._id, name: "iPhone", prefix: "abcd", createdAt: new Date(), expiresAt: new Date(Date.now() + 864e5) })

describe("the same place, however it's said", () => {
  it.each([
    ["Home", "home"],
    ["my home", "home"],
    ["Ghar", "home"],
    ["the house", "home"],
    ["Office", "office"],
    ["work", "office"],
    ["Daftar", "office"],
    ["  Mom's   place ", "moms place"],
    ["घर", "home"],
  ])("%s", (name, key) => expect(placeKey(name)).toBe(key))
})

describe("a reminder for a place", () => {
  it("no iPhone paired: kept, and the model is told the app is what reminds", async () => {
    const r = await addPlaceReminder(db, me, { place: "Home", text: "Buy milk" })
    expect(r).toMatchObject({ phone: false, known: false, reminder: { key: "home", on: "arrive", status: "waiting" } })
    const tools = createTools(new DemoWorkspace(seedDemoState("Asia/Kolkata"), "Asia/Kolkata"), agentContext(db, me).deps)
    const out = (await tools.remind_at_place.execute!({ place: "Home", text: "Buy milk", on: "arrive" }, { toolCallId: "t", messages: [], context: {} } as never)) as { note?: string }
    expect(out.note).toMatch(/none is paired/)
  })

  it("a place the phone hasn't saved: said, with the ones it has; a saved one (by another name) is known", async () => {
    await pairPhone()
    await setPlaces(db, me._id, ["Home", " Work ", "Home", ""])
    expect((await collections(db).sessions.findOne({ _id: me._id }))!.places).toEqual(["Home", "Work"])
    expect(await addPlaceReminder(db, me, { place: "the gym", text: "Bring the towel back" })).toMatchObject({ phone: true, known: false, places: ["Home", "Work"] })
    expect(await addPlaceReminder(db, me, { place: "my office", text: "Call the bank", on: "leave" })).toMatchObject({ known: true, reminder: { on: "leave" } })
    const tools = createTools(new DemoWorkspace(seedDemoState("Asia/Kolkata"), "Asia/Kolkata"), agentContext(db, me).deps)
    const out = (await tools.remind_at_place.execute!({ place: "Gym", text: "Stretch", on: "arrive" }, { toolCallId: "t", messages: [], context: {} } as never)) as { note?: string }
    expect(out.note).toBe(`"Gym" isn't saved in the iPhone app yet (saved: Home, Work). Tell the user to stand there and save it in the app's Settings › Places; the reminder starts then.`)
  })

  it("armed by the phone, then shown (done) or cancelled; never back again, and never another user's", async () => {
    const { reminder } = await addPlaceReminder(db, me, { place: "Home", text: "Buy milk" })
    expect(await setPlaceReminder(db, "someone-else", reminder._id, "cancelled")).toBeNull()
    expect((await setPlaceReminder(db, me._id, reminder._id, "armed"))!.status).toBe("armed")
    expect((await setPlaceReminder(db, me._id, reminder._id, "done"))!.status).toBe("done")
    expect(await setPlaceReminder(db, me._id, reminder._id, "armed")).toBeNull()
    expect(await activePlaceReminders(db, me._id)).toEqual([])
  })

  it("a cap on how many wait (iOS arms twenty places at most)", async () => {
    for (let i = 0; i < MAX_PLACE_REMINDERS; i++) await addPlaceReminder(db, me, { place: "Home", text: `Thing ${i}` })
    await expect(addPlaceReminder(db, me, { place: "Home", text: "One more" })).rejects.toThrow(/a lot of place reminders/)
  })
})

describe("asking for one", () => {
  it("is routed for a place, not a time", () => {
    const all = ["create_event", "remind_at_place", "list_place_reminders", "cancel_place_reminder"]
    for (const text of ["Remind me to buy milk when I get home", "When I reach the office remind me to call the bank", "Jab office pahunchu tab yaad dilana", "जब मैं घर पहुंचूं तो याद दिलाना", "Remind me when I leave work to pick up the parcel"]) expect(selectToolsForText(text, all), text).toContain("remind_at_place")
    expect(selectToolsForText("Remind me at 5 pm to call mom", all)).not.toContain("remind_at_place")
  })
})
