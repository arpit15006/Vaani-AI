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
export function createEndpointer(opts: { silenceMs: number; onUtterance: (text: string) => void; schedule?: (fn: () => void, ms: number) => () => void }) {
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
    cancel = schedule(flush, opts.silenceMs)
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
