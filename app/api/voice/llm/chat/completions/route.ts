import { timingSafeEqual } from "node:crypto"
import { after } from "next/server"
import { collections, getDb } from "@/lib/db/mongo"
import { jsonError } from "@/lib/server/http"
import { toolSecret } from "@/lib/server/outbound"
import { voiceLlmAllowed } from "@/lib/server/voice-limits"

export const maxDuration = 60

const GROQ = "https://api.groq.com/openai/v1/chat/completions"
const MODEL = () => process.env.VOICE_AGENT_MODEL || "openai/gpt-oss-120b"
const FALLBACK = "openai/gpt-oss-20b"
/** How long a model may take to start answering before the next one is asked. */
const START_MS = 8_000
/** Only the fields Groq's chat completions take; anything else the agent platform adds is dropped. */
const KEEP = ["messages", "tools", "tool_choice", "temperature", "max_tokens", "max_completion_tokens", "top_p", "stop", "seed", "stream_options", "parallel_tool_calls"] as const

function authorized(req: Request): boolean {
  const secret = toolSecret()
  const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "")
  const given = bearer || req.headers.get("x-vaani-key") || ""
  if (!secret || !given) return false
  const a = Buffer.from(given)
  const b = Buffer.from(secret)
  return a.length === b.length && timingSafeEqual(a, b)
}

async function note(kind: string, detail: string) {
  try {
    const db = await getDb()
    await collections(db).voiceSetup.updateOne({ _id: "eleven" }, { $set: { lastLlm: { kind, detail: detail.slice(0, 800), at: new Date() } } })
  } catch {
    // diagnostics only
  }
}

/**
 * POST /api/voice/llm/chat/completions: the phone agent's brain, OpenAI-style,
 * served by Groq. In the middle so the request is trimmed to what Groq accepts
 * and a failure is recorded where we can read it.
 */
export async function POST(req: Request) {
  if (!authorized(req)) return jsonError(401, "Unauthorized.")
  const key = process.env.GROQ_API_KEY
  if (!key) return jsonError(503, "No model key.")
  const incoming = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!incoming || !Array.isArray(incoming.messages)) return jsonError(400, "Bad request.")
  // Every turn of every conversation costs model quota shared with the app: capped per minute and per day.
  const allowed = await getDb()
    .then((db) => voiceLlmAllowed(db))
    .catch(() => true)
  if (!allowed) return jsonError(429, "The phone agent is at its limit right now.")
  const body: Record<string, unknown> = { stream: true }
  for (const k of KEEP) if (incoming[k] !== undefined) body[k] = incoming[k]
  if (Array.isArray(body.tools) && body.tools.length === 0) delete body.tools
  if (body.max_completion_tokens !== undefined && body.max_tokens === undefined) body.max_tokens = body.max_completion_tokens
  delete body.max_completion_tokens

  // On a phone call every second shows: the reasoning models think briefly and keep the thinking out of the stream.
  // A model that hasn't started answering within START_MS is left for the next, so a hang is never a long silence.
  const ask = async (model: string): Promise<Response> => {
    const controller = new AbortController()
    const whole = setTimeout(() => controller.abort(), 45_000)
    const start = setTimeout(() => controller.abort(), START_MS)
    try {
      return await fetch(GROQ, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ ...body, model, ...(model.includes("gpt-oss") && { reasoning_effort: "low", reasoning_format: "hidden" }) }),
        signal: controller.signal,
      })
    } catch (err) {
      clearTimeout(whole)
      return new Response(JSON.stringify({ error: err instanceof Error ? err.message : "unreachable" }), { status: 504 })
    } finally {
      clearTimeout(start)
    }
  }
  // Diagnostics are written after the answer, never in its way.
  const later = (kind: string, detail: string) => {
    try {
      after(() => note(kind, detail))
    } catch {
      void note(kind, detail)
    }
  }
  let res = await ask(MODEL())
  if (!res.ok) {
    later(`groq ${res.status} (${MODEL()})`, await res.text().catch(() => ""))
    res = await ask(FALLBACK)
    if (!res.ok) {
      const second = await res.text().catch(() => "")
      later(`groq ${res.status} (${FALLBACK})`, second)
      return new Response(second || "Model failed.", { status: res.status === 429 ? 429 : 502, headers: { "content-type": "application/json" } })
    }
  }
  return new Response(res.body, { status: 200, headers: { "content-type": res.headers.get("content-type") ?? "text/event-stream", "cache-control": "no-cache" } })
}
