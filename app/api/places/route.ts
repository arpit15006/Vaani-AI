import { requireCaller } from "@/lib/server/caller"
import { jsonError } from "@/lib/server/http"
import { activePlaceReminders, publicPlaceReminder, setPlaceReminder, setPlaces } from "@/lib/server/places"

/** GET /api/places: the place names the iPhone saved, and the reminders waiting for a place. */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const reminders = await activePlaceReminders(ctx.db, ctx.session._id)
  return Response.json({ places: ctx.session.places ?? [], reminders: reminders.map(publicPlaceReminder) }, { headers: { "Cache-Control": "no-store" } })
}

/**
 * POST /api/places {names}: the iPhone's saved place names (never where they are).
 * POST /api/places {id, status}: a reminder armed by the phone, shown, or cancelled.
 */
export async function POST(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const body = (await req.json().catch(() => null)) as { names?: unknown; id?: unknown; status?: unknown } | null
  if (Array.isArray(body?.names)) {
    if (!ctx.deviceId) return jsonError(400, "Places are saved in the iPhone app.")
    return Response.json({ places: await setPlaces(ctx.db, ctx.session._id, body.names.filter((n): n is string => typeof n === "string")) })
  }
  if (typeof body?.id !== "string" || !/^pl_[a-f0-9]{12}$/.test(body.id)) return jsonError(400, "Which reminder?")
  if (body.status !== "armed" && body.status !== "done" && body.status !== "cancelled") return jsonError(400, "Armed, done or cancelled?")
  const r = await setPlaceReminder(ctx.db, ctx.session._id, body.id, body.status)
  if (!r) return jsonError(404, "No such reminder.")
  return Response.json(publicPlaceReminder(r))
}
