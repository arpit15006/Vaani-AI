import { nextCall, isTime, validDays } from "@/lib/calls/schedule"
import { getCallSettings, saveCallSettings } from "@/lib/server/calls"
import { requireCaller } from "@/lib/server/caller"
import { ipCity, isValidTimeZoneOrNull, jsonError } from "@/lib/server/http"
import { nowLocal } from "@/lib/time"

const withNext = (s: Awaited<ReturnType<typeof getCallSettings>>) => ({ ...s, next: s.enabled ? nextCall(s, nowLocal(s.timeZone)) : null })

/** GET /api/call/settings: when the morning call rings. */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  return Response.json(withNext(await getCallSettings(ctx.db, ctx.session)))
}

/** PUT /api/call/settings {enabled, time, days, timeZone?, webPush?}: fields left out keep their value. */
export async function PUT(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return jsonError(400, "Invalid request body.")
  const current = await getCallSettings(ctx.db, ctx.session)
  const time = body.time === undefined ? current.time : body.time
  const days = body.days === undefined ? current.days : validDays(body.days)
  const timeZone = body.timeZone === undefined ? current.timeZone : isValidTimeZoneOrNull(body.timeZone)
  if (!isTime(time)) return jsonError(400, "Time must be HH:mm, like 06:00.")
  if (!days) return jsonError(400, "Pick at least one day.")
  if (!timeZone) return jsonError(400, "Unknown time zone.")
  const saved = await saveCallSettings(ctx.db, ctx.session, {
    enabled: typeof body.enabled === "boolean" ? body.enabled : current.enabled,
    time,
    days,
    timeZone,
    // The weather line's city: the visitor's approximate location unless one was set.
    city: current.city ?? ipCity(req),
    webPush: typeof body.webPush === "boolean" ? body.webPush : undefined,
  })
  return Response.json(withNext(saved))
}
