import { saveVoipToken } from "@/lib/server/calls"
import { requireCaller } from "@/lib/server/caller"
import { jsonError } from "@/lib/server/http"

/** POST /api/device/voip {token, env}: the iPhone's PushKit token, so the morning call can ring as a real call. */
export async function POST(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  if (!ctx.deviceId) return jsonError(400, "Only the iPhone app registers for calls.")
  const body = (await req.json().catch(() => null)) as { token?: unknown; env?: unknown } | null
  const token = typeof body?.token === "string" && /^[0-9a-f]{64,200}$/i.test(body.token) ? body.token.toLowerCase() : null
  if (!token) return jsonError(400, "Invalid token.")
  await saveVoipToken(ctx.db, ctx.deviceId, token, body?.env === "production" ? "production" : "development")
  return Response.json({ saved: true })
}
