// The look-up a question obviously needs, done by code before the model is asked. "What's on
// tomorrow?" used to take two model calls (one to ask for list_events, one to answer); with the
// calendar already in front of it, the model answers in one: about half the tokens, a second or
// two sooner. The offline recogniser (lib/offline) decides, so only confident, read-only questions
// about the calendar, the inbox or the weather are prefetched. The model still writes the answer,
// and can look up anything else it needs.

import { randomBytes } from "node:crypto"
import type { ModelMessage, Tool } from "ai"
import type { JSONValue } from "@ai-sdk/provider"
import { quickAnswer, type QuickAnswer } from "@/lib/offline/answer"
import type { Workspace } from "@/lib/workspace/types"
import { changesSomething } from "./router"

export type PrefetchTool = "list_events" | "list_emails" | "get_weather"
export interface Prefetched {
  toolCallId: string
  toolName: PrefetchTool
  input: Record<string, unknown>
  /** What the tool itself would have returned (the app shows it as the usual card). */
  output: unknown
}

const PREFETCHABLE = new Set<string>(["list_events", "list_emails", "get_weather"])
/** Several things at once ("and then", "also") or a long request: the model plans its own look-ups. */
const MULTI = /\b(and then|then|after that|also|aur phir|phir)\b|;/i

export async function prefetchLookup(opts: { text: string; workspace: Workspace; timeZone: string; now?: Date }): Promise<Prefetched | null> {
  return asPrefetch(opts.text, await recognised(opts))
}

/** The offline engine's reading of a message (null when it's not sure, or the text can't be a shortcut). */
export async function recognised(opts: { text: string; workspace: Workspace; timeZone: string; now?: Date }): Promise<QuickAnswer | null> {
  const text = opts.text.trim()
  if (!text || changesSomething(text) || MULTI.test(text)) return null
  return quickAnswer({ text, workspace: opts.workspace, timeZone: opts.timeZone, now: opts.now }).catch(() => null)
}

/** The look-up to do first, from the engine's reading. */
export function asPrefetch(text: string, q: QuickAnswer | null): Prefetched | null {
  if (text.trim().length > 160 || !q?.tool || !PREFETCHABLE.has(q.tool.name)) return null
  // The tool's own limits, so the call in the history is one the tool would accept.
  const input = q.tool.name === "list_emails" ? { ...q.tool.input, limit: Math.min(10, Number(q.tool.input.limit ?? 5)) } : q.tool.input
  return { toolCallId: `pre_${randomBytes(6).toString("hex")}`, toolName: q.tool.name as PrefetchTool, input, output: q.tool.output }
}

/** What the model gets for a prefetched look-up: the tool's own model output (other people's words marked as data). */
export async function modelOutput(p: Prefetched, tools: Record<string, Tool>): Promise<JSONValue> {
  const t = tools[p.toolName]
  const seen = t?.toModelOutput ? await t.toModelOutput({ toolCallId: p.toolCallId, input: p.input, output: p.output }) : null
  return (seen && "value" in seen ? seen.value : p.output) as JSONValue
}

/** The look-up as the model's own tool call and its result, to follow the user's message. */
export async function prefetchMessages(p: Prefetched, tools: Record<string, Tool>): Promise<ModelMessage[]> {
  return [
    { role: "assistant", content: [{ type: "tool-call", toolCallId: p.toolCallId, toolName: p.toolName, input: p.input }] },
    { role: "tool", content: [{ type: "tool-result", toolCallId: p.toolCallId, toolName: p.toolName, output: { type: "json", value: await modelOutput(p, tools) } }] },
  ]
}

// ---- Instant answers ----
// A greeting, a thank-you, a sum, a unit conversion or the date needs no model at all: the offline
// engine answers them exactly, at once and for free (each was a full ~3K-token model call).

const INSTANT = new Set(["greeting", "thanks", "help", "math", "units", "datetime"])
/** Small talk is only small when it's short: "hi, what's on tomorrow" is a question. */
const SMALL_TALK = new Set(["greeting", "thanks", "help"])

export async function instantAnswer(opts: { text: string; workspace: Workspace; timeZone: string; now?: Date; lastAssistant?: string }): Promise<QuickAnswer | null> {
  return asInstant(opts.text, await recognised(opts), opts.lastAssistant)
}

/** The answer to give by code, from the engine's reading. */
export function asInstant(text: string, q: QuickAnswer | null, lastAssistant?: string): QuickAnswer | null {
  const words = text.trim().split(/\s+/).length
  if (words > 12 || !q || !INSTANT.has(q.intent) || q.tool) return null
  if (SMALL_TALK.has(q.intent)) {
    if (words > 5) return null
    // An answer to her question ("ok thanks" after "Shall I go ahead?") is for the model to read.
    if (lastAssistant?.trim().endsWith("?")) return null
  }
  return q
}
