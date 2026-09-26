import { actionStatuses } from "@/lib/db/actions"
import { requireSession } from "@/lib/server/require-session"

/** GET /api/actions?ids=a,b: current status of undoable actions shown in the chat. */
export async function GET(req: Request) {
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  const ids = (new URL(req.url).searchParams.get("ids") ?? "").split(",").filter((id) => /^act_[\w-]{10,64}$/.test(id))
  return Response.json(await actionStatuses(ctx.db, ctx.session._id, ids))
}
