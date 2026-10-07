// Lists the user keeps by voice: "add milk and eggs to my shopping list", "what's on my to-do list?",
// "tick off milk", "send the shopping list to Mom on WhatsApp". Each list has a plain name; the
// common ones are recognised however they're said (groceries, sabzi → shopping; tasks → to-do).

import { randomBytes } from "node:crypto"
import type { Db } from "mongodb"
import { collections } from "@/lib/db/mongo"
import type { ListItemDoc } from "@/lib/db/schema"
import { SESSION_TTL_MS } from "@/lib/db/sessions"

const MAX_ITEMS = 200
const MAX_PER_ADD = 20

/** The list's name, however it's said. */
export function listKey(name: string | undefined): string {
  const k = (name ?? "").trim().toLowerCase().replace(/[^\p{L}\p{N} -]+/gu, "").replace(/^(my|the|mera|meri)\s+/, "").replace(/\s+list$/, "").replace(/\s+/g, " ").trim()
  if (!k || /^(to-?do|todos?|tasks?|things to do|kaam)$/.test(k)) return "to-do"
  if (/^(shopping|groceries|grocery|sabzi|saman|samaan|kirana|market|सामान|किराना)$/.test(k)) return "shopping"
  return k.slice(0, 30)
}

const label = (key: string) => (key === "to-do" ? "To-do" : key.charAt(0).toUpperCase() + key.slice(1))
const tidy = (s: string) => s.trim().replace(/\s+/g, " ").replace(/^[-•*\d.)\s]+/, "").replace(/[.]+$/, "").slice(0, 120)

/** Adds items (one per entry; "milk, eggs and bread" said as one is split). Ones already on it aren't added twice. */
export async function addItems(db: Db, sessionId: string, list: string | undefined, items: string[], opts: { due?: string; now?: Date } = {}): Promise<{ list: string; added: string[]; already: string[] }> {
  const now = opts.now ?? new Date()
  const key = listKey(list)
  const col = collections(db).listItems
  const split = items.flatMap((i) => i.split(/,|\band\b|\baur\b|\n/i)).map(tidy).filter((i) => i.length >= 2).slice(0, MAX_PER_ADD)
  const open = await col.find({ sessionId, list: key, done: false }).toArray()
  const have = new Set(open.map((i) => i.text.toLowerCase()))
  if (open.length + split.length > MAX_ITEMS) throw new Error("That list is very long already. Tick some things off first.")
  const added: string[] = []
  const already: string[] = []
  for (const text of split) {
    if (have.has(text.toLowerCase())) {
      already.push(text)
      continue
    }
    have.add(text.toLowerCase())
    const doc: ListItemDoc = { _id: `li_${randomBytes(6).toString("hex")}`, sessionId, list: key, text, done: false, ...(opts.due && /^\d{4}-\d{2}-\d{2}$/.test(opts.due) && { due: opts.due }), createdAt: now, updatedAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) }
    await col.insertOne(doc)
    added.push(text)
  }
  return { list: key, added, already }
}

/** Open items of one list (oldest first), or every list's open items when none is named. */
export async function showLists(db: Db, sessionId: string, list?: string): Promise<{ list: string; label: string; items: { id: string; text: string; due?: string }[] }[]> {
  const items = await collections(db).listItems.find({ sessionId, done: false, ...(list && { list: listKey(list) }) }).sort({ createdAt: 1 }).limit(MAX_ITEMS).toArray()
  const by = new Map<string, ListItemDoc[]>()
  for (const i of items) by.set(i.list, [...(by.get(i.list) ?? []), i])
  if (list && !by.size) return [{ list: listKey(list), label: label(listKey(list)), items: [] }]
  return [...by.entries()].map(([k, v]) => ({ list: k, label: label(k), items: v.map((i) => ({ id: i._id, text: i.text, ...(i.due && { due: i.due }) })) }))
}

/** Ticks items off (by id, or by what they say, loosely), or clears the whole list's done ones. */
export async function checkOff(db: Db, sessionId: string, list: string | undefined, which: string[], now = new Date()): Promise<{ done: string[]; notFound: string[] }> {
  const col = collections(db).listItems
  const open = await col.find({ sessionId, done: false, ...(list && { list: listKey(list) }) }).toArray()
  const done: string[] = []
  const notFound: string[] = []
  for (const w of which.map((x) => x.trim()).filter(Boolean)) {
    const q = w.toLowerCase()
    const hit = open.find((i) => i._id === w) ?? open.find((i) => i.text.toLowerCase() === q) ?? open.find((i) => i.text.toLowerCase().includes(q) || q.includes(i.text.toLowerCase()))
    if (!hit || done.includes(hit.text)) {
      notFound.push(w)
      continue
    }
    await col.updateOne({ _id: hit._id, sessionId }, { $set: { done: true, updatedAt: now } })
    done.push(hit.text)
  }
  return { done, notFound }
}

/** Takes items off for good (by id), for the apps' delete. */
export async function setItem(db: Db, sessionId: string, id: string, patch: { done?: boolean; remove?: boolean }, now = new Date()): Promise<boolean> {
  const col = collections(db).listItems
  if (patch.remove) return (await col.deleteOne({ _id: id, sessionId })).deletedCount === 1
  return (await col.updateOne({ _id: id, sessionId }, { $set: { done: Boolean(patch.done), updatedAt: now } })).matchedCount === 1
}

/** The list as a message to send ("Shopping list:\n• Milk\n• Eggs"). */
export function listMessage(key: string, items: string[]): string {
  return `${label(key)} list:\n${items.map((i) => `• ${i}`).join("\n")}`
}

/** For the morning call: to-do items due today. */
export async function todoDue(db: Db, sessionId: string, today: string): Promise<string[]> {
  return (await collections(db).listItems.find({ sessionId, done: false, due: { $lte: today } }).limit(5).toArray()).map((i) => i.text)
}
