import { collections } from "@/lib/db/mongo"
import { cleanNotify, NOTIFY_KINDS } from "@/lib/notify-kinds"
import { requireCaller } from "@/lib/server/caller"
import { jsonError } from "@/lib/server/http"

/** GET /api/notify: which updates notify, quiet hours, and bundling into the evening wrap-up. */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const n = ctx.session.notify ?? { off: [] }
  return Response.json({ off: n.off, quiet: n.quiet ?? null, digest: Boolean(n.digest), kinds: NOTIFY_KINDS.map(([id, label]) => ({ id, label })) }, { headers: { "Cache-Control": "no-store" } })
}

/** POST /api/notify {off: kinds[], quiet: {from, to} | null, digest}. */
export async function POST(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const notify = cleanNotify(await req.json().catch(() => null))
  if (!notify) return jsonError(400, "Which updates?")
  await collections(ctx.db).sessions.updateOne({ _id: ctx.session._id }, { $set: { notify } })
  return Response.json({ off: notify.off, quiet: notify.quiet ?? null, digest: notify.digest })
}
