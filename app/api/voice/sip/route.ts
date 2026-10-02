import { getDb } from "@/lib/db/mongo"
import { sipDomainTwiml, toolSecret } from "@/lib/server/outbound"
import { sorryTwiml, validScriptToken } from "@/lib/voice/twilio"

export const maxDuration = 30

/** POST /api/voice/sip?k=…: Twilio fetches this when the agent dials into our SIP domain; it joins the call's conference. */
export async function POST(req: Request) {
  if (!validScriptToken("sip-domain", toolSecret() ?? undefined, new URL(req.url).searchParams.get("k"))) return new Response("Unauthorized.", { status: 401 })
  const form = Object.fromEntries((await req.formData().catch(() => new FormData())).entries()) as Record<string, string>
  try {
    const db = await getDb()
    return new Response(await sipDomainTwiml(db, form), { headers: { "content-type": "text/xml" } })
  } catch (err) {
    console.error("[vaani] sip domain script failed:", err instanceof Error ? err.message : err)
    return new Response(sorryTwiml(), { headers: { "content-type": "text/xml" } })
  }
}
