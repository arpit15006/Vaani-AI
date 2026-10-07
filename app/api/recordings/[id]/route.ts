import { collections } from "@/lib/db/mongo"
import { hitLimit } from "@/lib/db/rate-limit"
import { requireCaller } from "@/lib/server/caller"
import { jsonError } from "@/lib/server/http"
import { addPiece, groqTranscribe, MAX_PIECE_BYTES, publicRecording, RecordingError } from "@/lib/server/recordings"

export const maxDuration = 60

const ID = /^rec_[a-f0-9]{12}$/

/** GET /api/recordings/:id: how it's going (the notes, once written). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const { id } = await params
  if (!ID.test(id)) return jsonError(400, "Which recording?")
  const r = await collections(ctx.db).recordings.findOne({ _id: id, sessionId: ctx.session._id })
  if (!r) return jsonError(404, "No such recording.")
  return Response.json(publicRecording(r), { headers: { "Cache-Control": "no-store" } })
}

/** POST /api/recordings/:id (form: audio, n): one two-minute piece, transcribed now. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const { id } = await params
  if (!ID.test(id)) return jsonError(400, "Which recording?")
  if (!process.env.GROQ_API_KEY) return jsonError(503, "Recording isn't set up on this server.")
  const form = await req.formData().catch(() => null)
  const audio = form?.get("audio")
  const n = Number(form?.get("n"))
  if (!(audio instanceof Blob)) return jsonError(400, "Expected an audio piece.")
  if (audio.size > MAX_PIECE_BYTES) return jsonError(413, "That piece is too big.")
  if (!(await hitLimit(ctx.db, "recording-piece", ctx.session._id, 120, 24 * 60 * 60_000)).ok) return jsonError(429, "That's a lot of recording today.")
  const type = audio.type || "audio/mp4"
  const filename = /webm/.test(type) ? "piece.webm" : /wav/.test(type) ? "piece.wav" : /mpeg|mp3/.test(type) ? "piece.mp3" : "piece.m4a"
  try {
    return Response.json(await addPiece(ctx.db, ctx.session, id, { n, audio: new Uint8Array(await audio.arrayBuffer()), filename, type }, groqTranscribe(process.env.GROQ_API_KEY)))
  } catch (err) {
    if (err instanceof RecordingError) return jsonError(err.status, err.message)
    console.error("[vaani] recording piece failed:", err instanceof Error ? err.message : err)
    return jsonError(502, "That piece couldn't be transcribed.")
  }
}
