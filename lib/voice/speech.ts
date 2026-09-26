// Pure helpers for the voice loop; no browser APIs here so they're unit-testable.

/**
 * Splits streamed text into sentences that are safe to speak now, keeping the
 * unfinished tail. A boundary needs whitespace after the punctuation, so "6.30"
 * or a sentence still being typed isn't cut early.
 */
export function takeSentences(buffer: string, final = false): { sentences: string[]; rest: string } {
  const sentences: string[] = []
  const re = /[^.!?।]*[.!?।]+(?=\s)/g
  let consumed = 0
  for (let m = re.exec(buffer); m; m = re.exec(buffer)) {
    if (m[0].trim()) sentences.push(m[0].trim())
    consumed = re.lastIndex
  }
  let rest = buffer.slice(consumed)
  if (final && rest.trim()) {
    sentences.push(rest.trim())
    rest = ""
  }
  return { sentences, rest }
}

/** Removes things that sound bad read aloud: markdown, links, emoji. */
export function cleanForSpeech(text: string): string {
  return text
    .replace(/https?:\/\/\S+/g, "a link")
    .replace(/[*_#`>|]+/g, "")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/\s+[·•]\s+/g, ", ")
    .replace(/\s+/g, " ")
    .trim()
}

const DEVANAGARI = /[ऀ-ॿ]/
// Words that are distinctly Hindi. Avoid ones that are also common English ("do", "main").
const HINGLISH_WORDS = /\b(hai|hain|kal|aaj|baje|kar|karo|karna|dijiye|ke|ka|ki|ko|saath|mein|nahi|haan|kya|aap|aapka|aapke|mera|meri|rakh|bhej|batao|shaam|subah|raat|hoon|gaya|diya)\b/gi

/** Hindi in either script: Roman Hinglish or Devanagari. */
export function isHinglish(text: string): boolean {
  return DEVANAGARI.test(text) || (text.match(HINGLISH_WORDS)?.length ?? 0) >= 2
}

export interface VoiceLike {
  name: string
  lang: string
  localService?: boolean
}

/**
 * Hindi script gets a hi-IN voice. Everything else gets an Indian English voice
 * when one exists: it pronounces Roman-script Hinglish far better than US/UK voices.
 */
export function pickVoice<V extends VoiceLike>(voices: V[], text: string): V | undefined {
  const byLang = (prefix: string) => voices.filter((v) => v.lang.replace("_", "-").toLowerCase().startsWith(prefix))
  const rank = (v: V) => (/google|natural|enhanced|premium|neural/i.test(v.name) ? 0 : 1) + (v.localService === false ? 0 : 0.5)
  const best = (list: V[]) => [...list].sort((a, b) => rank(a) - rank(b))[0]
  if (DEVANAGARI.test(text)) return best(byLang("hi")) ?? best(byLang("en-in"))
  return best(byLang("en-in")) ?? best(byLang("en-gb")) ?? best(byLang("en"))
}

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1)

/**
 * True when a transcript is mostly Vaani's own recent speech picked up by the
 * mic (laptop speakers, no headphones). Such transcripts are dropped.
 */
export function isEcho(transcript: string, recentlySpoken: string): boolean {
  const heard = words(transcript)
  if (heard.length === 0) return false
  const spoken = new Set(words(recentlySpoken))
  const overlap = heard.filter((w) => spoken.has(w)).length
  return overlap / heard.length >= 0.6
}

/** The spoken question for an approval card, so voice users don't have to look. */
export function describeApproval(tool: string, input: Record<string, unknown>, hinglish: boolean, eventTitle?: string, warning?: string): string {
  const heads = warning ? (hinglish ? `Dhyan dijiye: ${warning}. ` : `Heads up: ${warning}. `) : ""
  const ask = `${heads}${hinglish ? "Karun? Haan ya na boliye." : "Should I go ahead? Say yes or no."}`
  const when = input.date && input.startTime ? ` ${hinglish ? "" : "on "}${input.date} ${hinglish ? "ko" : "at"} ${input.startTime}` : ""
  switch (tool) {
    case "send_email":
      return hinglish ? `${input.to} ko "${input.subject}" email bhejna hai. ${ask}` : `I'll email ${input.to} with the subject "${input.subject}". ${ask}`
    case "create_event":
      return hinglish ? `"${input.title}"${when} calendar mein add karna hai. ${ask}` : `I'll add "${input.title}"${when}. ${ask}`
    case "update_event":
      return hinglish ? `"${eventTitle ?? "Event"}" update karna hai. ${ask}` : `I'll update "${eventTitle ?? "that event"}". ${ask}`
    case "delete_event":
      return hinglish ? `"${eventTitle ?? "Event"}" delete karna hai. ${ask}` : `I'll delete "${eventTitle ?? "that event"}". ${ask}`
    default:
      return ask
  }
}

/**
 * Splits a sentence into clause-sized chunks for neural TTS. Synthesis time
 * grows with length, so a short first chunk starts playing much sooner while
 * the rest renders behind it.
 */
export function splitForSynthesis(sentence: string, max = 70): string[] {
  if (sentence.length <= max) return [sentence]
  const clauses = sentence.split(/(?<=[,;:])\s+|\s+(?=(?:and|but|so|then|or)\s)/i)
  const chunks: string[] = []
  for (const clause of clauses) {
    const last = chunks.at(-1)
    if (last && last.length + clause.length + 1 <= max) chunks[chunks.length - 1] = `${last} ${clause}`
    else chunks.push(clause)
  }
  return chunks
}
