import { getDb } from "@/lib/db/mongo"
import { jsonError } from "@/lib/server/http"
import { OutboundError, toolCheckTime, toolKeyOk, toolReportOutcome } from "@/lib/server/outbound"

export const maxDuration = 30

/**
 * POST /api/voice/tools/:name: what the phone agent calls while on the line
 * (check_time, report_outcome). Authenticated by the shared key the setup
 * stored with the provider; the body names the call.
 */
export async function POST(req: Request, { params }: { params: Promise<{ name: string }> }) {
  if (!toolKeyOk(req.headers.get("x-vaani-key"))) return jsonError(401, "Unauthorized.")
  const { name } = await params
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return jsonError(400, "Bad request.")
  try {
    const db = await getDb()
    if (name === "check_time") return Response.json(await toolCheckTime(db, body))
    if (name === "report_outcome") return Response.json(await toolReportOutcome(db, body))
    return jsonError(404, "Unknown tool.")
  } catch (err) {
    // The agent reads the body back to the person; keep it something she can say.
    if (err instanceof OutboundError) return Response.json({ error: err.message, say: err.status === 409 ? "The call is already over." : "I can't check that right now; say you'll get back to them." }, { status: err.status })
    console.error("[vaani] voice tool failed:", err instanceof Error ? err.message : err)
    return Response.json({ error: "failed", say: "I can't check that right now; say you'll get back to them." }, { status: 500 })
  }
}
