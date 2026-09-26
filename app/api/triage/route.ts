import { collections } from "@/lib/db/mongo"
import { hitLimit } from "@/lib/db/rate-limit"
import { jsonError } from "@/lib/server/http"
import { requireSession } from "@/lib/server/require-session"
import { listTriage, triageSession } from "@/lib/server/triage"

export const maxDuration = 60

async function payload(db: Parameters<typeof listTriage>[0], sessionId: string) {
  const [triage, briefs] = await Promise.all([
    listTriage(db, sessionId),
    collections(db).briefs.find({ sessionId, "bullets.0": { $exists: true } }).sort({ createdAt: -1 }).limit(3).toArray(),
  ])
  return {
    triage: triage.filter((t) => t.summary).map((t) => ({ emailId: t.emailId, from: t.from, subject: t.subject, category: t.category, summary: t.summary, by: t.by, hasDraft: Boolean(t.proposalId) })),
    briefs: briefs.map((b) => ({ id: b._id, title: b.title, start: b.start, bullets: b.bullets })),
  }
}

/** GET /api/triage: inbox triage results and recent meeting briefs. */
export async function GET(req: Request) {
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  return Response.json(await payload(ctx.db, ctx.session._id))
}

/** POST /api/triage: triage unread mail now (the cron also does this for subscribed users). */
export async function POST(req: Request) {
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  const limit = await hitLimit(ctx.db, "triage-now", ctx.session._id, 4, 60 * 60_000)
  if (!limit.ok) return jsonError(429, "Triage ran a few times already this hour. Try again later.", { "Retry-After": String(limit.retryAfterS) })
  try {
    const stats = await triageSession(ctx.db, ctx.session)
    return Response.json({ stats, ...(await payload(ctx.db, ctx.session._id)) })
  } catch (err) {
    console.error("[vaani] triage failed:", err instanceof Error ? err.message : err)
    return jsonError(502, "Triage couldn't finish (the free model may be busy). Try again in a minute.")
  }
}
