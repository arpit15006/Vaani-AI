import { revokeDevice } from "@/lib/server/calls"
import { requireCaller } from "@/lib/server/caller"
import { jsonError } from "@/lib/server/http"
import { requireSession } from "@/lib/server/require-session"

/** DELETE /api/device/:id: unpair a phone. The phone itself can unpair with /api/device/me (its own token). */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (id === "me") {
    const ctx = await requireCaller(req)
    if (ctx instanceof Response) return ctx
    if (!ctx.deviceId) return jsonError(400, "Only a paired phone can unpair itself.")
    return Response.json({ revoked: await revokeDevice(ctx.db, ctx.session, ctx.deviceId) })
  }
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  return (await revokeDevice(ctx.db, ctx.session, id)) ? Response.json({ revoked: true }) : jsonError(404, "Not found.")
}
