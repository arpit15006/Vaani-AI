import { revokeMcpToken } from "@/lib/db/mcp-tokens"
import { jsonError } from "@/lib/server/http"
import { requireSession } from "@/lib/server/require-session"

/** DELETE /api/mcp/tokens/:id: revoke a connected app. */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  return (await revokeMcpToken(ctx.db, ctx.session._id, id)) ? Response.json({ revoked: true }) : jsonError(404, "Not found.")
}
