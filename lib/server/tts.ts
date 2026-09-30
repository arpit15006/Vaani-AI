// Who gets the realistic voice, and how the free credits are spent. Only a
// Google-connected account gets it (never the demo workspace): for the morning
// call while credits last, and for chat until a reserve is left for calls.
// Every sentence is cached, so
// repeated lines ("Is this a good time for your briefing?") are free. When it
// can't be used, callers get a reason and fall back to the device voice.

import { createHash } from "node:crypto"
import { Binary, type Db } from "mongodb"
import { collections } from "@/lib/db/mongo"
import { hitLimit } from "@/lib/db/rate-limit"
import type { SessionDoc } from "@/lib/db/schema"
import { cached } from "@/lib/db/tool-cache"
import { creditCost, DEFAULT_VOICE, ELEVEN_MODEL, ElevenError, elevenConfigured, subscription, synthesize, voices, type VoiceInfo, type WordTiming } from "@/lib/tts/elevenlabs"

export type TtsPurpose = "call" | "chat"

const DAY = 24 * 60 * 60_000
const AUDIO_TTL_MS = 14 * DAY
export const MAX_TTS_CHARS = 500
/** Chat keeps this share of the month's credits in reserve for calls. */
const CHAT_RESERVE = 0.2
const OWNER_DAILY = 800
const QUOTA_KEY = "eleven:quota"
const DOWN_KEY = "eleven:down"
export const ATTRIBUTION = "Voice by ElevenLabs"

export class TtsUnavailable extends Error {}

const quota = (db: Db) => cached(db, QUOTA_KEY, 60_000, subscription)
const isOwner = (session: SessionDoc) => Boolean(session.google)

async function allowedVoices(db: Db): Promise<VoiceInfo[]> {
  const q = await quota(db)
  return cached(db, `eleven:voices:${q.tier === "free" ? "free" : "paid"}`, DAY, () => voices(q.tier !== "free"))
}

/** Why this session can't use the realistic voice for this, or null if it can. */
async function refusal(db: Db, session: SessionDoc, purpose: TtsPurpose, cost: number): Promise<string | null> {
  if (!elevenConfigured()) return "The realistic voice isn't set up on this server."
  const down = await collections(db).toolCache.findOne({ _id: DOWN_KEY, expiresAt: { $gt: new Date() } })
  if (down) return String(down.value)
  // The demo workspace never gets it: the credits are for the connected account's own calls and chats.
  if (!isOwner(session)) return "The realistic voice is for connected Google accounts."
  const q = await quota(db)
  const left = q.limit - q.used - cost
  if (left < 0) return "This month's realistic-voice credits are used up."
  if (purpose === "chat" && left < q.limit * CHAT_RESERVE) return "Saving the rest of this month's realistic-voice credits for your calls."
  return null
}

/** For the voice pickers: whether it's available to this session, the voices, and the credits left. */
export async function ttsStatus(db: Db, session: SessionDoc) {
  if (!elevenConfigured()) return { available: false, reason: "The realistic voice isn't set up on this server.", voices: [], defaultVoice: DEFAULT_VOICE, attribution: ATTRIBUTION }
  if (!isOwner(session)) return { available: false, reason: "The realistic voice is for connected Google accounts.", voices: [], defaultVoice: DEFAULT_VOICE, attribution: ATTRIBUTION }
  try {
    const [q, list] = await Promise.all([quota(db), allowedVoices(db)])
    const chat = await refusal(db, session, "chat", 0)
    const call = await refusal(db, session, "call", 0)
    return {
      available: !chat || !call,
      forCalls: !call,
      forChat: !chat,
      reason: call && chat ? call : null,
      voices: list,
      defaultVoice: DEFAULT_VOICE,
      credits: { used: q.used, limit: q.limit, resetsAt: q.resetsAt, tier: q.tier },
      attribution: ATTRIBUTION,
    }
  } catch (err) {
    return { available: false, reason: err instanceof Error ? err.message : "ElevenLabs is unreachable.", voices: [], defaultVoice: DEFAULT_VOICE, attribution: ATTRIBUTION }
  }
}

/**
 * One sentence (or a few) in the realistic voice: from the cache, or made now
 * if this session may spend credits on it. Throws TtsUnavailable with a reason
 * the client can show, and falls back to the device voice.
 */
export async function speakRealistic(db: Db, session: SessionDoc, opts: { text: string; purpose: TtsPurpose; voice?: string; now?: Date }): Promise<{ audio: string; words: WordTiming[]; duration: number; voice: string; cached: boolean }> {
  const now = opts.now ?? new Date()
  const text = opts.text.replace(/\s+/g, " ").trim()
  if (!text) throw new TtsUnavailable("Nothing to say.")
  if (text.length > MAX_TTS_CHARS) throw new TtsUnavailable("That's too long for one request.")
  const list = await allowedVoices(db).catch(() => [] as VoiceInfo[])
  const voice = opts.voice && list.some((v) => v.id === opts.voice) ? opts.voice : DEFAULT_VOICE
  const _id = createHash("sha256").update(`${voice}|${ELEVEN_MODEL}|${text}`).digest("base64url")
  const c = collections(db)

  if (!isOwner(session)) throw new TtsUnavailable("The realistic voice is for connected Google accounts.")
  const hit = await c.ttsAudio.findOne({ _id })
  if (hit) return { audio: Buffer.from(hit.mp3.buffer).toString("base64"), words: hit.words, duration: hit.duration, voice, cached: true }

  const cost = creditCost(text)
  const why = await refusal(db, session, opts.purpose, cost)
  if (why) throw new TtsUnavailable(why)
  if (!(await hitLimit(db, "tts", session._id, OWNER_DAILY, DAY, now.getTime())).ok) throw new TtsUnavailable("That's a lot of speech today.")

  let clip
  try {
    clip = await synthesize(text, voice)
  } catch (err) {
    // A refusal that won't change by retrying (plan, permissions, a blocked account): stop asking for a while.
    if (err instanceof ElevenError && err.permanent) {
      await c.toolCache.updateOne({ _id: DOWN_KEY }, { $set: { value: `The realistic voice is unavailable: ${err.message}`, expiresAt: new Date(now.getTime() + 10 * 60_000) } }, { upsert: true })
    }
    throw new TtsUnavailable(err instanceof Error ? err.message : "ElevenLabs didn't answer.")
  }
  // Keep the credit estimate current between checks, so a burst can't overspend.
  await c.toolCache.updateOne({ _id: QUOTA_KEY }, { $inc: { "value.used": cost } }).catch(() => {})
  await c.ttsAudio
    .insertOne({ _id, voice, model: ELEVEN_MODEL, mp3: new Binary(clip.mp3), words: clip.words, duration: clip.duration, chars: text.length, createdAt: now, expiresAt: new Date(now.getTime() + AUDIO_TTL_MS) })
    .catch(() => {})
  return { audio: clip.mp3.toString("base64"), words: clip.words, duration: clip.duration, voice, cached: false }
}
