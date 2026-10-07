import { after } from "next/server"
import { collections } from "@/lib/db/mongo"
import { requireCaller } from "@/lib/server/caller"
import { jsonError } from "@/lib/server/http"
import { finishRecording, publicRecording, retryNotes } from "@/lib/server/recordings"

export const maxDuration = 60

/** POST /api/recordings/:id/finish: stops it; the notes are written in the background (poll GET). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const { id } = await params
  if (!/^rec_[a-f0-9]{12}$/.test(id)) return jsonError(400, "Which recording?")
  const r = await collections(ctx.db).recordings.findOne({ _id: id, sessionId: ctx.session._id })
  if (!r) return jsonError(404, "No such recording.")
  // A failed one can be tried again (the transcript is kept).
  if (r.status === "failed") await retryNotes(ctx.db, ctx.session, id)
  after(() => finishRecording(ctx.db, ctx.session, id).then(() => undefined).catch((err) => console.error("[vaani] meeting notes failed:", err instanceof Error ? err.message : err)))
  return Response.json({ ...publicRecording(r), status: "summarising" })
}
