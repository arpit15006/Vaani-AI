import { collections } from "@/lib/db/mongo"
import { hitLimit } from "@/lib/db/rate-limit"
import { requireCaller } from "@/lib/server/caller"
import { jsonError } from "@/lib/server/http"
import { publicRecording, startRecording } from "@/lib/server/recordings"

/** GET /api/recordings: the latest recorded meetings and their notes. */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const list = await collections(ctx.db).recordings.find({ sessionId: ctx.session._id }).sort({ createdAt: -1 }).limit(10).toArray()
  return Response.json({ recordings: list.map(publicRecording) }, { headers: { "Cache-Control": "no-store" } })
}

/** POST /api/recordings {title?}: starts recording a meeting. */
export async function POST(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  if (!process.env.GROQ_API_KEY) return jsonError(503, "Recording isn't set up on this server.")
  if (!(await hitLimit(ctx.db, "recording", ctx.session._id, 10, 24 * 60 * 60_000)).ok) return jsonError(429, "That's a lot of recordings today. Try again tomorrow.")
  const body = (await req.json().catch(() => null)) as { title?: unknown } | null
  return Response.json(publicRecording(await startRecording(ctx.db, ctx.session, typeof body?.title === "string" ? body.title : undefined)))
}
