import { listRoutines } from "@/lib/db/routines"
import { publicRoutine } from "@/lib/server/routines"
import { requireSession } from "@/lib/server/require-session"

/** GET /api/routines: the session's recurring tasks and their last results. */
export async function GET(req: Request) {
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  return Response.json((await listRoutines(ctx.db, ctx.session._id)).map(publicRoutine))
}
