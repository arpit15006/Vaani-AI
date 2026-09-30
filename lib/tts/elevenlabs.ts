// ElevenLabs text to speech: the realistic voice. Only the server talks to
// ElevenLabs (the key never reaches a phone or browser). Speech comes back as
// MP3 with the start time of every word, so captions still follow her voice.

const API = "https://api.elevenlabs.io"
/** Flash costs half a credit per character and answers in under a second. */
export const ELEVEN_MODEL = process.env.ELEVENLABS_MODEL || "eleven_flash_v2_5"
/** Sarah: a built-in voice, so it works on the free plan (library voices need a paid one). */
export const DEFAULT_VOICE = process.env.ELEVENLABS_VOICE_ID || "EXAVITQu4vr4xnSDxMaL"
const CREDITS_PER_CHAR = ELEVEN_MODEL.includes("flash") || ELEVEN_MODEL.includes("turbo") ? 0.5 : 1

export const elevenConfigured = () => Boolean(process.env.ELEVENLABS_API_KEY)
export const creditCost = (text: string) => Math.ceil(text.length * CREDITS_PER_CHAR)

/** A word's start (seconds) and where it is in the text (UTF-16, like JavaScript and NSRange). */
export interface WordTiming {
  t: number
  i: number
  n: number
}

export interface Clip {
  mp3: Buffer
  words: WordTiming[]
  duration: number
}

export class ElevenError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** ElevenLabs refused for a reason that won't go away by retrying (plan, permissions, blocked). */
    readonly permanent = false,
  ) {
    super(message)
  }
}

async function call(path: string, init: RequestInit = {}, timeoutMs = 15_000) {
  const key = process.env.ELEVENLABS_API_KEY
  if (!key) throw new ElevenError("ElevenLabs isn't set up.", 503, true)
  const res = await fetch(`${API}${path}`, { ...init, headers: { "xi-api-key": key, "content-type": "application/json", ...init.headers }, signal: AbortSignal.timeout(timeoutMs) })
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { detail?: { message?: string; status?: string } | string } | null
    const detail = typeof body?.detail === "string" ? body.detail : (body?.detail?.message ?? `ElevenLabs returned ${res.status}`)
    throw new ElevenError(detail, res.status, res.status === 401 || res.status === 402 || res.status === 403)
  }
  return res
}

/**
 * Word timings from ElevenLabs' per-character alignment, placed on the text as
 * sent: each word's start is the start time of its first character.
 */
export function wordTimings(text: string, chars: string[], starts: number[]): WordTiming[] {
  const words: WordTiming[] = []
  let k = 0 // position in the alignment
  for (const m of text.matchAll(/\S+/g)) {
    // Find the word's first character in the alignment (it may normalise spaces or punctuation).
    const first = m[0][0]
    let j = k
    while (j < chars.length && chars[j] !== first) j++
    if (j >= chars.length) break
    words.push({ t: starts[j] ?? 0, i: m.index!, n: m[0].length })
    k = j + 1
  }
  return words
}

/** Speech for `text` in `voice`, with word timings. */
export async function synthesize(text: string, voice = DEFAULT_VOICE): Promise<Clip> {
  const res = await call(`/v1/text-to-speech/${encodeURIComponent(voice)}/with-timestamps?output_format=mp3_44100_64`, {
    method: "POST",
    body: JSON.stringify({ text, model_id: ELEVEN_MODEL, voice_settings: { stability: 0.5, similarity_boost: 0.75, speed: 1 } }),
  })
  const j = (await res.json()) as { audio_base64: string; alignment?: { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] } }
  const a = j.alignment
  return {
    mp3: Buffer.from(j.audio_base64, "base64"),
    words: a ? wordTimings(text, a.characters, a.character_start_times_seconds) : [],
    duration: a?.character_end_times_seconds.at(-1) ?? 0,
  }
}

/** Credits used and allowed this period, and when they reset. */
export async function subscription(): Promise<{ used: number; limit: number; resetsAt: string | null; tier: string }> {
  const j = (await (await call("/v1/user/subscription")).json()) as { character_count: number; character_limit: number; next_character_count_reset_unix?: number; tier?: string }
  return { used: j.character_count, limit: j.character_limit, resetsAt: j.next_character_count_reset_unix ? new Date(j.next_character_count_reset_unix * 1000).toISOString() : null, tier: j.tier ?? "unknown" }
}

export interface VoiceInfo {
  id: string
  name: string
  /** "Mature, Reassuring, Confident". */
  style: string
  gender: string
  accent: string
  preview: string | null
}

/** The voices this plan can use from the API: built-in ones on free, plus any added voices on paid plans. */
export async function voices(paid: boolean): Promise<VoiceInfo[]> {
  const j = (await (await call("/v2/voices?page_size=100")).json()) as {
    voices: { voice_id: string; name: string; category?: string; labels?: Record<string, string>; preview_url?: string }[]
  }
  return j.voices
    .filter((v) => paid || v.category === "premade")
    .map((v) => {
      const [name, style = ""] = v.name.split(/\s+-\s+/, 2)
      return { id: v.voice_id, name: name.trim(), style: style.trim(), gender: v.labels?.gender ?? "", accent: v.labels?.accent ?? "", preview: v.preview_url ?? null }
    })
}
