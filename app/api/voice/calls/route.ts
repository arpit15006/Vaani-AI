import { requireCaller } from "@/lib/server/caller"
import { listCalls, publicCall, voiceStatus } from "@/lib/server/outbound"

/** GET /api/voice/calls: whether calls can be made for this account, the minutes left, and the recent calls. */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const [status, calls] = await Promise.all([voiceStatus(ctx.db, ctx.session), listCalls(ctx.db, ctx.session)])
  return Response.json({ ...status, calls: calls.map(publicCall) }, { headers: { "Cache-Control": "no-store" } })
}
