import { timingSafeEqual } from "node:crypto"
import { getDb } from "@/lib/db/mongo"
import { jsonError } from "@/lib/server/http"
import { runVoiceSetup } from "@/lib/server/voice-setup"
import { AgentsError } from "@/lib/voice/eleven-agents"

export const maxDuration = 60

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET
  const given = req.headers.get("authorization") ?? ""
  const expected = `Bearer ${secret}`
  return Boolean(secret) && given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected))
}

/**
 * POST /api/voice/setup {baseUrl?, twilio?: {sid, token, number}, llm?, voiceId?, force?}:
 * creates or updates the phone agent at ElevenLabs. Operator-only (CRON_SECRET);
 * Twilio credentials are passed through once and never stored here.
 */
export async function POST(req: Request) {
  if (!authorized(req)) return jsonError(401, "Unauthorized.")
  const body = (await req.json().catch(() => ({}))) as { baseUrl?: unknown; twilio?: { sid?: unknown; token?: unknown; number?: unknown }; llm?: unknown; voiceId?: unknown; force?: unknown }
  const baseUrl = typeof body.baseUrl === "string" ? body.baseUrl : new URL(req.url).origin
  const t = body.twilio
  const twilio = t && typeof t.sid === "string" && typeof t.token === "string" && typeof t.number === "string" ? { sid: t.sid, token: t.token, number: t.number } : undefined
  try {
    const db = await getDb()
    const r = await runVoiceSetup(db, { baseUrl, twilio, llm: typeof body.llm === "string" ? body.llm : undefined, voiceId: typeof body.voiceId === "string" ? body.voiceId : undefined, force: body.force === true })
    const { secretIds: _secrets, ...setup } = r.setup
    void _secrets
    return Response.json({ setup, steps: r.steps })
  } catch (err) {
    const message = err instanceof Error ? err.message : "Setup failed."
    console.error("[vaani] voice setup failed:", message)
    return jsonError(err instanceof AgentsError ? 502 : 400, message)
  }
}
