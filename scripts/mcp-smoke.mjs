// Vaani as an MCP server, end to end over real HTTP with the official MCP
// client (the same transport Cursor, VS Code and other MCP clients use):
// token auth, tool listing, a read, a write that becomes a request, approval
// in Vaani, status polling, and revocation.
//
//   BASE_URL=http://localhost:3000 node scripts/mcp-smoke.mjs

import { Client as McpClient } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { Client } from "./lib/vaani-client.mjs"

const BASE = process.env.BASE_URL ?? "http://localhost:3000"
let failures = 0
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`)
  if (!ok) failures++
}
const json = (r) => JSON.parse(r.content[0].text)

const vaani = new Client(BASE)
await vaani.fresh()

const anon = await fetch(`${BASE}/api/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: "{}" })
check("rejects requests without a token", anon.status === 401 && /Bearer/.test(anon.headers.get("www-authenticate") ?? ""))

const created = await (await vaani.post("/api/mcp/tokens", { name: "Smoke test" })).json()
check("creates an access token", /^vaani_/.test(created.token ?? ""))

async function connect(token) {
  const mcp = new McpClient({ name: "vaani-smoke", version: "1.0.0" })
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/api/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  return mcp
}
const mcp = await connect(created.token)
const { tools } = await mcp.listTools()
check("lists tools", tools.length >= 10 && tools.some((t) => t.name === "get_request_status"), tools.map((t) => t.name).join(","))

const day = vaani.workspace.events[0].start.slice(0, 10)
const events = json(await mcp.callTool({ name: "list_events", arguments: { fromDate: day, toDate: day } })).events
check("reads the calendar", events.length > 0, events.map((e) => e.title).join(", "))

const req = json(await mcp.callTool({ name: "create_event", arguments: { title: "Pairing via MCP", date: day, startTime: "06:30", durationMinutes: 30 } }))
check("a write becomes a request, not a change", req.status === "waiting_for_user_approval" && !(await vaani.start()).workspace.events.some((e) => e.title === "Pairing via MCP"), req.summary)

const pending = await (await fetch(`${BASE}/api/proposals`, { headers: { cookie: vaani.cookie } })).json()
check("the request shows up in Vaani", pending.some((p) => p.id === req.requestId && p.sourceLabel === "Smoke test (MCP)"))

const approved = await (await vaani.post(`/api/proposals/${req.requestId}/approve`, {})).json()
check("approving it in Vaani runs it", approved.status === "approved" && approved.workspace?.events.some((e) => e.title === "Pairing via MCP"))
check("the MCP client can see the outcome", json(await mcp.callTool({ name: "get_request_status", arguments: { requestId: req.requestId } })).status === "approved")
await mcp.close()

await fetch(`${BASE}/api/mcp/tokens/${created.id}`, { method: "DELETE", headers: { cookie: vaani.cookie } })
const revoked = await connect(created.token).then(() => "connected", (e) => String(e.message ?? e))
check("a revoked token is locked out", revoked !== "connected", revoked.slice(0, 80))

console.log(failures ? `\n${failures} check(s) failed` : "\nAll MCP checks passed")
process.exit(failures ? 1 : 0)
