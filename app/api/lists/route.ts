import { requireCaller } from "@/lib/server/caller"
import { jsonError } from "@/lib/server/http"
import { addItems, setItem, showLists } from "@/lib/server/lists"

/** GET /api/lists: every list's open items. */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  return Response.json({ lists: await showLists(ctx.db, ctx.session._id) }, { headers: { "Cache-Control": "no-store" } })
}

/**
 * POST /api/lists {list, text}: adds to a list.
 * POST /api/lists {id, done | remove}: ticks an item off (or back), or removes it.
 */
export async function POST(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const body = (await req.json().catch(() => null)) as { list?: unknown; text?: unknown; id?: unknown; done?: unknown; remove?: unknown } | null
  try {
    if (typeof body?.text === "string") {
      const r = await addItems(ctx.db, ctx.session._id, typeof body.list === "string" ? body.list : undefined, [body.text])
      return Response.json({ ...r, lists: await showLists(ctx.db, ctx.session._id) })
    }
    if (typeof body?.id !== "string" || !/^li_[a-f0-9]{12}$/.test(body.id)) return jsonError(400, "Which item?")
    const ok = await setItem(ctx.db, ctx.session._id, body.id, { done: body.done === true, remove: body.remove === true })
    if (!ok) return jsonError(404, "No such item.")
    return Response.json({ lists: await showLists(ctx.db, ctx.session._id) })
  } catch (err) {
    return jsonError(400, err instanceof Error ? err.message : "Couldn't change the list.")
  }
}
