import { requireCaller } from "@/lib/server/caller"
import { jsonError } from "@/lib/server/http"
import { addJournal, readJournal } from "@/lib/server/notes"

/** GET /api/journal: the last month's journal, newest first. */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  return Response.json({ entries: await readJournal(ctx.db, ctx.session._id, { days: 30 }) }, { headers: { "Cache-Control": "no-store" } })
}

/** POST /api/journal {text}: a line for today. */
export async function POST(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const body = (await req.json().catch(() => null)) as { text?: unknown } | null
  const text = typeof body?.text === "string" ? body.text.trim() : ""
  if (text.length < 3 || text.length > 1000) return jsonError(400, "A line or two for today.")
  await addJournal(ctx.db, ctx.session, text)
  return Response.json({ entries: await readJournal(ctx.db, ctx.session._id, { days: 30 }) })
}
