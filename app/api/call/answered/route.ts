import { markAnswered } from "@/lib/server/calls"
import { requireCaller } from "@/lib/server/caller"
import { jsonError } from "@/lib/server/http"

/** POST /api/call/answered {id}: the call was picked up, so no missed-call nudge. */
export async function POST(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const body = (await req.json().catch(() => null)) as { id?: unknown } | null
  const id = typeof body?.id === "string" && /^(\d{4}-\d{2}-\d{2}|test)$/.test(body.id) ? body.id : null
  if (!id) return jsonError(400, "Which call?")
  return Response.json({ answered: await markAnswered(ctx.db, ctx.session, id) })
}
