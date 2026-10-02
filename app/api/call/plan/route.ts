import { nextCallPlan } from "@/lib/server/calls"
import { requireCaller } from "@/lib/server/caller"
import { jsonError } from "@/lib/server/http"

/** GET /api/call/plan: the next call, the first meeting that day, and an earlier time if it's too tight. */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  try {
    return Response.json(await nextCallPlan(ctx.db, ctx.session), { headers: { "Cache-Control": "no-store" } })
  } catch (err) {
    console.error("[vaani] call plan failed:", err instanceof Error ? err.message : err)
    return jsonError(503, "The call plan isn't available right now. Try again in a moment.")
  }
}
