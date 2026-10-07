import { requireCaller } from "@/lib/server/caller"
import { glance } from "@/lib/server/glance"

/** GET /api/glance: what's next and what's due (for Siri and the widget). */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  return Response.json(await glance(ctx.db, ctx.session), { headers: { "Cache-Control": "no-store" } })
}
