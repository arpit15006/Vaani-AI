import { requireCaller } from "@/lib/server/caller"
import { jsonError } from "@/lib/server/http"
import { callForCaller, cancelCheckBacks, publicCall } from "@/lib/server/outbound"

export const maxDuration = 30

/** GET /api/voice/calls/:id: one call, asking the phone line how it's going while it runs (the app polls this). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const { id } = await params
  if (!/^oc_[a-f0-9]{12}$/.test(id)) return jsonError(400, "Which call?")
  const call = await callForCaller(ctx.db, ctx.session, id)
  if (!call) return jsonError(404, "No such call.")
  return Response.json(publicCall(call), { headers: { "Cache-Control": "no-store" } })
}

/** POST /api/voice/calls/:id {action: "cancel_check_back"}: calls off reaching them again later. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const { id } = await params
  if (!/^oc_[a-f0-9]{12}$/.test(id)) return jsonError(400, "Which conversation?")
  const body = (await req.json().catch(() => null)) as { action?: unknown } | null
  if (body?.action !== "cancel_check_back") return jsonError(400, "Unknown action.")
  await cancelCheckBacks(ctx.db, ctx.session, { id })
  const call = await callForCaller(ctx.db, ctx.session, id)
  if (!call) return jsonError(404, "No such conversation.")
  return Response.json(publicCall(call), { headers: { "Cache-Control": "no-store" } })
}
