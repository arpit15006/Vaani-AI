import { LANGS } from "./languages"

// Shared by the transcription route (cleanup) and the client (voice approvals).

// Whisper invents these on silence, breathing or keyboard noise.
const SILENCE_HALLUCINATIONS = [
  /^(thank you|thanks)( (so much|very much))?( for watching)?[.!]*$/i,
  /^(you|bye|okay|so|uh|um|hmm)[.!]*$/i,
  /^\[?(music|silence|applause|laughter|blank_audio|no speech)\]?$/i,
  /^(subtitles|transcribed) by .*$/i,
  /^(please )?subscribe.*$/i,
  /^[.\s…!?-]*$/,
]

/** Trims the transcript and drops known Whisper artefacts; returns "" for non-speech. */
export function cleanTranscript(text: string): string {
  const t = text.replace(/\s+/g, " ").trim()
  return SILENCE_HALLUCINATIONS.some((re) => re.test(t)) ? "" : t
}

// \b is ASCII-only in JS, so words are matched against space-separated tokens.
const YES = [
  "yes", "yeah", "yep", "yup", "sure", "ok", "okay", "haan", "han", "ha", "haa", "ji", "approve", "approved", "confirm", "confirmed",
  "go ahead", "do it", "send it", "kar do", "kardo", "kadu", "kar dijiye", "bhej do", "theek hai", "thik hai", "done",
  "हाँ", "हां", "हा", "जी", "कर दो", "कर दीजिए", "भेज दो", "ठीक है",
]
const NO = [
  "no", "nope", "nah", "nahi", "nahin", "na", "mat karo", "mat kar", "ruko", "ruk jao", "reject", "cancel", "dont", "don't", "stop",
  "rehne do", "leave it", "नहीं", "नही", "ना", "मत करो", "रुको", "रहने दो",
]

// Native and romanised yes/no in Tamil, Telugu, Bengali and Marathi.
for (const lang of Object.values(LANGS)) {
  YES.push(...lang.yes.map((w) => w.toLowerCase()))
  NO.push(...lang.no.map((w) => w.toLowerCase()))
}

// Words that can ride along with a yes without changing it ("yes please", "okay, thanks").
const FILLER = ["please", "pls", "thanks", "thank you", "just", "now", "sure", "fine", "good", "great", "perfect", "alright", "all right", "right", "sounds good", "looks good", "it", "that", "go", "bilkul", "abhi", "hmm", "um", "uh", "so", "well"]

// Anything that edits the request ("okay, make it 6 pm"): the model has to see it.
const EDIT = /\d|\b(but|change|instead|make|move|shift|rather|actually|except|only|earlier|later|reschedule|rename|lekin|magar|badal|badlo)\b/

const startsWithPhrase = (text: string, phrases: string[]) => phrases.some((p) => text === p || text.startsWith(p + " "))

/** True if the text is made up entirely of these phrases (whole words, longest phrase first). */
function onlyPhrases(text: string, phrases: string[]): boolean {
  const words = text.split(" ")
  const list = phrases.map((p) => p.split(" ")).sort((a, b) => b.length - a.length)
  for (let i = 0; i < words.length; ) {
    const hit = list.find((p) => p.every((w, j) => words[i + j] === w))
    if (!hit) return false
    i += hit.length
  }
  return true
}

/**
 * Maps a short spoken reply to an approval decision, or null when it's
 * something else ("change it to 7pm", "okay, make it 6 pm") that should go
 * to the model instead. A yes only counts when every word is a yes or filler.
 */
export function interpretApprovalReply(text: string): "approve" | "reject" | null {
  const t = text.toLowerCase().replace(/[.,!?।॥]/g, " ").replace(/\s+/g, " ").trim()
  if (!t || t.split(" ").length > 6 || EDIT.test(t)) return null
  if (startsWithPhrase(t, NO)) return "reject"
  if (startsWithPhrase(t, YES) && onlyPhrases(t, [...YES, ...FILLER])) return "approve"
  return null
}

/**
 * Root-mean-square level of a PCM WAV (0..1), for 16-bit integer or 32-bit
 * float samples, or null if it isn't one. Lets the server skip Whisper for
 * silent clips, where Whisper tends to invent text (often by echoing its prompt).
 */
export function wavRms(bytes: Uint8Array): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
  if (bytes.length < 44 || tag(0) !== "RIFF" || tag(8) !== "WAVE") return null
  let offset = 12
  let format = 0
  let bits = 0
  while (offset + 8 <= bytes.length) {
    const id = tag(offset)
    const size = view.getUint32(offset + 4, true)
    if (id === "fmt ") {
      format = view.getUint16(offset + 8, true)
      bits = view.getUint16(offset + 22, true)
    }
    if (id === "data") {
      const pcm16 = format === 1 && bits === 16
      const float32 = format === 3 && bits === 32
      if (!pcm16 && !float32) return null
      const step = bits / 8
      const end = Math.min(offset + 8 + size, bytes.length)
      let sum = 0
      let n = 0
      for (let i = offset + 8; i + step <= end; i += step, n++) {
        const s = pcm16 ? view.getInt16(i, true) / 32768 : view.getFloat32(i, true)
        sum += s * s
      }
      return n ? Math.sqrt(sum / n) : 0
    }
    offset += 8 + size + (size % 2)
  }
  return null
}

/**
 * True when the transcript is a large chunk of the style prompt echoed back.
 * Short overlaps are normal speech ("kal shaam"), so require half the prompt.
 */
export function echoesPrompt(text: string, prompt: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim()
  const t = norm(text)
  const p = norm(prompt)
  return t.length >= p.length / 2 && p.includes(t)
}
