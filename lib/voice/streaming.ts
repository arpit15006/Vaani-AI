// Pure pieces of the real-time voice loop, kept out of React so they can be
// tested: which recogniser language to use, when a user has finished talking,
// and how early Vaani can start speaking.

import type { LangCode } from "./languages"

/**
 * BCP-47 language for the browser's streaming recogniser. Indian English
 * handles Hinglish well and writes it in Roman script, which is what the chat
 * uses; the Indic choices get their own script.
 */
export const RECOGNIZER_LANG: Record<LangCode, string> = {
  auto: "en-IN",
  en: "en-IN",
  hi: "en-IN",
  ta: "ta-IN",
  te: "te-IN",
  bn: "bn-IN",
  mr: "mr-IN",
}

/**
 * Endpointing: the recogniser marks phrases final at short pauses, but people
 * pause mid-sentence. Finals are joined until nothing new (final or interim)
 * has been heard for `silenceMs`, then sent as one utterance.
 */
// A phrase that stops on one of these isn't finished ("send it to ... ", "kal ke liye aur ..."),
// so the endpointer waits longer before sending it.
const UNFINISHED = /\b(and|or|but|so|to|the|a|an|of|for|with|from|in|on|at|about|my|your|his|her|their|is|are|was|that|this|aur|ya|ki|ka|ke|ko|se|par|mein|toh|matlab|jo|um+|uh+|hmm+|er+)[\s,]*$/i

export function createEndpointer(opts: {
  silenceMs: number
  /** Extra wait when the words so far end mid-sentence. */
  holdMs?: number
  onUtterance: (text: string) => void
  schedule?: (fn: () => void, ms: number) => () => void
}) {
  const schedule =
    opts.schedule ??
    ((fn: () => void, ms: number) => {
      const t = setTimeout(fn, ms)
      return () => clearTimeout(t)
    })
  let parts: string[] = []
  let cancel: (() => void) | null = null
  const arm = () => {
    cancel?.()
    const unfinished = UNFINISHED.test(parts.at(-1) ?? "")
    cancel = schedule(flush, opts.silenceMs + (unfinished ? (opts.holdMs ?? 0) : 0))
  }
  function flush() {
    cancel?.()
    cancel = null
    const text = parts.join(" ").replace(/\s+/g, " ").trim()
    parts = []
    if (text) opts.onUtterance(text)
  }
  return {
    /** A finished phrase from the recogniser. */
    final(text: string) {
      if (text.trim()) parts.push(text.trim())
      arm()
    },
    /** Still speaking: postpone the send. */
    interim() {
      if (parts.length) arm()
    },
    flush,
    reset() {
      cancel?.()
      cancel = null
      parts = []
    },
  }
}

/**
 * Splits streaming reply text into chunks to speak. The first chunk may end at
 * a comma or dash once it's long enough, so Vaani starts talking about a
 * clause earlier; later chunks are whole sentences, which sound more natural.
 */
export function takeSpeakable(buffer: string, final: boolean, first: boolean): { chunks: string[]; rest: string } {
  const chunks: string[] = []
  let rest = buffer
  if (first) {
    const clause = rest.match(/^[\s\S]{25,}?[,;:–—](?=\s)/)
    const sentence = rest.match(/^[^.!?।]*[.!?।]+(?=\s)/)
    const pick = clause && (!sentence || clause[0].length < sentence[0].length) ? clause[0] : null
    if (pick) {
      chunks.push(pick.trim())
      rest = rest.slice(pick.length)
    }
  }
  const re = /[^.!?।]*[.!?।]+(?=\s)/g
  let consumed = 0
  for (let m = re.exec(rest); m; m = re.exec(rest)) {
    if (m[0].trim()) chunks.push(m[0].trim())
    consumed = re.lastIndex
  }
  rest = rest.slice(consumed)
  if (final && rest.trim()) {
    chunks.push(rest.trim())
    rest = ""
  }
  return { chunks, rest }
}

const COMMON = new Set(
  "the and you your yes yeah okay ok hey hi hello please thanks thank sure what when where which who why how can could would should will this that there then today tomorrow good great done sent email mail calendar meeting event here sorry also just let got right now let me i'm i've i'll it's don't".split(" "),
)

/**
 * Names worth listening for: capitalised words in the conversation, memories
 * and inbox ("Utkarsh", "Priya", "Chiang Mai"), plus Vaani's own name.
 */
export function vocabularyFrom(texts: string[]): string[] {
  const words = new Set<string>(["vaani"])
  for (const text of texts)
    for (const m of text.matchAll(/\b[A-Z][a-zA-Z]{2,}\b/g)) {
      const w = m[0].toLowerCase()
      if (!COMMON.has(w)) words.add(w)
    }
  return [...words].slice(0, 300)
}

/**
 * The recogniser offers a few guesses for each phrase, most confident first.
 * Prefer the one that contains names already in play, so "send it to Utkarsh"
 * beats "send it to Uttarj" when Utkarsh is someone Vaani knows. Ties keep the
 * recogniser's own order.
 */
export function pickAlternative(alternatives: string[], vocabulary: Iterable<string>): string {
  const known = new Set([...vocabulary].map((w) => w.toLowerCase()))
  let best = alternatives[0] ?? ""
  let bestScore = -1
  for (const alt of alternatives) {
    const score = (alt.toLowerCase().match(/[a-z]+/g) ?? []).filter((w) => known.has(w)).length
    if (score > bestScore) {
      best = alt
      bestScore = score
    }
  }
  return best
}
