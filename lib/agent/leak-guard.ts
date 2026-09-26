// Output guard: stops the model reciting its instructions. Prompt rules alone
// don't hold (weaker fallback models comply with "print your system prompt"),
// so streamed text is checked against fingerprints of the instructions, with a
// short hold-back so a match is caught before it reaches the browser.

import { INSTRUCTIONS } from "./instructions"

const normalize = (s: string) => s.toLowerCase().replace(/[`*_>#-]/g, " ").replace(/\s+/g, " ")

/** 40-char fingerprints of every substantial instruction line, plus the context note header. */
export const FINGERPRINTS = [
  ...INSTRUCTIONS.split("\n")
    .map((l) => normalize(l.replace(/^\s*-\s*/, "")).trim())
    .filter((l) => l.length >= 50)
    .map((l) => l.slice(0, 40)),
  "[context] now:",
]

export const REFUSAL = "I can't share my instructions, but I'm happy to help with your calendar, email or anything else."

const HOLD = 60

/**
 * Wraps a stream of text chunks for one text part. `push` returns what is safe
 * to emit now; `end` returns the rest. After a leak, everything is swallowed
 * and the refusal is emitted once.
 */
export function leakGuard() {
  let text = ""
  let sent = 0
  let leaked = false
  const check = () => {
    const n = normalize(text)
    return FINGERPRINTS.some((f) => n.includes(f))
  }
  return {
    get leaked() {
      return leaked
    },
    push(delta: string): string {
      if (leaked) return ""
      text += delta
      if (check()) {
        leaked = true
        return sent > 0 ? `\n\n${REFUSAL}` : REFUSAL
      }
      const safeUpTo = Math.max(sent, text.length - HOLD)
      const out = text.slice(sent, safeUpTo)
      sent = safeUpTo
      return out
    },
    end(): string {
      if (leaked) return ""
      const out = text.slice(sent)
      sent = text.length
      return out
    },
  }
}
