import { getDb } from "@/lib/db/mongo"
import { forgetGoogleData, touchSession, unlinkGoogle } from "@/lib/db/sessions"
import { revokeGoogle } from "@/lib/google/oauth"
import { isCrossSite, jsonError, readSessionId } from "@/lib/server/http"
import { sessionPayload } from "@/lib/server/session-payload"

/** Revokes Vaani's access at Google and forgets the token. */
export async function POST(req: Request) {
  if (isCrossSite(req)) return jsonError(403, "Cross-site request blocked.")
  const sessionId = await readSessionId()
  if (!sessionId) return jsonError(401, "No session. Reload the page.")
  const db = await getDb()
  const session = await touchSession(db, sessionId)
  if (!session) return jsonError(401, "Session expired. Reload the page.")

  if (session.google) {
    await revokeGoogle(sessionId, session.google.refreshToken)
    await unlinkGoogle(db, sessionId)
    // Everything that came from the account goes with the connection.
    await forgetGoogleData(db, sessionId, session.google.sub)
  }
  return Response.json(await sessionPayload(db, { ...session, google: undefined }))
}
