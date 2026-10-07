import { requireCaller } from "@/lib/server/caller"
import { placesToGo } from "@/lib/server/commute"
import { buildWorkspace } from "@/lib/server/workspace"

/** GET /api/commute: the next meetings at a real address (the iPhone works out when to leave). */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const places = await placesToGo(buildWorkspace(ctx.session, ctx.session.timeZone), ctx.session.timeZone).catch(() => [])
  return Response.json({ places }, { headers: { "Cache-Control": "no-store" } })
}
