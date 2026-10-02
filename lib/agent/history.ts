import { isToolUIPart } from "ai"
import type { VaaniUIMessage } from "./types"

export class HistoryError extends Error {}

export const MAX_CHAT_MESSAGES = 100

/**
 * The server owns chat history; the browser sends only its newest message.
 * That message may be either
 *   - a new user message, which is appended, or
 *   - the last assistant message carrying the user's approve/reject decisions.
 *     Only those decisions are taken from the client. Every other byte of the
 *     message comes from the stored copy, so history can't be rewritten.
 */
export function mergeIncoming(stored: VaaniUIMessage[], incoming: VaaniUIMessage): VaaniUIMessage[] {
  if (incoming.role === "user") {
    // "Ask again": the last question, still unanswered (the turn was stopped or lost), sent again as it was.
    if (stored.at(-1)?.role === "user" && stored.at(-1)?.id === incoming.id) return stored
    if (stored.some((m) => m.id === incoming.id)) throw new HistoryError("Duplicate message id")
    if (stored.length + 1 > MAX_CHAT_MESSAGES) throw new HistoryError("This chat is full. Start a new one.")
    const parts = incoming.parts.filter((p) => p.type === "text")
    if (parts.length === 0) throw new HistoryError("Message has no text")
    // Only one flag is taken from the client's metadata: that the message was spoken.
    return [...settleUnanswered(stored), { id: incoming.id, role: "user", parts, ...(incoming.metadata?.voice === true && { metadata: { voice: true } }) }]
  }

  const last = stored.at(-1)
  if (incoming.role !== "assistant" || !last || last.role !== "assistant" || last.id !== incoming.id) {
    throw new HistoryError("Only the latest assistant message can be continued")
  }

  const decisions = new Map<string, { approved: boolean; reason?: string }>()
  for (const part of incoming.parts) {
    if (isToolUIPart(part) && part.state === "approval-responded" && part.approval) {
      decisions.set(part.approval.id, {
        approved: part.approval.approved === true,
        reason: typeof part.approval.reason === "string" ? part.approval.reason.slice(0, 200) : undefined,
      })
    }
  }

  let applied = 0
  const parts = last.parts.map((part) => {
    if (!isToolUIPart(part) || part.state !== "approval-requested" || !part.approval) return part
    const decision = decisions.get(part.approval.id)
    if (!decision) return part
    applied++
    return { ...part, state: "approval-responded" as const, approval: { ...part.approval, ...decision } }
  }) as VaaniUIMessage["parts"]

  if (applied === 0) throw new HistoryError("No pending approval matches this response")
  return [...stored.slice(0, -1), { ...last, parts }]
}

export const MOVED_ON = "The user moved on without answering, so nothing was changed."

/**
 * A new message while an approval card is still waiting: the card is closed as declined. Left
 * waiting, the model sees an open request and answers it again instead of the new message.
 */
export function settleUnanswered(stored: VaaniUIMessage[]): VaaniUIMessage[] {
  const last = stored.at(-1)
  if (last?.role !== "assistant" || !last.parts.some((p) => isToolUIPart(p) && p.state === "approval-requested")) return stored
  const parts = last.parts.map((part) =>
    isToolUIPart(part) && part.state === "approval-requested" && part.approval
      ? { ...part, state: "output-denied" as const, approval: { ...part.approval, approved: false as const, reason: MOVED_ON } }
      : part,
  ) as VaaniUIMessage["parts"]
  return [...stored.slice(0, -1), { ...last, parts }]
}

/** Approval ids that were waiting in the stored last message and are answered in the merged one. */
export function answeredApprovals(stored: VaaniUIMessage[], merged: VaaniUIMessage[]): string[] {
  const waiting = new Set(
    (stored.at(-1)?.parts ?? []).flatMap((p) => (isToolUIPart(p) && p.state === "approval-requested" && p.approval ? [p.approval.id] : [])),
  )
  return (merged.at(-1)?.parts ?? []).flatMap((p) => (isToolUIPart(p) && p.state === "approval-responded" && p.approval && waiting.has(p.approval.id) ? [p.approval.id] : []))
}
