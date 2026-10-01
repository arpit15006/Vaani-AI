import { nextCall, isTime, validDays, validOverrides, validPerDay } from "@/lib/calls/schedule"
import { getCallSettings, saveCallSettings } from "@/lib/server/calls"
import { requireCaller } from "@/lib/server/caller"
import { ipCity, isValidTimeZoneOrNull, jsonError } from "@/lib/server/http"
import { modeOf } from "@/lib/server/session-payload"
import type { SessionDoc } from "@/lib/db/schema"
import { nowLocal } from "@/lib/time"

/** The settings, the next ring, and whose data the call reads ("google", or the "demo" sandbox). */
const withNext = (s: Awaited<ReturnType<typeof getCallSettings>>, session: SessionDoc) => ({ ...s, next: s.enabled ? nextCall(s, nowLocal(s.timeZone)) : null, mode: modeOf(session) })

/** GET /api/call/settings: when the morning call rings. */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  return Response.json(withNext(await getCallSettings(ctx.db, ctx.session), ctx.session))
}

/** PUT /api/call/settings {enabled, time, days, timeZone?, webPush?, ring?, perDay?, overrides?}: fields left out keep their value. */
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
  const perDay = body.perDay === undefined ? current.perDay : validPerDay(body.perDay, time)
  const overrides = body.overrides === undefined ? current.overrides : validOverrides(body.overrides, nowLocal(timeZone))
  if (!perDay) return jsonError(400, "Per-day times must be HH:mm, keyed by day 0 to 6.")
  if (!overrides) return jsonError(400, "One-off times must be HH:mm, keyed by date.")
  const saved = await saveCallSettings(ctx.db, ctx.session, {
    enabled: typeof body.enabled === "boolean" ? body.enabled : current.enabled,
    time,
    days,
    timeZone,
    // The weather line's city: the visitor's approximate location unless one was set.
    city: current.city ?? ipCity(req),
    webPush: typeof body.webPush === "boolean" ? body.webPush : undefined,
    ring: body.ring === "call" || body.ring === "alarm" ? body.ring : undefined,
    perDay,
    overrides,
    // The phone's realistic voice (an ElevenLabs id), or null to clear it.
    voice: body.voice === undefined ? undefined : typeof body.voice === "string" && /^[A-Za-z0-9]{1,40}$/.test(body.voice) ? body.voice : null,
  })
  return Response.json(withNext(saved, ctx.session))
}
