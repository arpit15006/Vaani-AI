import { getDb } from "@/lib/db/mongo"
import { hitLimit } from "@/lib/db/rate-limit"
import { createSession, touchSession } from "@/lib/db/sessions"
import { clientIp, isCrossSite, isValidTimeZoneOrNull, jsonError, readSessionId, safeTimeZone, writeSessionCookie } from "@/lib/server/http"
import { sessionPayload } from "@/lib/server/session-payload"
import { sendDueEmails } from "@/lib/server/actions"
import { after } from "next/server"

/**
 * Start or resume the visitor's session. Returns their sandbox and their most
 * recent chat so a page reload picks up where they left off.
 */
export async function POST(req: Request) {
  if (isCrossSite(req)) return jsonError(403, "Cross-site request blocked.")
  const body = await req.json().catch(() => ({}))
  const timeZone = safeTimeZone(body?.timezone)

  let db
  try {
    db = await getDb()
  } catch (err) {
    console.error("[vaani] database unavailable:", err instanceof Error ? err.message : err)
    return jsonError(503, "Vaani's database is unavailable. Please try again shortly.")
  }

  const existingId = await readSessionId()
  // A missing time zone keeps the session's (and its push subscriptions') rather than resetting them to UTC.
  let session = existingId ? await touchSession(db, existingId, isValidTimeZoneOrNull(body?.timezone) ?? undefined) : null

  if (!session) {
    const limit = await hitLimit(db, "new-session", clientIp(req), 30, 60 * 60 * 1000)
    if (!limit.ok) return jsonError(429, "Too many new sessions from your network. Try again later.", { "Retry-After": String(limit.retryAfterS) })
    session = await createSession(db, timeZone)
    await writeSessionCookie(session._id)
  }

  // Catch-up: if a scheduled email's server-side send was cut short, finish it now.
  const sid = session._id
  after(() => sendDueEmails(db, sid).catch(() => {}))
  return Response.json(await sessionPayload(db, session))
}
