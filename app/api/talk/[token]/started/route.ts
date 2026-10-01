import { getDb } from "@/lib/db/mongo"
import { jsonError } from "@/lib/server/http"
import { talkStarted } from "@/lib/server/outbound"

/** POST /api/talk/:token/started {conversationId}: the browser connected, so the conversation can be followed to its end. */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const body = (await req.json().catch(() => null)) as { conversationId?: unknown } | null
  const ok = await talkStarted(await getDb(), token, body?.conversationId)
  return ok ? Response.json({ ok }) : jsonError(404, "Not found.")
}
