import { getDb } from "@/lib/db/mongo"
import { jsonError } from "@/lib/server/http"
import { initiationData, toolKeyOk } from "@/lib/server/outbound"

export const maxDuration = 30

/**
 * POST /api/voice/init: ElevenLabs asks, as it answers a call we dialled, what
 * the call is about; the answer is the agent's variables and the user's voice.
 */
export async function POST(req: Request) {
  if (!toolKeyOk(req.headers.get("x-vaani-key"))) return jsonError(401, "Unauthorized.")
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return jsonError(400, "Bad request.")
  try {
    const db = await getDb()
    const data = await initiationData(db, body)
    if (!data) return jsonError(404, "No call is being made right now.")
    return Response.json(data)
  } catch (err) {
    console.error("[vaani] init webhook failed:", err instanceof Error ? err.message : err)
    return jsonError(500, "Failed.")
  }
}
