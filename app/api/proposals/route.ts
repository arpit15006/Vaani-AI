import { listProposals } from "@/lib/db/proposals"
import { requireCaller } from "@/lib/server/caller"
import { publicProposal } from "@/lib/server/proposals"

/** GET /api/proposals: requests from routines, triage and MCP clients (pending first). */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const proposals = await listProposals(ctx.db, ctx.session._id, { limit: 40 })
  proposals.sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending"))
  return Response.json(proposals.map(publicProposal))
}
