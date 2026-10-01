import { markAnswered, markDeclined } from "@/lib/server/calls"
import { requireCaller } from "@/lib/server/caller"
import { jsonError } from "@/lib/server/http"

/** POST /api/call/answered {id, declined?}: the call was picked up (or turned down), so no missed-call nudge. */
export async function POST(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const body = (await req.json().catch(() => null)) as { id?: unknown; declined?: unknown } | null
  const id = typeof body?.id === "string" && /^(\d{4}-\d{2}-\d{2}(~\d{4})?|test|cb-[a-f0-9]{8,16})$/.test(body.id) ? body.id : null
  if (!id) return jsonError(400, "Which call?")
  if (body?.declined === true) return Response.json({ declined: await markDeclined(ctx.db, ctx.session, id) })
  return Response.json({ answered: await markAnswered(ctx.db, ctx.session, id) })
}
