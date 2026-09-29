import { hitLimit } from "@/lib/db/rate-limit"
import { createPairCode } from "@/lib/server/calls"
import { jsonError } from "@/lib/server/http"
import { requireSession } from "@/lib/server/require-session"

/** POST /api/device/code: a six-digit code (and QR link) to pair the iPhone app with this account. */
export async function POST(req: Request) {
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  if (!(await hitLimit(ctx.db, "pair-code", ctx.session._id, 20, 60 * 60_000)).ok) return jsonError(429, "Too many codes. Try again in a bit.")
  const { code, expiresAt } = await createPairCode(ctx.db, ctx.session)
  const server = new URL(req.url).origin
  return Response.json({ code, expiresAt, link: `vaani://pair?code=${code}&server=${encodeURIComponent(server)}` })
}
