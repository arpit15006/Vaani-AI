import { requireCaller } from "@/lib/server/caller"
import { jsonError } from "@/lib/server/http"
import { speakRealistic, TtsUnavailable, ttsStatus } from "@/lib/server/tts"

export const maxDuration = 30

/** GET /api/tts: whether the realistic voice is available here, its voices, and the credits left. */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  return Response.json(await ttsStatus(ctx.db, ctx.session), { headers: { "Cache-Control": "no-store" } })
}

/**
 * POST /api/tts {text, purpose: "call" | "chat", voice?}: the text as MP3
 * (base64) with word timings. 409 {error} when the realistic voice can't be
 * used (the client falls back to the device voice).
 */
export async function POST(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const body = (await req.json().catch(() => null)) as { text?: unknown; purpose?: unknown; voice?: unknown } | null
  if (typeof body?.text !== "string") return jsonError(400, "What should she say?")
  try {
    const out = await speakRealistic(ctx.db, ctx.session, {
      text: body.text,
      purpose: body.purpose === "call" ? "call" : "chat",
      voice: typeof body.voice === "string" ? body.voice.slice(0, 40) : undefined,
    })
    return Response.json(out, { headers: { "Cache-Control": "no-store" } })
  } catch (err) {
    if (err instanceof TtsUnavailable) return jsonError(409, err.message)
    console.error("[vaani] tts failed:", err instanceof Error ? err.message : err)
    return jsonError(503, "The realistic voice didn't answer.")
  }
}
