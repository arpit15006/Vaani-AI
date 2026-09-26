import { deleteMemory, memoryOwner, updateMemory } from "@/lib/db/memories"
import { jsonError } from "@/lib/server/http"
import { requireSession } from "@/lib/server/require-session"

type Ctx = { params: Promise<{ id: string }> }

/** PATCH /api/memories/:id { text }: the user corrects a memory. */
export async function PATCH(req: Request, { params }: Ctx) {
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  const { text } = await req.json().catch(() => ({}))
  if (typeof text !== "string" || !text.trim()) return jsonError(400, "Memory text is required.")
  const m = await updateMemory(ctx.db, memoryOwner(ctx.session).owner, (await params).id, text)
  return m ? Response.json({ id: m._id, text: m.text }) : jsonError(404, "Memory not found.")
}

/** DELETE /api/memories/:id: the user removes a memory. */
export async function DELETE(req: Request, { params }: Ctx) {
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  const ok = await deleteMemory(ctx.db, memoryOwner(ctx.session).owner, (await params).id)
  return ok ? Response.json({ ok }) : jsonError(404, "Memory not found.")
}
