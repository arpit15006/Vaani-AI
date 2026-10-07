import { DRIVE_SCOPE } from "@/lib/google/oauth"
import { requireCaller } from "@/lib/server/caller"

/** GET /api/files: whether files can be searched (a connected Google account), and Drive too. */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  return Response.json({ connected: Boolean(ctx.session.google), drive: Boolean(ctx.session.google?.scopes.includes(DRIVE_SCOPE)) }, { headers: { "Cache-Control": "no-store" } })
}
