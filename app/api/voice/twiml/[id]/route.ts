import { getDb } from "@/lib/db/mongo"
import { twimlFor } from "@/lib/server/outbound"
import { sorryTwiml, twilioConfig, validTwilioSignature } from "@/lib/voice/twilio"

export const maxDuration = 30

/** POST /api/voice/twiml/:id: Twilio fetches this when the person answers; it hands the call to the agent. Signed by Twilio. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const tw = twilioConfig()
  const form = Object.fromEntries((await req.formData().catch(() => new FormData())).entries()) as Record<string, string>
  if (!tw || !validTwilioSignature(tw.token, req.url, form, req.headers.get("x-twilio-signature"))) return new Response("Unauthorized.", { status: 401 })
  const { id } = await params
  try {
    const db = await getDb()
    return new Response(await twimlFor(db, id, form), { headers: { "content-type": "text/xml" } })
  } catch (err) {
    console.error("[vaani] twiml failed:", err instanceof Error ? err.message : err)
    return new Response(sorryTwiml(), { headers: { "content-type": "text/xml" } })
  }
}
