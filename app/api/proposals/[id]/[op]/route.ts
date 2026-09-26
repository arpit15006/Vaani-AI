import { after } from "next/server"
import { collections } from "@/lib/db/mongo"
import { drainScheduledEmails } from "@/lib/server/actions"
import { jsonError } from "@/lib/server/http"
import { approveProposal, ProposalError, publicProposal, rejectProposal } from "@/lib/server/proposals"
import { requireSession } from "@/lib/server/require-session"

/** POST /api/proposals/:id/approve {edits?} | reject */
export async function POST(req: Request, ctx: { params: Promise<{ id: string; op: string }> }) {
  const { id, op } = await ctx.params
  const auth = await requireSession(req)
  if (auth instanceof Response) return auth
  const { db, session } = auth
  try {
    if (op === "approve") {
      const body = (await req.json().catch(() => null)) as { edits?: Record<string, unknown> } | null
      const p = await approveProposal(db, session, id, body?.edits)
      // An approved email waits out the undo window, then this sends it.
      after(() => drainScheduledEmails(db, session._id).catch((err) => console.error("[vaani] scheduled send failed:", err?.message)))
      // The sandbox changed: hand back the new state so the panel updates at once.
      const fresh = session.google ? null : await collections(db).sessions.findOne({ _id: session._id }, { projection: { workspace: 1 } })
      return Response.json({ ...publicProposal(p), workspace: fresh?.workspace })
    }
    if (op === "reject") return Response.json(publicProposal(await rejectProposal(db, session, id)))
    return jsonError(404, "Unknown operation.")
  } catch (err) {
    if (err instanceof ProposalError) return jsonError(err.status, err.message)
    console.error("[vaani] proposal failed:", err instanceof Error ? err.message : err)
    return jsonError(500, "Something went wrong.")
  }
}
