// Speech to text with Groq Whisper, hardened against the ways it goes wrong on
// real microphones:
//  - No prompt: Whisper repeats prompt text on noise ("Aap kaise hain?" from a
//    fan), which then looks like something the user said.
//  - Short clips get the wrong language ("haan theek hai" -> Chinese). If
//    Whisper picks a language Vaani doesn't support, retry once with a hint.
//  - Low-confidence output (mean segment log-probability) is dropped instead
//    of being sent to the agent as a request.

import { cleanTranscript } from "./transcript"

// Whisper's names for the languages Vaani handles.
const SUPPORTED: Record<string, string> = { english: "en", hindi: "hi", tamil: "ta", telugu: "te", bengali: "bn", marathi: "mr" }
// Below this mean log-probability Whisper is guessing (breath: -1.8, clear speech: -0.1 to -0.9).
export const MIN_LOGPROB = -1.0

export interface SttResult {
  text: string
  /** ISO code of the language used, if known. */
  language: string | null
  /** Why a transcript was dropped, for logs and tests. */
  dropped?: "low-confidence" | "hallucination"
  retried?: boolean
}

type Verbose = { text: string; language?: string; segments?: { avg_logprob: number }[] }
export type WhisperCall = (audio: Uint8Array, language?: string) => Promise<Verbose>

/** One Groq Whisper request (verbose JSON, so we get the language and per-segment confidence). */
export function groqWhisper(apiKey: string, model: string, fetchImpl: typeof fetch = fetch): WhisperCall {
  return async (audio, language) => {
    const form = new FormData()
    form.append("model", model)
    form.append("file", new File([audio as BlobPart], "speech.wav", { type: "audio/wav" }))
    form.append("response_format", "verbose_json")
    form.append("temperature", "0")
    if (language) form.append("language", language)
    // A hung request would hold the user's voice message until the function is killed.
    const res = await fetchImpl("https://api.groq.com/openai/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: form, signal: AbortSignal.timeout(20_000) })
    if (!res.ok) {
      const err = new Error(`Whisper ${res.status}`) as Error & { status: number }
      err.status = res.status
      throw err
    }
    return (await res.json()) as Verbose
  }
}

const confidence = (v: Verbose) => {
  const segs = v.segments ?? []
  return segs.length ? segs.reduce((s, x) => s + x.avg_logprob, 0) / segs.length : 0
}

/**
 * Transcribes one utterance. `hint` is the user's chosen language (ISO code),
 * or undefined for auto-detect; `fallback` is the hint used when auto-detect
 * lands on a language Vaani doesn't support.
 */
export async function transcribeSpeech(whisper: WhisperCall, audio: Uint8Array, opts: { hint?: string; fallback?: string } = {}): Promise<SttResult> {
  let v = await whisper(audio, opts.hint)
  let language = opts.hint ?? SUPPORTED[(v.language ?? "").toLowerCase()] ?? null
  let retried = false
  if (!opts.hint && !language && cleanTranscript(v.text)) {
    v = await whisper(audio, opts.fallback ?? "hi")
    language = opts.fallback ?? "hi"
    retried = true
  }
  const text = cleanTranscript(v.text)
  if (!text) return { text: "", language, dropped: "hallucination", retried }
  if (confidence(v) < MIN_LOGPROB) return { text: "", language, dropped: "low-confidence", retried }
  return { text, language, retried }
}
