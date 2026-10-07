import { requireCaller } from "@/lib/server/caller"
import { jsonError } from "@/lib/server/http"
import { listTouch, publicTouch, stopTouch } from "@/lib/server/touch"

/** GET /api/touch: the people the user wants to stay in touch with, each with a hello ready. */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  return Response.json({ people: (await listTouch(ctx.db, ctx.session._id)).map((t) => publicTouch(t, ctx.session.google?.name)) }, { headers: { "Cache-Control": "no-store" } })
}

/** POST /api/touch {id, stop: true}. */
export async function POST(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const body = (await req.json().catch(() => null)) as { id?: unknown; stop?: unknown } | null
  if (typeof body?.id !== "string" || body.stop !== true) return jsonError(400, "Who?")
  return Response.json({ stopped: await stopTouch(ctx.db, ctx.session._id, body.id) })
}
