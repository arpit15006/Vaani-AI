import { getDb } from "@/lib/db/mongo"
import { resetSession, touchSession } from "@/lib/db/sessions"
import { isCrossSite, jsonError, readSessionId, safeTimeZone } from "@/lib/server/http"
import { sessionPayload } from "@/lib/server/session-payload"

/** Reseed the sandbox and delete the visitor's chats. */
export async function POST(req: Request) {
  if (isCrossSite(req)) return jsonError(403, "Cross-site request blocked.")
  const body = await req.json().catch(() => ({}))
  const timeZone = safeTimeZone(body?.timezone)

  const sessionId = await readSessionId()
  if (!sessionId) return jsonError(401, "No session. Reload the page.")

  const db = await getDb()
  const session = await touchSession(db, sessionId)
  if (!session) return jsonError(401, "Session expired. Reload the page.")

  const workspace = await resetSession(db, sessionId, timeZone)
  return Response.json({ ...(await sessionPayload(db, { ...session, workspace })), chat: { id: crypto.randomUUID(), messages: [] } })
}
