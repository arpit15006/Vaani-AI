import { detectLang, LANGS, type LangCode } from "./languages"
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

const DEVANAGARI = /[\u0900-\u097F]/
// Words that are distinctly Hindi. Avoid ones that are also common English ("do", "main").
const HINGLISH_WORDS = /\b(hai|hain|kal|aaj|baje|kar|karo|karna|dijiye|ke|ka|ki|ko|saath|mein|nahi|haan|kya|aap|aapka|aapke|mera|meri|rakh|bhej|batao|shaam|subah|raat|hoon|gaya|diya)\b/gi

/** Hindi in either script: Roman Hinglish or Devanagari. */
export function isHinglish(text: string): boolean {
  return DEVANAGARI.test(text) || (text.match(HINGLISH_WORDS)?.length ?? 0) >= 2
}

/** The language to *speak back* in: Roman Hinglish counts as Hindi here. */
export function replyLang(userText: string, preferred: LangCode = "auto"): LangCode {
  const script = detectLang(userText, preferred)
  if (script !== "en") return script
  if (isHinglish(userText)) return "hi"
  return preferred !== "auto" && preferred !== "hi" && preferred !== "en" ? preferred : "en"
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
export function pickVoice<V extends VoiceLike>(voices: V[], text: string, preferred: LangCode = "auto"): V | undefined {
  const byLang = (prefix: string) => voices.filter((v) => v.lang.replace("_", "-").toLowerCase().startsWith(prefix))
  const rank = (v: V) => (/google|natural|enhanced|premium|neural/i.test(v.name) ? 0 : 1) + (v.localService === false ? 0 : 0.5)
  const best = (list: V[]) => [...list].sort((a, b) => rank(a) - rank(b))[0]
  const lang = detectLang(text, preferred)
  // Indian scripts need a voice for that language; an English voice reading Tamil is gibberish.
  if (lang === "ta" || lang === "te" || lang === "bn") return best(byLang(lang))
  if (lang === "mr") return best(byLang("mr")) ?? best(byLang("hi"))
  if (lang === "hi") return best(byLang("hi"))
  // Latin script (English or Roman Hinglish): Indian English pronounces both best.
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
  // One or two words ("haan", "no", "wait") are never treated as echo: they're
  // usually the user answering the question Vaani just asked.
  if (heard.length < 3) return false
  // Echo repeats whole phrases; a new sentence only shares scattered words. Comparing
  // word pairs keeps Hinglish function words (kal, ke, saath, do) from causing false echoes.
  const pairs = (w: string[]) => w.slice(1).map((x, i) => `${w[i]} ${x}`)
  const spoken = new Set(pairs(words(recentlySpoken)))
  const heardPairs = pairs(heard)
  return heardPairs.filter((p) => spoken.has(p)).length / heardPairs.length >= 0.6
}

/** The spoken question for an approval card, in the user's language, so voice users don't have to look. */
export function describeApproval(tool: string, input: Record<string, unknown>, lang: LangCode, eventTitle?: string, warning?: string): string {
  const hinglish = lang === "hi"
  const heads = warning ? (hinglish ? `Dhyan dijiye: ${warning}. ` : `Heads up: ${warning}. `) : ""
  const when = input.date && input.startTime ? ` ${hinglish ? "" : "on "}${input.date} ${hinglish ? "ko" : "at"} ${input.startTime}` : ""
  if (lang !== "en" && lang !== "hi" && lang !== "auto") {
    // Short native question; titles and times stay as they are.
    const what = tool === "send_email" ? `${input.to}: "${input.subject}"` : `"${input.title ?? eventTitle ?? ""}"${input.date ? ` ${input.date}` : ""}${input.startTime ? ` ${input.startTime}` : ""}`
    return `${warning ? `${warning}. ` : ""}${what}. ${LANGS[lang].ask}`
  }
  const ask = `${heads}${hinglish ? LANGS.hi.ask : LANGS.en.ask}`
  if (tool === "propose_changes") {
    // A plan: say how many changes and what they are, then ask once.
    const changes = (input.changes ?? []) as { tool: string; input: Record<string, unknown> }[]
    const list = changes.map((c) => describeApproval(c.tool, c.input, lang).replace(/\s*(Should I go ahead\?|Karun\?).*$/, "").trim()).join(" ")
    return hinglish ? `${changes.length} changes karne hain. ${list} ${ask}` : `${changes.length} changes: ${list} ${ask}`
  }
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
