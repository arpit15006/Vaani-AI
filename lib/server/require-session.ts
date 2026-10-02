import type { Db } from "mongodb"
import { getDb } from "@/lib/db/mongo"
import type { SessionDoc } from "@/lib/db/schema"
import { touchSession } from "@/lib/db/sessions"
import { isCrossSite, jsonError, readSessionId } from "./http"

/** Shared guard for small JSON endpoints: same-origin, live session, DB up. */
export async function requireSession(req: Request): Promise<{ db: Db; session: SessionDoc } | Response> {
  if (req.method !== "GET" && isCrossSite(req)) return jsonError(403, "Cross-site request blocked.")
  const sessionId = await readSessionId()
  if (!sessionId) return jsonError(401, "No session. Reload the page.")
  let db
  try {
    db = await getDb()
  } catch {
    return jsonError(503, "Vaani's database is unavailable. Please try again shortly.")
  }
  const session = await touchSession(db, sessionId).catch(() => undefined)
  if (session === undefined) return jsonError(503, "Vaani's database is unavailable. Please try again shortly.")
  if (!session) return jsonError(401, "Your session expired. Reload the page.")
  return { db, session }
}
