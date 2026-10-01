import { getDb } from "@/lib/db/mongo"
import { carrierUpdateBySid } from "@/lib/server/outbound"
import { twilioConfig, validTwilioSignature, type TwilioCallStatus } from "@/lib/voice/twilio"

export const maxDuration = 30

const STATUSES = new Set(["queued", "ringing", "in-progress", "completed", "busy", "no-answer", "failed", "canceled"])

/** POST /api/voice/status: Twilio's word on a call we dialled (no answer, busy, over). Signed by Twilio. */
export async function POST(req: Request) {
  const tw = twilioConfig()
  const form = Object.fromEntries((await req.formData().catch(() => new FormData())).entries()) as Record<string, string>
  if (!tw || !validTwilioSignature(tw.token, req.url, form, req.headers.get("x-twilio-signature"))) return new Response("Unauthorized.", { status: 401 })
  const status = form.CallStatus
  if (!form.CallSid || !STATUSES.has(status)) return new Response("", { status: 204 })
  try {
    const db = await getDb()
    await carrierUpdateBySid(db, form.CallSid, status as TwilioCallStatus)
  } catch (err) {
    console.error("[vaani] status callback failed:", err instanceof Error ? err.message : err)
  }
  return new Response("", { status: 204 })
}
