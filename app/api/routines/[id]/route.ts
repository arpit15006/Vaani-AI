import { deleteRoutine, setRoutineEnabled } from "@/lib/db/routines"
import { jsonError } from "@/lib/server/http"
import { publicRoutine } from "@/lib/server/routines"
import { requireSession } from "@/lib/server/require-session"

type Ctx = { params: Promise<{ id: string }> }

/** PATCH /api/routines/:id {enabled}: pause or resume. */
export async function PATCH(req: Request, { params }: Ctx) {
  const { id } = await params
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  const body = (await req.json().catch(() => null)) as { enabled?: unknown } | null
  if (typeof body?.enabled !== "boolean") return jsonError(400, "Send {enabled: true|false}.")
  const r = await setRoutineEnabled(ctx.db, ctx.session._id, id, body.enabled)
  return r ? Response.json(publicRoutine(r)) : jsonError(404, "Routine not found.")
}

/** DELETE /api/routines/:id */
export async function DELETE(req: Request, { params }: Ctx) {
  const { id } = await params
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  return (await deleteRoutine(ctx.db, ctx.session._id, id)) ? Response.json({ deleted: true }) : jsonError(404, "Routine not found.")
}
