import { getDb } from "@/lib/db/mongo"
import { hitLimit } from "@/lib/db/rate-limit"
import { pairingPaused, redeemPairCode } from "@/lib/server/calls"
import { clientIp, jsonError } from "@/lib/server/http"
import { buildWorkspace } from "@/lib/server/workspace"

/**
 * POST /api/device/pair {code, name}: the iPhone app trades the code shown on
 * the web for its own token. Rate limited per IP: a six-digit code must not be
 * guessable.
 */
export async function POST(req: Request) {
  const db = await getDb().catch(() => null)
  if (!db) return jsonError(503, "Vaani's database is unavailable. Please try again shortly.")
  if (await pairingPaused(db)) return jsonError(429, "Pairing is paused for a few minutes because of too many wrong codes. Try again in 15 minutes.")
  if (!(await hitLimit(db, "pair", clientIp(req), 10, 15 * 60_000)).ok) return jsonError(429, "Too many attempts. Wait a few minutes and try again.")
  const body = (await req.json().catch(() => null)) as { code?: unknown; name?: unknown } | null
  const code = typeof body?.code === "string" ? body.code.replace(/\D/g, "") : ""
  const name = typeof body?.name === "string" ? body.name.trim() : "iPhone"
  const paired = await redeemPairCode(db, code, name)
  if (!paired) return jsonError(400, "That code didn't work. Codes last ten minutes; make a new one in Vaani on the web.")
  const owner = buildWorkspace(paired.session).owner()
  return Response.json({ token: paired.token, owner: { name: owner.name }, mode: paired.session.google ? "google" : "demo", timeZone: paired.session.timeZone })
}
