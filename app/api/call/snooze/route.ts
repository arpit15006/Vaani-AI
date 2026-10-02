import { hitLimit } from "@/lib/db/rate-limit"
import { snoozeCall } from "@/lib/server/calls"
import { requireCaller } from "@/lib/server/caller"
import { jsonError } from "@/lib/server/http"

/** POST /api/call/snooze {from, minutes}: call back later with a fresh briefing. The phone rings itself. */
export async function POST(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const body = (await req.json().catch(() => null)) as { from?: unknown; minutes?: unknown } | null
  const minutes = Number(body?.minutes)
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 960) return jsonError(400, "Call back within 16 hours.")
  if (!(await hitLimit(ctx.db, "call-snooze", ctx.session._id, 30, 24 * 60 * 60_000)).ok) return jsonError(429, "That's a lot of call-backs today.")
  return Response.json(await snoozeCall(ctx.db, ctx.session, { from: typeof body?.from === "string" ? body.from : "today", minutes }))
}
