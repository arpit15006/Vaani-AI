import { collections } from "@/lib/db/mongo"
import { hitLimit } from "@/lib/db/rate-limit"
import { claimRoutine } from "@/lib/db/routines"
import { jsonError } from "@/lib/server/http"
import { publicRoutine, runRoutine } from "@/lib/server/routines"
import { requireSession } from "@/lib/server/require-session"

export const maxDuration = 60

/** POST /api/routines/:id/run: run it now instead of waiting for its time. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  const limit = await hitLimit(ctx.db, "routine-run", ctx.session._id, 5, 60 * 60_000)
  if (!limit.ok) return jsonError(429, "That's enough manual runs for this hour.", { "Retry-After": String(limit.retryAfterS) })
  const routine = await claimRoutine(ctx.db, ctx.session._id, id)
  if (!routine) return jsonError(404, "Routine not found.")
  const result = await runRoutine(ctx.db, routine)
  const fresh = await collections(ctx.db).routines.findOne({ _id: id })
  return Response.json({ ...result, routine: fresh ? publicRoutine(fresh) : null })
}
