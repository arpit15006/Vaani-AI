import { collections } from "@/lib/db/mongo"
import { requireCaller } from "@/lib/server/caller"
import { jsonError } from "@/lib/server/http"
import { wrapSettings } from "@/lib/server/wrapup"

/** GET /api/wrapup: whether the evening wrap-up is on, and at what time. */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  return Response.json(wrapSettings(ctx.session), { headers: { "Cache-Control": "no-store" } })
}

/** POST /api/wrapup {enabled, time: "HH:mm"}: on or off, and when (evenings only: 17:00 to 23:30). */
export async function POST(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const body = (await req.json().catch(() => null)) as { enabled?: unknown; time?: unknown } | null
  const current = wrapSettings(ctx.session)
  const enabled = typeof body?.enabled === "boolean" ? body.enabled : current.enabled
  const time = typeof body?.time === "string" ? body.time : current.time
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || time < "17:00" || time > "23:30") return jsonError(400, "Pick an evening time between 5 PM and 11:30 PM.")
  await collections(ctx.db).sessions.updateOne({ _id: ctx.session._id }, { $set: { wrapUp: { enabled, time } } })
  return Response.json({ enabled, time })
}
