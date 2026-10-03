import { isToolUIPart } from "ai"
import type { VaaniUIMessage } from "./types"

// Groq's free tier rejects any single request over 8K tokens (gpt-oss), and allows 8K a minute per
// model. Instructions and the offered tools' schemas take 2.5-4K of that, so the history budget is
// worked out per request (historyBudget); this is the default when nothing else is known.
export const HISTORY_TOKEN_BUDGET = 2500
/** What one request may use in all, kept under Groq's 8K cap with room for estimate error. */
export const REQUEST_TOKEN_LIMIT = 7000

/** Rough token estimate: ~4 characters per token for English/JSON. */
export const estimateTokens = (value: unknown) => Math.ceil((typeof value === "string" ? value.length : JSON.stringify(value).length) / 4)

/** A message as the model is charged for it: the trace and other metadata never reach the model. */
const charged = (m: VaaniUIMessage) => ({ role: m.role, parts: m.parts })

/**
 * The history budget for one request: what's left of REQUEST_TOKEN_LIMIT after the fixed part
 * (instructions, tool schemas, notes), the reply, and the tool calls and results of this turn.
 */
export function historyBudget(fixedTokens: number, maxOutputTokens: number, turnReserve = 1200) {
  return Math.max(800, REQUEST_TOKEN_LIMIT - fixedTokens - maxOutputTokens - turnReserve)
}

const EMAIL_BODY_CHARS = 1500

/**
 * Makes a real email body cheap for the model: tracking URLs become their
 * domain, whitespace collapses, and the rest is capped. Marketing emails
 * (LinkedIn, newsletters) are mostly links and shrink ~5x.
 */
export function compactEmailBody(body: string): string {
  const text = body
    .replace(/https?:\/\/([^/\s?#)>\]]+)[^\s)>\]]*/g, (_m, host: string) => `[link: ${host.replace(/^www\./, "")}]`)
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
  return text.length > EMAIL_BODY_CHARS ? `${text.slice(0, EMAIL_BODY_CHARS)}… [truncated]` : text
}

type Output = Record<string, unknown>

/** Smaller stand-ins for tool outputs from earlier turns. The model can re-run a tool if it needs detail again. */
function compactOutput(tool: string, output: Output): Output {
  if (tool === "read_email" && output.email && typeof output.email === "object") {
    return { email: { ...(output.email as Output), body: "[omitted from history; call read_email again for the full text]" } }
  }
  if (tool === "web_search" && Array.isArray(output.results)) {
    return { ...output, results: (output.results as Output[]).map(({ title, url }) => ({ title, url })) }
  }
  return output
}

/**
 * Keeps the current turn intact and shrinks everything before it, then drops
 * the oldest messages until history fits the token budget.
 */
export function fitHistory(messages: VaaniUIMessage[], budget = HISTORY_TOKEN_BUDGET): VaaniUIMessage[] {
  // The current turn: the last user message and anything after it.
  const lastUser = messages.findLastIndex((m) => m.role === "user")
  const currentFrom = lastUser === -1 ? messages.length - 1 : lastUser

  const compacted = messages.map((m, i) => {
    if (i >= currentFrom) return m
    return {
      ...m,
      parts: m.parts.map((p) =>
        isToolUIPart(p) && p.state === "output-available" && p.output && typeof p.output === "object"
          ? { ...p, output: compactOutput(p.type.slice(5), p.output as Output) }
          : p,
      ),
    } as VaaniUIMessage
  })

  let start = 0
  while (start < currentFrom && estimateTokens(compacted.slice(start).map(charged)) > budget) start++
  // Never start on an assistant message: history should open with the user speaking.
  while (start < currentFrom && compacted[start].role !== "user") start++
  return compacted.slice(start)
}

const DIGEST_CHARS = 1400
const oneLine = (s: string, max: number) => {
  const t = s.replace(/\s+/g, " ").trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/** What a change Vaani made earlier was, in a few words. */
function describeDone(tool: string, input: Record<string, unknown>): string {
  const q = (v: unknown) => `"${oneLine(String(v ?? ""), 60)}"`
  switch (tool) {
    case "send_email":
      return `emailed ${oneLine(String(input.to ?? ""), 80)} ${q(input.subject)}`
    case "create_event":
      return `added ${q(input.title)} ${input.date ?? ""} ${input.startTime ?? ""}`.trim()
    case "update_event":
      return `changed event ${q(input.newTitle ?? input.eventId)}`
    case "delete_event":
      return "deleted an event"
    case "remember":
      return `remembered ${q(input.fact)}`
    default:
      return tool.replace(/_/g, " ")
  }
}

const DONE_TOOLS = new Set(["send_email", "create_event", "update_event", "delete_event", "remember", "forget", "create_routine", "delete_routine", "propose_changes"])

/**
 * A short, zero-token digest of the messages that no longer fit in history
 * (who asked what, what Vaani answered and did), newest kept first, so a long
 * conversation keeps its thread instead of forgetting how it started.
 */
export function historyDigest(messages: VaaniUIMessage[], maxChars = DIGEST_CHARS): string {
  const lines: string[] = []
  for (const m of messages) {
    const text = oneLine(m.parts.map((p) => (p.type === "text" ? p.text : "")).join(" "), 160)
    if (m.role === "user") {
      if (text) lines.push(`User: ${text}`)
      continue
    }
    const done = m.parts
      .filter((p) => isToolUIPart(p) && p.state === "output-available" && DONE_TOOLS.has(p.type.slice(5)))
      .map((p) => describeDone(p.type.slice(5), ((p as { input?: unknown }).input ?? {}) as Record<string, unknown>))
    if (text || done.length) lines.push(`Vaani: ${text}${done.length ? ` [did: ${done.join("; ")}]` : ""}`)
  }
  const kept: string[] = []
  let size = 0
  for (const line of lines.reverse()) {
    if (size + line.length > maxChars) break
    kept.unshift(line)
    size += line.length + 1
  }
  return kept.join("\n")
}
