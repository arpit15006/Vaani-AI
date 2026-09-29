import { CallAskError, askOnCall } from "@/lib/server/call-ask"
import { requireCaller } from "@/lib/server/caller"
import { jsonError, safeTimeZone } from "@/lib/server/http"

export const maxDuration = 60

/** POST /api/call/ask {text, id?, timeZone?}: something said on the call. Writes become drafts to approve. */
export async function POST(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const body = (await req.json().catch(() => null)) as { text?: unknown; id?: unknown; timeZone?: unknown } | null
  if (typeof body?.text !== "string") return jsonError(400, "Say what you'd like me to do.")
  try {
    const out = await askOnCall(ctx.db, ctx.session, {
      text: body.text,
      callId: typeof body.id === "string" ? body.id.slice(0, 20) : undefined,
      timeZone: safeTimeZone(body.timeZone ?? ctx.session.timeZone),
    })
    return Response.json(out)
  } catch (err) {
    if (err instanceof CallAskError) return jsonError(err.status, err.message)
    console.error("[vaani] call ask failed:", err instanceof Error ? err.message : err)
    return jsonError(503, "I couldn't do that right now. Try it in Vaani after the call.")
  }
}
