import { createMcpToken, listMcpTokens } from "@/lib/db/mcp-tokens"
import { hitLimit } from "@/lib/db/rate-limit"
import { jsonError } from "@/lib/server/http"
import { requireSession } from "@/lib/server/require-session"

/** GET /api/mcp/tokens: connected apps (names and prefixes only). */
export async function GET(req: Request) {
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  const tokens = await listMcpTokens(ctx.db, ctx.session._id)
  return Response.json(tokens.map((t) => ({ id: t._id, name: t.name, prefix: t.prefix, createdAt: t.createdAt, lastUsedAt: t.lastUsedAt ?? null })))
}

/** POST /api/mcp/tokens {name}: a new access token, shown once. */
export async function POST(req: Request) {
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  if (!(await hitLimit(ctx.db, "mcp-token", ctx.session._id, 10, 24 * 60 * 60_000)).ok) return jsonError(429, "Too many tokens created today.")
  const body = (await req.json().catch(() => null)) as { name?: unknown } | null
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, 40) : ""
  if (!name) return jsonError(400, "Give the app a name, e.g. Cursor.")
  try {
    const { token, doc } = await createMcpToken(ctx.db, ctx.session._id, name)
    return Response.json({ id: doc._id, name: doc.name, prefix: doc.prefix, token })
  } catch (err) {
    return jsonError(409, err instanceof Error ? err.message : "Couldn't create a token.")
  }
}
