import { listDevices } from "@/lib/server/calls"
import { requireSession } from "@/lib/server/require-session"

/** GET /api/device: paired phones. */
export async function GET(req: Request) {
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  return Response.json(await listDevices(ctx.db, ctx.session))
}
