import { listMemories, memoryOwner } from "@/lib/db/memories"
import { requireSession } from "@/lib/server/require-session"

/** GET /api/memories: what Vaani knows about the current user. */
export async function GET(req: Request) {
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  const memories = await listMemories(ctx.db, memoryOwner(ctx.session).owner)
  return Response.json(memories.map((m) => ({ id: m._id, text: m.text, createdAt: m.createdAt })))
}
