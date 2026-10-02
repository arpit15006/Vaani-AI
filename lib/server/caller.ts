import type { Db } from "mongodb"
import { getDb } from "@/lib/db/mongo"
import type { SessionDoc } from "@/lib/db/schema"
import { createHash } from "node:crypto"
import { redeemDeviceToken } from "./calls"
import { jsonError } from "./http"
import { requireSession } from "./require-session"

/**
 * The web app (session cookie) or the paired iPhone app (Bearer device token).
 * A Bearer request carries no cookies, so it needs no cross-site check.
 */
export async function requireCaller(req: Request): Promise<{ db: Db; session: SessionDoc; via: "web" | "device"; deviceId?: string } | Response> {
  const bearer = req.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1]
  if (!bearer) {
    const ctx = await requireSession(req)
    return ctx instanceof Response ? ctx : { ...ctx, via: "web" }
  }
  let db
  try {
    db = await getDb()
  } catch {
    return jsonError(503, "Vaani's database is unavailable. Please try again shortly.")
  }
  const session = await redeemDeviceToken(db, bearer).catch(() => undefined)
  if (session === undefined) return jsonError(503, "Vaani's database is unavailable. Please try again shortly.")
  if (!session) return jsonError(401, "This phone isn't paired any more. Pair it again from Vaani on the web.")
  return { db, session, via: "device", deviceId: createHash("sha256").update(bearer).digest("base64url") }
}
