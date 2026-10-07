import { requireCaller } from "@/lib/server/caller"
import { jsonError } from "@/lib/server/http"
import { getTopics, setTopics } from "@/lib/server/news"

/** GET /api/news: the topics for headlines on the morning call. */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  return Response.json({ topics: await getTopics(ctx.db, ctx.session._id) }, { headers: { "Cache-Control": "no-store" } })
}

/** POST /api/news {topics}: at most three. */
export async function POST(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const body = (await req.json().catch(() => null)) as { topics?: unknown } | null
  if (!Array.isArray(body?.topics)) return jsonError(400, "Which topics?")
  return Response.json({ topics: await setTopics(ctx.db, ctx.session._id, body.topics, ctx.session.timeZone) })
}
