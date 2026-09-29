import { revokeDevice } from "@/lib/server/calls"
import { jsonError } from "@/lib/server/http"
import { requireSession } from "@/lib/server/require-session"

/** DELETE /api/device/:id: unpair a phone. */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  return (await revokeDevice(ctx.db, ctx.session, id)) ? Response.json({ revoked: true }) : jsonError(404, "Not found.")
}
