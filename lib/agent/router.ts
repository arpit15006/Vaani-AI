// A zero-token router: plain code decides whether a turn is simple enough for
// the small model. The big model's free quota is the scarcest resource, so it's
// saved for turns that change things, plan, or read untrusted content.
// When in doubt the answer is "heavy"; the eval suite checks the trade-off.

import type { VaaniUIMessage } from "./types"

export type Route = "light" | "heavy"

// Anything that writes, plans, or acts on someone else's words.
const HEAVY =
  /\b(schedule (a|an|me|my|it|this|that|the|call|meeting|time)|scheduling|book|create|add|set ?up|move|reschedul\w*|postpone|cancel\w*|delete|remove|erase|wipe|send|reply|respond|draft|write|forward|remind\w*|remember|forget|routine|every|daily|weekly|plan|organi[sz]e|invite|read|summari[sz]e|open|do what|rakh\w*|bhej\w*|hata\w*|badal\w*|kar do|kar de|likh\w*|yaad|jawab|mat|ko (?:mail|e-?mail|message|msg|call|reply|invite)\w*)\b/i
// Simple look-ups the small model handles well.
const LIGHT =
  /\b(what'?s|what is|what do i have|show|list|any|how many|when am i free|free (slot|time)|am i free|weather|rain|temperature|forecast|news|latest|score|price|who is|calendar|schedule for|kya hai|kab|kitne|batao|mausam|khabar)\b/i
// Indic scripts: the big model is noticeably better at them.
const INDIC = /[ऀ-෿]/

/** A request that writes, plans or acts on content: never a candidate for a canned answer. */
export const changesSomething = (text: string) => HEAVY.test(text)

export function routeTurn(messages: VaaniUIMessage[]): { route: Route; reason: string } {
  const last = messages.at(-1)
  if (!last) return { route: "heavy", reason: "empty" }
  // Resuming after an approval: the decision is made; the model only reports back.
  if (last.role === "assistant") return { route: "light", reason: "reporting an approved action" }
  const text = last.parts
    .filter((p) => p.type === "text")
    .map((p) => p.text)
    .join(" ")
    .trim()
  if (text.length > 160) return { route: "heavy", reason: "long request" }
  if (INDIC.test(text)) return { route: "heavy", reason: "Indic script" }
  if (HEAVY.test(text)) return { route: "heavy", reason: "changes something or reads content" }
  if (/\b(and then|then|after that|also)\b|;/.test(text)) return { route: "heavy", reason: "multi-step" }
  if (LIGHT.test(text)) return { route: "light", reason: "simple look-up" }
  return { route: "heavy", reason: "unclear, so the stronger model" }
}

export const routerEnabled = () => process.env.VAANI_ROUTER !== "off"

// ---- Tool selection ----
// Every tool schema is sent on every model call. The planning, routine and
// meeting-prep tools add ~1.1K tokens, so they're only offered when the
// request is about them. The core set can still do anything a user asks.

const CORE = ["list_events", "find_free_slots", "create_event", "update_event", "delete_event", "list_emails", "read_email", "find_contact", "send_email", "get_weather", "web_search", "remember", "forget"]
const OPTIONAL: { tools: string[]; when: RegExp }[] = [
  {
    tools: ["make_plan", "propose_changes"],
    when: /\b(plan|organi[sz]e|offsite|trip|and then|after that|also)\b|\b(and|aur|phir)\b.{0,80}\b(email|mail|send|block|add|schedule|move|delete|cancel|book|invite|rakh|bhej|hata)/i,
  },
  { tools: ["create_routine", "list_routines", "delete_routine"], when: /\b(every|daily|weekly|each (day|morning|evening|week)|routines?|recurring|har (din|subah|shaam|hafte|roz)|roz|rozana)\b/i },
  { tools: ["meeting_prep"], when: /\b(prep|prepare|brief(ing)?|ready for|get ready|context for|before (my|the) (meeting|call|review|1:1))\b/i },
  // Reaching someone for the user (a talk link by email or WhatsApp).
  {
    tools: ["call_contact"],
    when: /\b(remind\w*|tell|ask|let (him|her|them|\w+) know|message|msg|text|whatsapp|reach( out)?|contact|call|talk to|speak to|ping|inform|follow ?up|check with|pass (it|this|that) on|batao|bata do|bol\w*|puch\w*|yaad dila\w*)\b/i,
  },
]

/**
 * Which tools to offer for a request given as plain text (what the user said, with the turns just
 * before it, so "Both" after "email or WhatsApp?" still gets the reach-out tool), plus tools
 * already in play. Non-Latin text gets the core set and every optional tool.
 */
export function selectToolsForText(text: string, all: string[], used: Set<string> = new Set()): string[] {
  const nonLatin = /[ऀ-෿]/.test(text)
  const picked = new Set([...CORE, ...OPTIONAL.filter((o) => nonLatin || o.when.test(text)).flatMap((o) => o.tools)])
  return all.filter((t) => picked.has(t) || used.has(t))
}

/**
 * Which tools to offer the model for this request. Tools already used in the
 * conversation stay available so an approval can resume them.
 */
export function selectTools(messages: VaaniUIMessage[], all: string[]): string[] {
  const lastUser = [...messages].reverse().find((m) => m.role === "user")
  const text = (lastUser?.parts ?? []).map((p) => (p.type === "text" ? p.text : "")).join(" ")
  const used = new Set(messages.flatMap((m) => m.parts.flatMap((p) => (p.type.startsWith("tool-") ? [p.type.slice(5)] : []))))
  return selectToolsForText(text, all, used)
}
