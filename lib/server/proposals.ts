import { asSchema, type Tool } from "ai"
import type { Db } from "mongodb"
import { describeProposal } from "@/lib/agent/proposals"
import { planLines, type DayChangeInput } from "@/lib/agent/day-plan"
import { createTools, type CallContactInput } from "@/lib/agent/tools"
import { createProposal, transitionProposal } from "@/lib/db/proposals"
import { collections } from "@/lib/db/mongo"
import type { ActionTool, ProposalDoc, ProposalSource, SessionDoc } from "@/lib/db/schema"
import { splitRecipients } from "@/lib/email/recipients"
import { findConflicts, startsInPast } from "@/lib/scheduling"
import { addMinutes, minutesBetween, nowLocal } from "@/lib/time"
import { endFor, parseProposedTime } from "@/lib/voice/outbound-rules"
import type { CalendarEvent, Workspace } from "@/lib/workspace/types"
import { otherAccount } from "./actions"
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

const PASSED = "That time has already passed"

/** Where a create or a move puts the event, or null for anything else. `moves`: the start changes. */
function slotFor(tool: ActionTool, input: Record<string, unknown>, existing: CalendarEvent | null) {
  if (tool === "create_event") {
    const start = `${input.date}T${input.startTime}`
    return { start, end: addMinutes(start, Number(input.durationMinutes ?? 60)), moves: true }
  }
  // Reaching someone to ask for a time: is the user free then themselves?
  if (tool === "call_contact" && typeof input.wantedTime === "string") {
    const start = parseProposedTime(input.wantedTime)
    if (start) return { start, end: endFor(start, existing ?? undefined, typeof input.durationMinutes === "number" ? input.durationMinutes : undefined), excludeId: existing?.id, moves: true }
  }
  if (tool === "update_event" && existing && (input.newDate || input.newStartTime || input.newDurationMinutes)) {
    const start = `${input.newDate ?? existing.start.slice(0, 10)}T${input.newStartTime ?? existing.start.slice(11)}`
    const duration = Number(input.newDurationMinutes ?? minutesBetween(existing.start, existing.end))
    return { start, end: addMinutes(start, duration), excludeId: existing.id, moves: Boolean(input.newDate || input.newStartTime) }
  }
  return null
}

async function clashWarning(workspace: Workspace, slot: { start: string; end: string; excludeId?: string }): Promise<string | undefined> {
  const day = slot.start.slice(0, 10)
  const sameDay = await workspace.listEvents({ from: `${day}T00:00`, to: `${day}T23:59` }).catch(() => null)
  if (!sameDay) return "Couldn't check your calendar for clashes"
  const clashes = findConflicts(sameDay, slot.start, slot.end, slot.excludeId)
  return clashes.length ? `Clashes with ${clashes.map((c) => `${c.title} (${c.start.slice(11)}-${c.end.slice(11)})`).join(", ")}` : undefined
}

/** Code-computed warnings, same as the chat's approval cards. */
async function warningFor(workspace: Workspace, timeZone: string, tool: ActionTool, input: Record<string, unknown>, existing: CalendarEvent | null): Promise<string | undefined> {
  const slot = slotFor(tool, input, existing)
  if (slot) {
    const passed = slot.moves && startsInPast(slot.start, nowLocal(timeZone)) ? `${PASSED} (${slot.start.replace("T", " ")})` : undefined
    return [passed, await clashWarning(workspace, slot)].filter(Boolean).join(". ") || undefined
  }
  if (tool === "send_email") {
    // Same check as the chat: an address that appears nowhere in the user's mail is worth a second look.
    const owner = workspace.owner().email.toLowerCase()
    const unknown: string[] = []
    for (const addr of splitRecipients(String(input.to)).valid) {
      if (addr === "me" || addr.toLowerCase() === owner) continue
      if ((await workspace.listEmails({ query: addr, limit: 1 }).catch(() => [])).length === 0) unknown.push(addr)
    }
    if (unknown.length) return `${unknown.join(", ")} ${unknown.length === 1 ? "doesn't" : "don't"} appear in your inbox. Check the address before sending.`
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
  const { workspace, mode, account, deps } = agentContext(db, session)
  let input = await validInput(workspace, p.tool, p.input)
  const existing = "eventId" in input ? await workspace.getEvent(String(input.eventId)).catch(() => null) : null
  // An email about a meeting needs the meeting too: its invite is attached.
  if ((p.tool === "update_event" || p.tool === "delete_event" || (p.tool === "send_email" && input.eventId)) && !existing) throw new ProposalError(`No event with id ${String(input.eventId)}`, 404)
  // Reaching someone: what can't work goes back now (no address, the wrong meeting), not after the user approved it;
  // and the card shows the number and address that will be used, even ones filled in from contacts.
  let reachNote: string | undefined
  if (p.tool === "call_contact" && deps.outbound?.check) {
    const r = await deps.outbound.check(input as CallContactInput)
    if (r.problem) throw new ProposalError(r.problem, 400)
    input = { ...input, ...(r.phone && { phone: r.phone }), ...(r.email && { email: r.email }), ...(r.channels && { channels: r.channels }) }
    reachNote = r.note
  }
  // The day changed: the plan is part of what's approved, worked out (and kept) now.
  let plan: string | undefined
  if (p.tool === "change_day" && deps.dayPlan) {
    const dp = await deps.dayPlan(input as DayChangeInput)
    if (!dp.items.length) throw new ProposalError(`There's nothing left on ${String(input.date)} to ${String(input.action)}.`, 400)
    plan = planLines(dp)
  }
  const meeting = p.tool === "call_contact" && typeof input.meetingId === "string" && /^[A-Za-z0-9_@.-]{3,200}$/.test(input.meetingId) ? await workspace.getEvent(input.meetingId).catch(() => null) : null
  const warning = [p.warning, reachNote?.replace(/\.$/, ""), await warningFor(workspace, session.timeZone, p.tool, input, existing ?? meeting)].filter(Boolean).join(". ") || undefined
  const doc = await createProposal(db, {
    sessionId: session._id,
    mode,
    ...(account && { account }),
    source: p.source,
    sourceLabel: p.sourceLabel,
    tool: p.tool,
    input,
    summary: `${describeProposal(p.tool, input, (existing ?? meeting)?.title, (existing ?? meeting)?.start, existing ?? meeting ?? undefined)}${plan ? `: ${plan}` : ""}`,
    warning,
  })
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
 *
 * Approval can come days later, so the calendar is checked again first: a
 * time that has passed fails, and a clash the card didn't show sends the
 * proposal back to pending with the new warning.
 */
export async function approveProposal(db: Db, session: SessionDoc, id: string, edits?: Record<string, unknown>, now = new Date()) {
  const claimed = await transitionProposal(db, session._id, id, "pending", "running")
  if (!claimed) {
    const current = await collections(db).proposals.findOne({ _id: id, sessionId: session._id })
    if (!current) throw new ProposalError("Request not found", 404)
    return current
  }
  const ctx = agentContext(db, session)
  // One clock for the whole approval: the passed-time check and the tool that makes the change.
  ctx.deps.now = () => now
  try {
    if (otherAccount(claimed, session)) throw new ProposalError("That request was made for a different workspace.", 409)
    const allowed = EDITABLE[claimed.tool] ?? []
    const patch = Object.fromEntries(Object.entries(edits ?? {}).filter(([k]) => allowed.includes(k)))
    const input = await validInput(ctx.workspace, claimed.tool, { ...claimed.input, ...patch })
    const existing = claimed.tool === "update_event" ? await ctx.workspace.getEvent(String(input.eventId)).catch(() => null) : null
    if (claimed.tool === "update_event" && !existing) throw new ProposalError("That event isn't in your calendar any more, so nothing was changed.", 404)
    const slot = slotFor(claimed.tool, input, existing)
    if (slot) {
      if (slot.moves && startsInPast(slot.start, nowLocal(session.timeZone, now))) throw new ProposalError(PASSED, 409)
      const clash = await clashWarning(ctx.workspace, slot)
      if (clash?.startsWith("Clashes with") && !(claimed.warning ?? "").includes(clash)) {
        const warning = [...(claimed.warning ?? "").split(". ").filter((w) => w && !w.startsWith("Clashes with") && !w.startsWith(PASSED)), clash].join(". ")
        await transitionProposal(db, session._id, id, "running", "pending", { warning })
        throw new ProposalError(`Your calendar changed since this was suggested. ${clash}. Check it and approve again.`, 409)
      }
    }
    const tools = createTools(ctx.workspace, ctx.deps)
    const t: Tool = tools[claimed.tool]
    const result = await t.execute!(input, { toolCallId: claimed._id, messages: [], context: {} })
    await transitionProposal(db, session._id, id, "running", "approved", { result, input })
    await afterDecision(db, session, claimed, true, now)
  } catch (err) {
    await transitionProposal(db, session._id, id, "running", "failed", { error: err instanceof Error ? err.message : String(err) })
    if (err instanceof ProposalError) throw err
  }
  return (await collections(db).proposals.findOne({ _id: id }))!
}

export async function rejectProposal(db: Db, session: SessionDoc, id: string) {
  const was = await transitionProposal(db, session._id, id, "pending", "rejected")
  const current = await collections(db).proposals.findOne({ _id: id, sessionId: session._id })
  if (!current) throw new ProposalError("Request not found", 404)
  if (!was) return current
  await afterDecision(db, session, current, false)
  return (await collections(db).proposals.findOne({ _id: id })) ?? current
}

/** A reschedule that came from a phone call: the contact is told once the user decides. The sentence is kept for Vaani to say. */
async function afterDecision(db: Db, session: SessionDoc, p: ProposalDoc, approved: boolean, now = new Date()) {
  // A move, or a meeting found with someone (booked: they're told).
  if (p.source !== "call" || (p.tool !== "update_event" && p.tool !== "create_event")) return
  try {
    const { afterProposalDecided } = await import("./outbound")
    const said = await afterProposalDecided(db, session, p, approved, now)
    if (said) await collections(db).proposals.updateOne({ _id: p._id }, { $set: { followUp: said } })
  } catch (err) {
    console.error("[vaani] after-call follow-up failed:", err instanceof Error ? err.message : err)
  }
}

/** What the app shows for a proposal (no internal fields). */
export const publicProposal = (p: ProposalDoc) => ({
  followUp: p.followUp ?? null,
  /** A talk link's WhatsApp message, ready for the user to send. */
  whatsapp: (p.result as { calling?: { whatsappUrl?: string | null } } | undefined)?.calling?.whatsappUrl ?? null,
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
