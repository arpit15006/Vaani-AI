import { collections } from "@/lib/db/mongo"
import { requireCaller } from "@/lib/server/caller"
import { checkinQuestion, checkinsOn, upcomingCheckins } from "@/lib/server/checkins"
import { jsonError } from "@/lib/server/http"
import { buildWorkspace } from "@/lib/server/workspace"

/**
 * GET /api/checkins?id=<event>: the question for that meeting (the chat asks it).
 * GET /api/checkins: whether check-ins are on, and today's meetings with others still to end (the
 * iPhone schedules its own "How did it go?" for each).
 */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const ws = buildWorkspace(ctx.session, ctx.session.timeZone)
  const id = new URL(req.url).searchParams.get("id")
  if (id) {
    if (!/^[A-Za-z0-9_@.-]{3,200}$/.test(id)) return jsonError(400, "Which meeting?")
    const e = await ws.getEvent(id).catch(() => null)
    if (!e) return jsonError(404, "That meeting isn't in your calendar any more.")
    return Response.json({ id: e.id, ...checkinQuestion(e) })
  }
  const enabled = checkinsOn(ctx.session)
  const meetings = enabled ? await upcomingCheckins(ws, ctx.session.timeZone).catch(() => []) : []
  return Response.json({ enabled, meetings: meetings.map((m) => {
    const q = checkinQuestion(m)
    return { ...m, question: q.title, body: q.body }
  }) }, { headers: { "Cache-Control": "no-store" } })
}

/** POST /api/checkins {enabled}: turns after-meeting check-ins on or off. */
export async function POST(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const body = (await req.json().catch(() => null)) as { enabled?: unknown } | null
  if (typeof body?.enabled !== "boolean") return jsonError(400, "On or off?")
  await collections(ctx.db).sessions.updateOne({ _id: ctx.session._id }, { $set: { checkins: body.enabled } })
  return Response.json({ enabled: body.enabled })
}
