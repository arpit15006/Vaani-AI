// What Vaani looked up on earlier turns of an app conversation (chat, Talk, the
// morning call). The phone sends the conversation back as plain text, so
// without this every turn starts from nothing and looks the same person up
// again ("Both" after "email or WhatsApp?" re-ran find_contact). Each turn's
// look-ups are kept for a while under a key made of what was said, and put
// back into the history as real tool calls and results.

import { createHash } from "node:crypto"
import type { Db } from "mongodb"
import type { ModelMessage } from "ai"
import type { JSONValue } from "@ai-sdk/provider"
import { collections } from "@/lib/db/mongo"

const MINUTE = 60_000

/** Look-ups worth carrying to the next turn, and how long each stays fresh enough to reuse. */
const FRESH_FOR: Record<string, number> = {
  find_contact: 180 * MINUTE,
  list_events: 15 * MINUTE,
  find_free_slots: 10 * MINUTE,
  list_emails: 15 * MINUTE,
  read_email: 30 * MINUTE,
  meeting_prep: 15 * MINUTE,
  get_weather: 30 * MINUTE,
  web_search: 60 * MINUTE,
  list_routines: 15 * MINUTE,
}
const KEEP_MS = 180 * MINUTE
/** One result, and all of them together: the history must stay small (Groq's free tier allows 8K tokens a minute). */
const OUTPUT_CHARS = 1600
const TOTAL_CHARS = 4800

export type Lookup = { id: string; tool: string; input: unknown; output: unknown; at: number }
type Turn = { role: "user" | "assistant"; text: string }

export const remembersLookup = (tool: string) => tool in FRESH_FOR

/** The same words however they were spaced, punctuated or cut into sentences. */
const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .slice(0, 400)

export const turnKey = (sessionId: string, mode: string, user: string, assistant: string) =>
  `turn:${createHash("sha256").update(`${sessionId}|${mode}|${norm(user)}|${norm(assistant)}`).digest("hex").slice(0, 40)}`

/** Keeps this turn's look-ups, found again by what the user said and what Vaani answered. */
export async function saveLookups(db: Db, sessionId: string, mode: string, user: string, assistant: string, lookups: Lookup[], now = Date.now()) {
  const kept = lookups.filter((l) => remembersLookup(l.tool)).map((l) => ({ ...l, output: compact(l.tool, l.output) }))
  if (!kept.length || !assistant.trim()) return
  await collections(db)
    .toolCache.updateOne({ _id: turnKey(sessionId, mode, user, assistant) }, { $set: { value: kept, expiresAt: new Date(now + KEEP_MS) } }, { upsert: true })
    .catch(() => {})
}

/**
 * The conversation as model messages, with each earlier turn's look-ups back in
 * place (still-fresh ones only, newest first within the size limit). Returns the
 * names of the tools that appear, so they stay on offer.
 */
export async function recallHistory(db: Db, sessionId: string, mode: string, turns: Turn[], now = Date.now()): Promise<{ messages: ModelMessage[]; tools: Set<string> }> {
  const keys = turns.map((t, i) => (t.role === "assistant" && turns[i - 1]?.role === "user" ? turnKey(sessionId, mode, turns[i - 1].text, t.text) : null))
  const wanted = keys.filter((k): k is string => Boolean(k))
  const found = new Map<string, Lookup[]>()
  if (wanted.length) {
    const docs = await collections(db)
      .toolCache.find({ _id: { $in: wanted }, expiresAt: { $gt: new Date(now) } })
      .toArray()
      .catch(() => [])
    for (const d of docs) if (Array.isArray(d.value)) found.set(d._id, d.value as Lookup[])
  }

  // Newest turns first get the room.
  let room = TOTAL_CHARS
  const use = new Map<number, Lookup[]>()
  for (let i = turns.length - 1; i >= 0; i--) {
    const all = keys[i] ? found.get(keys[i]!) : undefined
    if (!all) continue
    const fresh = all.filter((l) => now - l.at <= (FRESH_FOR[l.tool] ?? 0))
    const fits: Lookup[] = []
    for (const l of fresh) {
      const size = JSON.stringify(l.output).length + 120
      if (size > room) continue
      room -= size
      fits.push(l)
    }
    if (fits.length) use.set(i, fits)
  }

  const tools = new Set<string>()
  const messages: ModelMessage[] = []
  turns.forEach((t, i) => {
    const lookups = use.get(i)
    if (lookups) {
      for (const l of lookups) tools.add(l.tool)
      messages.push({ role: "assistant", content: lookups.map((l) => ({ type: "tool-call" as const, toolCallId: l.id, toolName: l.tool, input: l.input })) })
      messages.push({
        role: "tool",
        content: lookups.map((l) => ({
          type: "tool-result" as const,
          toolCallId: l.id,
          toolName: l.tool,
          output: { type: "json" as const, value: withAge(l.output, now - l.at) as JSONValue },
        })),
      })
    }
    messages.push({ role: t.role, content: t.text.slice(0, 1000) })
  })
  return { messages, tools }
}

/** Says how old a result is, so the model knows when to look again. */
function withAge(output: unknown, ms: number) {
  const minutesAgo = Math.max(0, Math.round(ms / MINUTE))
  return output && typeof output === "object" && !Array.isArray(output) ? { ...(output as object), lookedUpMinutesAgo: minutesAgo } : { result: output, lookedUpMinutesAgo: minutesAgo }
}

type Json = Record<string, unknown>

/** A smaller stand-in: long texts cut, long lists shortened, never more than OUTPUT_CHARS. */
export function compact(tool: string, output: unknown): unknown {
  if (!output || typeof output !== "object") return output
  let o = { ...(output as Json) }
  delete o.next // the instruction for the turn it came from
  if (tool === "read_email" && o.email && typeof o.email === "object") {
    const e = o.email as Json
    o = { email: { ...e, body: typeof e.body === "string" ? `${e.body.slice(0, 600)}…` : e.body } }
  }
  if (tool === "web_search" && Array.isArray(o.results)) o.results = (o.results as Json[]).map(({ title, url }) => ({ title, url }))
  // Shorten every list until it fits.
  for (let cap = 12; JSON.stringify(o).length > OUTPUT_CHARS && cap >= 1; cap = Math.floor(cap / 2)) {
    for (const [k, v] of Object.entries(o)) if (Array.isArray(v) && v.length > cap) o[k] = v.slice(0, cap)
    if (cap === 1) break
  }
  const json = JSON.stringify(o)
  return json.length > OUTPUT_CHARS ? { truncated: json.slice(0, OUTPUT_CHARS) } : o
}
