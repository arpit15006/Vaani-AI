import { getDb } from "@/lib/db/mongo"
import { hitLimit } from "@/lib/db/rate-limit"
import { clientIp, jsonError } from "@/lib/server/http"
import { startTalk, TalkError } from "@/lib/server/outbound"

export const maxDuration = 30

/** POST /api/talk/:token: the talk page starts a conversation (a one-time URL to the agent, with this call's variables). */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const db = await getDb()
  if (!(await hitLimit(db, "talk-ip", clientIp(req), 30, 60 * 60_000)).ok) return jsonError(429, "Too many tries. Wait a little.")
  try {
    return Response.json(await startTalk(db, token), { headers: { "Cache-Control": "no-store" } })
  } catch (err) {
    if (err instanceof TalkError) return jsonError(err.status, err.message)
    console.error("[vaani] talk start failed:", err instanceof Error ? err.message : err)
    return jsonError(503, "Vaani can't talk right now. Try again in a minute.")
  }
}
