import { isToolUIPart } from "ai"
import type { VaaniUIMessage } from "./types"

// Follow-ups like "send it", "add Priya too" or "make it 5 pm" need to know what
// "it" is. This keeps a one-line record of the email and the event being worked
// on, read straight from the tool calls (no model tokens), with their real status.

const RECENT = 20

type Part = { type: string; state?: string; input?: Record<string, unknown>; output?: Record<string, unknown>; errorText?: string; approval?: { approved?: boolean } }

function status(p: Part): string | null {
  switch (p.state) {
    case "approval-requested":
      return "waiting for the user's approval"
    case "approval-responded":
      return p.approval?.approved ? "approved" : "rejected by the user"
    case "output-denied":
      return "rejected by the user"
    case "output-error":
      return `failed (${(p.errorText ?? "").slice(0, 80)})`
    case "output-available": {
      const o = p.output ?? {}
      if (typeof o.userReversed === "string") return p.type === "tool-send_email" ? "cancelled by the user" : "undone by the user"
      if (typeof o.deliveryFailed === "string") return "NOT sent (it failed)"
      return p.type === "tool-send_email" ? "sent" : "done"
    }
    default:
      return null
  }
}

const q = (v: unknown) => `"${String(v ?? "").slice(0, 60)}"`

function describe(tool: string, input: Record<string, unknown>): string | null {
  switch (tool) {
    case "send_email":
      return `Email to ${String(input.to ?? "?").slice(0, 120)} ${q(input.subject)}`
    case "create_event":
      return `New event ${q(input.title)} ${input.date ?? ""} ${input.startTime ?? ""}`.trim()
    case "update_event":
      return `Change to event ${q(input.newTitle ?? input.eventId)}`
    case "delete_event":
      return `Deleting event ${q(input.eventId)}`
    default:
      return null
  }
}

/** "[Current task] Email to ... : sent. New event ... : waiting for the user's approval." or "". */
export function currentTask(messages: VaaniUIMessage[]): string {
  let email: string | null = null
  let event: string | null = null
  for (const m of messages.slice(-RECENT).reverse()) {
    if (m.role !== "assistant") continue
    for (const raw of [...m.parts].reverse()) {
      if (!isToolUIPart(raw)) continue
      const p = raw as unknown as Part
      const s = status(p)
      if (!s) continue
      const tool = p.type.slice(5)
      // A plan's steps share its approval status.
      const steps = tool === "propose_changes" ? ((p.input?.changes as { tool: string; input: Record<string, unknown> }[] | undefined) ?? []) : [{ tool, input: p.input ?? {} }]
      for (const step of steps) {
        const what = describe(step.tool, step.input ?? {})
        if (!what) continue
        if (step.tool === "send_email") email ??= `${what}: ${s}`
        else event ??= `${what}: ${s}`
      }
    }
    if (email && event) break
  }
  const items = [email, event].filter(Boolean)
  return items.length ? `[Current task] ${items.join(". ")}. "It", "that" or "send it" usually mean this.` : ""
}
