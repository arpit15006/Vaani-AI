import { requireCaller } from "@/lib/server/caller"
import { jsonError } from "@/lib/server/http"
import { cancelReminder, listReminders, publicReminder } from "@/lib/server/reminders"

/** GET /api/reminders: the repeating reminders (the iPhone schedules them itself). */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  return Response.json({ reminders: (await listReminders(ctx.db, ctx.session._id)).map(publicReminder) }, { headers: { "Cache-Control": "no-store" } })
}

/** POST /api/reminders {id, cancel: true}: stops one. */
export async function POST(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const body = (await req.json().catch(() => null)) as { id?: unknown; cancel?: unknown } | null
  if (typeof body?.id !== "string" || body.cancel !== true) return jsonError(400, "Which reminder?")
  if (!(await cancelReminder(ctx.db, ctx.session._id, body.id))) return jsonError(404, "No such reminder.")
  return Response.json({ cancelled: true })
}
