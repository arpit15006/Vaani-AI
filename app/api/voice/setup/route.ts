import { timingSafeEqual } from "node:crypto"
import { getDb } from "@/lib/db/mongo"
import { jsonError } from "@/lib/server/http"
import { collections } from "@/lib/db/mongo"
import { OutboundError, publicCall, startCall } from "@/lib/server/outbound"
import { runVoiceSetup } from "@/lib/server/voice-setup"
import { buildWorkspace } from "@/lib/server/workspace"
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
  const body = (await req.json().catch(() => ({}))) as { baseUrl?: unknown; twilio?: { sid?: unknown; token?: unknown; number?: unknown }; llm?: unknown; voiceId?: unknown; force?: unknown; testCall?: { email?: unknown; to?: unknown; name?: unknown; message?: unknown } }
  // An operator's test: one short call to a number, for the connected account with this email.
  if (body.testCall) {
    const t = body.testCall
    if (typeof t.email !== "string" || typeof t.to !== "string") return jsonError(400, "testCall needs email and to.")
    const db = await getDb()
    const session = await collections(db).sessions.findOne({ "google.email": t.email.toLowerCase() }, { sort: { lastSeenAt: -1 } })
    if (!session) return jsonError(404, "No connected session for that email.")
    try {
      const call = await startCall(
        db,
        session,
        { name: typeof t.name === "string" ? t.name : "Arpit", phone: t.to, purpose: "message", message: typeof t.message === "string" ? t.message : "This is a test call from Vaani. If you can hear me, the line works. Say anything, then goodbye." },
        { workspace: buildWorkspace(session), timeZone: session.timeZone },
      )
      return Response.json({ call: publicCall(call) })
    } catch (err) {
      return jsonError(err instanceof OutboundError ? err.status : 500, err instanceof Error ? err.message : "Failed.")
    }
  }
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
