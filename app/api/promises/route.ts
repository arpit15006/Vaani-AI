import { requireCaller } from "@/lib/server/caller"
import { jsonError } from "@/lib/server/http"
import { listPromises, publicPromise, setPromise } from "@/lib/server/promises"

/** GET /api/promises: open promises (soonest due first), then the latest done ones. */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const promises = await listPromises(ctx.db, ctx.session._id, { includeDone: true })
  return Response.json({ promises: promises.map(publicPromise) }, { headers: { "Cache-Control": "no-store" } })
}

/** POST /api/promises {id, status: "done" | "dropped" | "open"}. */
export async function POST(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const body = (await req.json().catch(() => null)) as { id?: unknown; status?: unknown } | null
  if (typeof body?.id !== "string" || !/^pr_[a-f0-9]{12}$/.test(body.id)) return jsonError(400, "Which promise?")
  if (body.status !== "done" && body.status !== "dropped" && body.status !== "open") return jsonError(400, "Done, dropped or open?")
  const p = await setPromise(ctx.db, ctx.session._id, body.id, body.status)
  if (!p) return jsonError(404, "No such promise.")
  return Response.json(publicPromise(p))
}
