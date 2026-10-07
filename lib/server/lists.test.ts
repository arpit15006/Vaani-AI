import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import { createSession } from "@/lib/db/sessions"
import type { SessionDoc } from "@/lib/db/schema"
import { selectToolsForText } from "@/lib/agent/router"
import { createTools } from "@/lib/agent/tools"
import { buildCallFacts } from "@/lib/calls/facts"
import { checkScript, templateScript } from "@/lib/calls/script"
import { DemoWorkspace } from "@/lib/workspace/demo"
import { agentContext } from "./agent-context"
import { addItems, checkOff, listKey, listMessage, setItem, showLists, todoDue } from "./lists"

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

describe("which list", () => {
  it.each([
    ["shopping", "shopping"],
    ["my grocery list", "shopping"],
    ["Groceries", "shopping"],
    ["sabzi", "shopping"],
    [undefined, "to-do"],
    ["todo", "to-do"],
    ["my tasks", "to-do"],
    ["Packing list", "packing"],
  ])("%s", (name, key) => expect(listKey(name)).toBe(key))
})

describe("keeping a list", () => {
  it("'milk, eggs and bread' is three things; one already on it isn't added twice", async () => {
    expect(await addItems(db, me._id, "shopping", ["milk, eggs and bread"])).toEqual({ list: "shopping", added: ["milk", "eggs", "bread"], already: [] })
    expect(await addItems(db, me._id, "groceries", ["Milk", "coffee"])).toEqual({ list: "shopping", added: ["coffee"], already: ["Milk"] })
    expect((await showLists(db, me._id, "shopping"))[0].items.map((i) => i.text)).toEqual(["milk", "eggs", "bread", "coffee"])
  })

  it("ticked off by what was said, loosely; what isn't there is said", async () => {
    await addItems(db, me._id, "shopping", ["milk", "brown bread"])
    expect(await checkOff(db, me._id, "shopping", ["got the milk", "bread", "cheese"])).toEqual({ done: ["milk", "brown bread"], notFound: ["cheese"] })
    expect((await showLists(db, me._id, "shopping"))[0].items).toEqual([])
  })

  it("every list at once, and an empty one by name", async () => {
    await addItems(db, me._id, undefined, ["Call the bank"], { due: "2026-10-08" })
    await addItems(db, me._id, "shopping", ["milk"])
    expect((await showLists(db, me._id)).map((l) => [l.label, l.items.length])).toEqual([
      ["To-do", 1],
      ["Shopping", 1],
    ])
    expect(await showLists(db, me._id, "packing")).toEqual([{ list: "packing", label: "Packing", items: [] }])
    expect(await todoDue(db, me._id, "2026-10-08")).toEqual(["Call the bank"])
    expect(await todoDue(db, me._id, "2026-10-07")).toEqual([])
  })

  it("only the user's own items can be changed", async () => {
    const { added } = await addItems(db, me._id, "shopping", ["milk"])
    const [item] = (await showLists(db, me._id, "shopping"))[0].items
    expect(added).toEqual(["milk"])
    expect(await setItem(db, "someone-else", item.id, { remove: true })).toBe(false)
    expect(await setItem(db, me._id, item.id, { done: true })).toBe(true)
  })
})

describe("sharing and asking", () => {
  it("the list as a message, and a WhatsApp link to someone with a number", async () => {
    await addItems(db, me._id, "shopping", ["milk", "eggs"])
    expect(listMessage("shopping", ["milk", "eggs"])).toBe("Shopping list:\n• milk\n• eggs")
    await collections(db).phoneContacts.insertOne({ _id: "pc_1", sessionId: me._id, name: "Mom", phone: "+919812345678", source: "manual", createdAt: new Date(), expiresAt: new Date(Date.now() + 864e5) })
    const tools = createTools(new DemoWorkspace(me.workspace, "Asia/Kolkata"), agentContext(db, me).deps)
    const out = (await tools.share_list.execute!({ list: "shopping", to: "mom" }, { toolCallId: "t", messages: [], context: {} } as never)) as { whatsapp?: { url: string; label: string } }
    expect(out.whatsapp).toEqual({ url: `https://wa.me/919812345678?text=${encodeURIComponent("Shopping list:\n• milk\n• eggs")}`, label: "Send to Mom" })
    const nobody = (await tools.share_list.execute!({ list: "shopping", to: "Kabir" }, { toolCallId: "t", messages: [], context: {} } as never)) as { note?: string; whatsapp?: unknown }
    expect(nobody.whatsapp).toBeUndefined()
    expect(nobody.note).toMatch(/No number for Kabir/)
  })

  it("is routed; the morning call says today's to-dos", () => {
    const all = ["list_events", "add_to_list", "show_lists", "check_off_list", "share_list"]
    for (const text of ["Add milk and eggs to my shopping list", "What's on my to-do list?", "Send the grocery list to Mom", "सामान की लिस्ट में दूध जोड़ दो"]) expect(selectToolsForText(text, all), text).toContain("add_to_list")
    const facts = buildCallFacts({ ownerName: "Arpit Patel", callAt: "2026-10-08T08:00", events: [], unread: [], triage: new Map(), waiting: 0, todos: ["Call the bank", "Pay rent"] })
    expect(facts.attention).toContainEqual({ kind: "todo", title: "On your list for today", detail: "On your to-do list for today: Call the bank and Pay rent." })
    expect(checkScript(templateScript(facts), facts)).toEqual([])
  })
})
