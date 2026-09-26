import { briefingFor } from "@/lib/server/briefing"
import { ipCity, safeTimeZone } from "@/lib/server/http"
import { requireSession } from "@/lib/server/require-session"

/** GET /api/briefing?lang=en|hi: today's briefing, built from data (no LLM). */
export async function GET(req: Request) {
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  const url = new URL(req.url)
  const briefing = await briefingFor(ctx.db, ctx.session, {
    timeZone: safeTimeZone(url.searchParams.get("tz") ?? ctx.session.timeZone),
    lang: url.searchParams.get("lang") === "hi" ? "hi" : "en",
    city: ipCity(req), // used for weather on real accounts
  })
  return Response.json(briefing)
}
