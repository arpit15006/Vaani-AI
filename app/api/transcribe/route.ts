import { transcribe } from "ai"
import { getTranscriptionModel } from "@/lib/agent/model"
import { getDb } from "@/lib/db/mongo"
import { hitLimit } from "@/lib/db/rate-limit"
import { touchSession } from "@/lib/db/sessions"
import { clientIp, isCrossSite, jsonError, readSessionId } from "@/lib/server/http"
import { cleanTranscript, echoesPrompt, wavRms } from "@/lib/voice/transcript"
import { isLangCode, LANGS } from "@/lib/voice/languages"

export const maxDuration = 30

// 16 kHz mono 16-bit WAV is 32 KB/s, so 2 MB is about a minute of speech.
const MAX_AUDIO_BYTES = 2_000_000
const MIN_AUDIO_BYTES = 8_000 // under ~0.25 s is a click, not a sentence
const MIN_RMS = 0.005 // roughly -46 dBFS; quieter than this is room noise
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
// Groq's free Whisper tier allows 2,000 requests a day for the whole app.
const DAILY_STT_LIMIT = Number(process.env.DAILY_STT_LIMIT) || 1500

// Whisper's prompt conditions spelling and script: Roman-script Hinglish here
// nudges Hindi speech toward the script the chat uses. It's small talk, not a
// command, so it can't be mistaken for a request if Whisper echoes it on noise.
const STYLE_PROMPT = "Namaste, main Vaani hoon. Aap kaise hain? Haan ji, main bilkul theek hoon, aapka din kaisa chal raha hai?"

export async function POST(req: Request) {
  if (isCrossSite(req)) return jsonError(403, "Cross-site request blocked.")
  if (!process.env.GROQ_API_KEY) return jsonError(503, "Voice isn't configured yet: GROQ_API_KEY is missing.")

  const sessionId = await readSessionId()
  if (!sessionId) return jsonError(401, "No session. Reload the page.")

  const form = await req.formData().catch(() => null)
  const audio = form?.get("audio")
  const lang = form?.get("language")
  const language = isLangCode(lang) ? LANGS[lang] : LANGS.auto
  if (!(audio instanceof Blob)) return jsonError(400, "Expected an audio file.")
  if (audio.size > MAX_AUDIO_BYTES) return jsonError(413, "That recording is too long. Keep it under a minute.")
  if (audio.size < MIN_AUDIO_BYTES) return Response.json({ text: "" })
  const bytes = new Uint8Array(await audio.arrayBuffer())
  const rms = wavRms(bytes)
  if (rms !== null && rms < MIN_RMS) return Response.json({ text: "" }) // silent: don't spend quota

  let db
  try {
    db = await getDb()
  } catch {
    return jsonError(503, "Vaani's database is unavailable. Please try again shortly.")
  }
  if (!(await touchSession(db, sessionId))) return jsonError(401, "Your demo session expired. Reload the page.")

  const [perIp, perSession, global] = await Promise.all([
    hitLimit(db, "stt-ip", clientIp(req), 20, MINUTE),
    hitLimit(db, "stt-session", sessionId, 150, DAY),
    hitLimit(db, "stt-global", "all", DAILY_STT_LIMIT, DAY),
  ])
  if (!perIp.ok) return jsonError(429, "Too many voice messages. Take a breath and try again.", { "Retry-After": String(perIp.retryAfterS) })
  if (!perSession.ok || !global.ok) return jsonError(429, "Voice has hit today's free limit. You can still type!")

  try {
    const result = await transcribe({
      model: getTranscriptionModel(),
      audio: bytes,
      // A chosen language tells Whisper what to expect; the Hinglish style prompt only helps Hindi/auto.
      providerOptions: {
        groq: {
          temperature: 0,
          ...(language.whisper && { language: language.whisper }),
          ...((language.code === "auto" || language.code === "hi") && { prompt: STYLE_PROMPT }),
        },
      },
      maxRetries: 1,
    })
    const text = cleanTranscript(result.text)
    return Response.json({ text: echoesPrompt(text, STYLE_PROMPT) ? "" : text, language: result.language ?? null })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error("[vaani] transcription failed:", message)
    if (/429|rate.?limit/i.test(message)) return jsonError(429, "Voice has hit its free limit for now. You can still type!")
    return jsonError(502, "Couldn't transcribe that. Please try again.")
  }
}
