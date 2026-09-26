import { isToolUIPart } from "ai"
import type { VaaniUIMessage } from "./types"

// Groq's free tier rejects any single request over ~7K input tokens (Qwen) or
// 8K (gpt-oss), no matter how the minute's budget looks. Instructions + tool
// schemas take ~1.4K, so history must fit in what's left.
export const HISTORY_TOKEN_BUDGET = 4000

/** Rough token estimate: ~4 characters per token for English/JSON. */
export const estimateTokens = (value: unknown) => Math.ceil(JSON.stringify(value).length / 4)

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
  while (start < currentFrom && estimateTokens(compacted.slice(start)) > budget) start++
  // Never start on an assistant message: history should open with the user speaking.
  while (start < currentFrom && compacted[start].role !== "user") start++
  return compacted.slice(start)
}
