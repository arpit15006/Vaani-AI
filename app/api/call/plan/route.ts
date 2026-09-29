import { nextCallPlan } from "@/lib/server/calls"
import { requireCaller } from "@/lib/server/caller"

/** GET /api/call/plan: the next call, the first meeting that day, and an earlier time if it's too tight. */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  return Response.json(await nextCallPlan(ctx.db, ctx.session), { headers: { "Cache-Control": "no-store" } })
}
