import { ActionError, cancelEmail, commitEmail, undoAction } from "@/lib/server/actions"
import { jsonError } from "@/lib/server/http"
import { requireSession } from "@/lib/server/require-session"

/** POST /api/actions/:id/undo | cancel | commit */
export async function POST(req: Request, ctx: { params: Promise<{ id: string; op: string }> }) {
  const { id, op } = await ctx.params
  const auth = await requireSession(req)
  if (auth instanceof Response) return auth
  const { db, session } = auth
  try {
    if (op === "undo") return Response.json(await undoAction(db, session, id))
    if (op === "cancel") return Response.json(await cancelEmail(db, session._id, id))
    if (op === "commit") return Response.json(await commitEmail(db, session._id, id))
    return jsonError(404, "Unknown action operation.")
  } catch (err) {
    if (err instanceof ActionError) return jsonError(err.status, err.message)
    console.error("[vaani] action failed:", err instanceof Error ? err.message : err)
    return jsonError(500, "Something went wrong.")
  }
}
