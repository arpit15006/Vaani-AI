import { collections } from "@/lib/db/mongo"
import { hitLimit } from "@/lib/db/rate-limit"
import { ipCity, jsonError, safeTimeZone } from "@/lib/server/http"
import { deleteSubscription, MAX_SUBS_PER_SESSION, parseSubscription, pushConfigured, saveSubscription } from "@/lib/server/push"
import { requireSession } from "@/lib/server/require-session"

/** GET /api/push: whether reminders are available and on for this session. */
export async function GET(req: Request) {
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  const count = await collections(ctx.db).pushSubs.countDocuments({ sessionId: ctx.session._id })
  return Response.json({ configured: pushConfigured(), subscribed: count > 0 })
}

/** POST /api/push {subscription, timezone, language}: turn on reminders for this browser. */
export async function POST(req: Request) {
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  if (!pushConfigured()) return jsonError(503, "Reminders aren't set up on this server.")
  const body = (await req.json().catch(() => null)) as { subscription?: unknown; timezone?: unknown; language?: unknown } | null
  const subscription = parseSubscription(body?.subscription)
  if (!subscription) return jsonError(400, "That push subscription isn't valid.")
  if (!(await hitLimit(ctx.db, "push-sub", ctx.session._id, 20, 24 * 60 * 60_000)).ok) return jsonError(429, "Too many changes today.")
  const subs = collections(ctx.db).pushSubs
  if ((await subs.countDocuments({ sessionId: ctx.session._id })) >= MAX_SUBS_PER_SESSION) {
    const oldest = await subs.find({ sessionId: ctx.session._id }).sort({ createdAt: 1 }).limit(1).toArray()
    if (oldest[0]) await subs.deleteOne({ _id: oldest[0]._id })
  }
  await saveSubscription(ctx.db, ctx.session, subscription, {
    timeZone: safeTimeZone(body?.timezone),
    lang: body?.language === "hi" ? "hi" : "en",
    city: ipCity(req),
  })
  return Response.json({ subscribed: true })
}

/** DELETE /api/push {endpoint}: turn reminders off for this browser. */
export async function DELETE(req: Request) {
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  const body = (await req.json().catch(() => null)) as { endpoint?: unknown } | null
  if (typeof body?.endpoint !== "string") return jsonError(400, "Missing endpoint.")
  await deleteSubscription(ctx.db, ctx.session._id, body.endpoint)
  return Response.json({ subscribed: false })
}
