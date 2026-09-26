import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"
import { redeemMcpToken } from "@/lib/db/mcp-tokens"
import { getDb } from "@/lib/db/mongo"
import { hitLimit } from "@/lib/db/rate-limit"
import { touchSession } from "@/lib/db/sessions"
import { buildMcpServer } from "@/lib/server/mcp"

export const maxDuration = 30

function unauthorized(message: string) {
  return Response.json({ error: message }, { status: 401, headers: { "WWW-Authenticate": 'Bearer realm="vaani", error="invalid_token"' } })
}

/**
 * /api/mcp: Streamable HTTP MCP endpoint (stateless: one server per request).
 * Auth is a personal access token from the Agent tab, sent as a Bearer token.
 */
async function handle(req: Request) {
  const token = req.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1]
  if (!token) return unauthorized("Missing access token. Create one in Vaani: Agent tab, Connected apps.")
  const db = await getDb()
  const record = await redeemMcpToken(db, token)
  if (!record) return unauthorized("Invalid or revoked access token.")
  const limit = await hitLimit(db, "mcp", record._id, 60, 60_000)
  if (!limit.ok) return Response.json({ error: "Rate limited" }, { status: 429, headers: { "Retry-After": String(limit.retryAfterS) } })
  const session = await touchSession(db, record.sessionId)
  if (!session) return unauthorized("This token's Vaani session expired.")

  const server = buildMcpServer(db, session, record)
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  await server.connect(transport)
  try {
    return await transport.handleRequest(req)
  } finally {
    void server.close()
  }
}

export const POST = handle
export const GET = handle
export const DELETE = handle
