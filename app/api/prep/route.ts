import { requireCaller } from "@/lib/server/caller"
import { todaysPacks } from "@/lib/server/prep-pack"
import { buildWorkspace } from "@/lib/server/workspace"

/** GET /api/prep: a prep pack for each of today's meetings still to come (the iPhone schedules them 15 minutes before). */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const packs = await todaysPacks(ctx.db, ctx.session, buildWorkspace(ctx.session, ctx.session.timeZone)).catch(() => [])
  return Response.json({ packs }, { headers: { "Cache-Control": "no-store" } })
}
