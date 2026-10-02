import { after } from "next/server"
import { collections, getDb } from "@/lib/db/mongo"
import { joinAgent, toolSecret, twimlFor } from "@/lib/server/outbound"
import { sorryTwiml, twilioConfig, validScriptToken, validTwilioSignature } from "@/lib/voice/twilio"

export const maxDuration = 30

/** POST (or GET) /api/voice/twiml/:id: Twilio fetches this when the person answers; it hands the call to the agent. Signed by Twilio. */
async function handle(req: Request, id: string) {
  const tw = twilioConfig()
  const form = req.method === "POST" ? (Object.fromEntries((await req.formData().catch(() => new FormData())).entries()) as Record<string, string>) : {}
  // Twilio signs the URL it requested; behind a proxy, rebuild it from the forwarded host too.
  const given = new URL(req.url)
  const forwarded = `${req.headers.get("x-forwarded-proto") ?? given.protocol.replace(":", "")}://${req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? given.host}${given.pathname}${given.search}`
  const signature = req.headers.get("x-twilio-signature")
  // Twilio's signature when there is one; otherwise the token in the URL only we and Twilio know (trial accounts don't sign).
  const ok = (Boolean(tw) && [req.url, forwarded].some((u) => validTwilioSignature(tw!.token, u, form, signature))) || validScriptToken(id, toolSecret() ?? undefined, given.searchParams.get("k"))
  const db = await getDb().catch(() => null)
  // What Twilio actually sent, for the call's record (trial accounts hide Twilio's own debugger).
  if (db && /^oc_[a-f0-9]{12}$/.test(id)) {
    await collections(db)
      .outboundCalls.updateOne({ _id: id }, { $push: { hits: { $each: [{ at: new Date(), method: req.method, ok, signed: Boolean(signature), url: forwarded, status: form.CallStatus ?? null }], $slice: -10 } } })
      .catch(() => null)
  }
  if (!ok) return new Response("Unauthorized.", { status: 401 })
  try {
    const xml = await twimlFor(db!, id, form)
    // The conference path: the person is in the room; the agent dials in right after this answer goes out.
    if (xml.includes("<Conference")) after(() => joinAgent(db!, id))
    return new Response(xml, { headers: { "content-type": "text/xml" } })
  } catch (err) {
    console.error("[vaani] twiml failed:", err instanceof Error ? err.message : err)
    return new Response(sorryTwiml(), { headers: { "content-type": "text/xml" } })
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(req, (await params).id)
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(req, (await params).id)
}
