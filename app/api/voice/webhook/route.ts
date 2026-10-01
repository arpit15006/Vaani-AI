import { getDb } from "@/lib/db/mongo"
import { jsonError } from "@/lib/server/http"
import { finishFromWebhook } from "@/lib/server/outbound"
import type { Conversation } from "@/lib/voice/eleven-agents"
import { verifyElevenSignature } from "@/lib/voice/webhook"

export const maxDuration = 30

/**
 * POST /api/voice/webhook: ElevenLabs' post-call webhook (the transcript and
 * analysis, signed with the webhook secret). Optional: the per-minute sweep
 * finds finished calls anyway, this just makes it instant.
 */
export async function POST(req: Request) {
  const secret = process.env.ELEVENLABS_WEBHOOK_SECRET
  if (!secret) return jsonError(503, "Webhook not configured.")
  const raw = await req.text()
  if (raw.length > 2_000_000) return jsonError(413, "Too large.")
  if (!verifyElevenSignature(raw, req.headers.get("elevenlabs-signature"), secret)) return jsonError(401, "Bad signature.")
  let body: { type?: string; data?: Conversation & { conversation_id?: string } } | null = null
  try {
    body = JSON.parse(raw)
  } catch {
    return jsonError(400, "Bad JSON.")
  }
  // Audio and other event types aren't needed; a 200 keeps the webhook healthy.
  if (body?.type !== "post_call_transcription" || !body.data?.conversation_id) return Response.json({ ignored: true })
  try {
    const db = await getDb()
    const known = await finishFromWebhook(db, { ...body.data, status: body.data.status ?? "done" })
    return Response.json({ ok: true, known })
  } catch (err) {
    console.error("[vaani] voice webhook failed:", err instanceof Error ? err.message : err)
    return jsonError(500, "Failed.")
  }
}
