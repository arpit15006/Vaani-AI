import { asSchema, type Tool } from "ai"
import type { Db } from "mongodb"
import { describeProposal } from "@/lib/agent/proposals"
import { createTools } from "@/lib/agent/tools"
import { createProposal, transitionProposal } from "@/lib/db/proposals"
import { collections } from "@/lib/db/mongo"
import type { ActionTool, ProposalDoc, ProposalSource, SessionDoc } from "@/lib/db/schema"
import { findConflicts } from "@/lib/scheduling"
import { addMinutes } from "@/lib/time"
import type { Workspace } from "@/lib/workspace/types"
import { agentContext } from "./agent-context"
import { pushConfigured, sendToSession } from "./push"

export class ProposalError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

async function validInput(workspace: Workspace, tool: ActionTool, input: unknown): Promise<Record<string, unknown>> {
  const t: Tool = createTools(workspace)[tool]
  const result = await asSchema(t.inputSchema).validate!(input)
  if (!result.success) throw new ProposalError(`Invalid ${tool} request: ${result.error.message.slice(0, 200)}`, 400)
  return result.value as Record<string, unknown>
}

/** Code-computed warnings, same as the chat's approval cards. */
async function warningFor(workspace: Workspace, tool: ActionTool, input: Record<string, unknown>): Promise<string | undefined> {
  if (tool === "create_event") {
    const start = `${input.date}T${input.startTime}`
    const sameDay = await workspace.listEvents({ from: `${input.date}T00:00`, to: `${input.date}T23:59` }).catch(() => [])
    const clashes = findConflicts(sameDay, start, addMinutes(start, Number(input.durationMinutes ?? 60)))
    if (clashes.length) return `Clashes with ${clashes.map((c) => `${c.title} (${c.start.slice(11)}-${c.end.slice(11)})`).join(", ")}`
  }
  if (tool === "send_email") {
    // Same check as the chat: an address that appears nowhere in the user's mail is worth a second look.
    const to = String(input.to).toLowerCase()
    const known = to === workspace.owner().email.toLowerCase() || ["me", "myself"].includes(to) || (await workspace.listEmails({ query: to, limit: 1 }).catch(() => [])).length > 0
    if (!known) return `${input.to} doesn't appear in your inbox. Check the address before sending.`
  }
  return undefined
}

/**
 * Stores a write for the user to approve later, and nudges their phone if
 * they turned on notifications. Input is validated against the tool's schema
 * now, and again when it runs.
 */
export async function propose(
  db: Db,
  session: SessionDoc,
  p: { source: ProposalSource; sourceLabel: string; tool: ActionTool; input: unknown; warning?: string; notify?: boolean },
): Promise<ProposalDoc> {
  const { workspace, mode } = agentContext(db, session)
  const input = await validInput(workspace, p.tool, p.input)
  const title = "eventId" in input ? await workspace.getEvent(String(input.eventId)).then((e) => e.title).catch(() => undefined) : undefined
  if ((p.tool === "update_event" || p.tool === "delete_event") && !title) throw new ProposalError(`No event with id ${String(input.eventId)}`, 404)
  const warning = [p.warning, await warningFor(workspace, p.tool, input)].filter(Boolean).join(". ") || undefined
  const doc = await createProposal(db, { sessionId: session._id, mode, source: p.source, sourceLabel: p.sourceLabel, tool: p.tool, input, summary: describeProposal(p.tool, input, title), warning })
  if (p.notify !== false && pushConfigured()) {
    await sendToSession(db, session._id, { title: `${p.sourceLabel} needs your OK`, body: doc.summary, url: "/chat?review=1", tag: "proposal" }).catch((err) =>
      console.warn("[vaani] proposal push failed:", err instanceof Error ? err.message : err),
    )
  }
  return doc
}

/** Only the wording of a drafted email may be edited before approving. */
const EDITABLE: Partial<Record<ActionTool, string[]>> = { send_email: ["subject", "body"] }

/**
 * Runs an approved proposal through the same tool code the chat uses, so it
 * gets the same undo log and delayed-send window. Exactly once: the status
 * flips pending -> running atomically before anything happens.
 */
export async function approveProposal(db: Db, session: SessionDoc, id: string, edits?: Record<string, unknown>) {
  const claimed = await transitionProposal(db, session._id, id, "pending", "running")
  if (!claimed) {
    const current = await collections(db).proposals.findOne({ _id: id, sessionId: session._id })
    if (!current) throw new ProposalError("Request not found", 404)
    return current
  }
  const ctx = agentContext(db, session)
  try {
    if (claimed.mode !== ctx.mode) throw new ProposalError("That request was made for a different workspace.", 409)
    const allowed = EDITABLE[claimed.tool] ?? []
    const patch = Object.fromEntries(Object.entries(edits ?? {}).filter(([k]) => allowed.includes(k)))
    const input = await validInput(ctx.workspace, claimed.tool, { ...claimed.input, ...patch })
    const tools = createTools(ctx.workspace, ctx.deps)
    const t: Tool = tools[claimed.tool]
    const result = await t.execute!(input, { toolCallId: claimed._id, messages: [], context: {} })
    await transitionProposal(db, session._id, id, "running", "approved", { result, input })
  } catch (err) {
    await transitionProposal(db, session._id, id, "running", "failed", { error: err instanceof Error ? err.message : String(err) })
    if (err instanceof ProposalError) throw err
  }
  return (await collections(db).proposals.findOne({ _id: id }))!
}

export async function rejectProposal(db: Db, session: SessionDoc, id: string) {
  await transitionProposal(db, session._id, id, "pending", "rejected")
  const current = await collections(db).proposals.findOne({ _id: id, sessionId: session._id })
  if (!current) throw new ProposalError("Request not found", 404)
  return current
}

/** What the app shows for a proposal (no internal fields). */
export const publicProposal = (p: ProposalDoc) => ({
  id: p._id,
  source: p.source,
  sourceLabel: p.sourceLabel,
  tool: p.tool,
  summary: p.summary,
  warning: p.warning ?? null,
  status: p.status,
  error: p.error ?? null,
  // Editable email drafts show their text.
  draft: p.tool === "send_email" ? { to: p.input.to, subject: p.input.subject, body: p.input.body } : null,
  actionId: (p.result as { actionId?: string; scheduled?: { actionId: string } } | undefined)?.actionId ?? (p.result as { scheduled?: { actionId: string } } | undefined)?.scheduled?.actionId ?? null,
  createdAt: p.createdAt,
})
