import { collections } from "@/lib/db/mongo"
import { requireCaller } from "@/lib/server/caller"
import { jsonError } from "@/lib/server/http"
import { moneyOn } from "@/lib/server/money"

/** GET /api/money: whether the weekly spending summary is on (off unless turned on). */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  return Response.json({ enabled: moneyOn(ctx.session), connected: Boolean(ctx.session.google) }, { headers: { "Cache-Control": "no-store" } })
}

/** POST /api/money {enabled}: a summary of the week's bank and UPI alerts every Sunday evening. */
export async function POST(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const body = (await req.json().catch(() => null)) as { enabled?: unknown } | null
  if (typeof body?.enabled !== "boolean") return jsonError(400, "On or off?")
  await collections(ctx.db).sessions.updateOne({ _id: ctx.session._id }, { $set: { money: { enabled: body.enabled } } })
  return Response.json({ enabled: body.enabled })
}
