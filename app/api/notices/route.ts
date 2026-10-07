import { requireCaller } from "@/lib/server/caller"
import { noticesSince, publicNotice } from "@/lib/server/notices"

/**
 * GET /api/notices?since=<ISO>: what Vaani told the user on her own lately ("Yagnik replied"),
 * newest first. The iPhone app shows the new ones as notifications and lists them on Today.
 */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const raw = new URL(req.url).searchParams.get("since")
  const since = raw && !Number.isNaN(Date.parse(raw)) ? new Date(raw) : null
  const notices = await noticesSince(ctx.db, ctx.session._id, since)
  return Response.json({ notices: notices.map(publicNotice) }, { headers: { "Cache-Control": "no-store" } })
}
