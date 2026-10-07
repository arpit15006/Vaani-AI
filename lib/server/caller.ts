import type { Db } from "mongodb"
import { getDb } from "@/lib/db/mongo"
import { hitLimit } from "@/lib/db/rate-limit"
import type { SessionDoc } from "@/lib/db/schema"
import { createHash } from "node:crypto"
import { redeemDeviceToken } from "./calls"
import { jsonError } from "./http"
import { requireSession } from "./require-session"

/**
 * The web app (session cookie) or the paired iPhone app (Bearer device token).
 * A Bearer request carries no cookies, so it needs no cross-site check.
 */
type Caller = { db: Db; session: SessionDoc; via: "web" | "device"; deviceId?: string }

/** Changes per session in 10 minutes (lists, journal, settings, approvals…): far above any person, low enough that a script can't fill the database. */
export const WRITES_PER_10_MIN = 300

export async function requireCaller(req: Request): Promise<Caller | Response> {
  const ctx = await identify(req)
  if (ctx instanceof Response || req.method === "GET" || req.method === "HEAD") return ctx
  const limit = await hitLimit(ctx.db, "writes", ctx.session._id, WRITES_PER_10_MIN, 10 * 60_000).catch(() => null)
  if (limit && !limit.ok) return jsonError(429, "Too many changes at once. Wait a few minutes and try again.", { "Retry-After": String(limit.retryAfterS) })
  return ctx
}

async function identify(req: Request): Promise<Caller | Response> {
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
