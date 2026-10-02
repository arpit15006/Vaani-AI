// Pure helpers shared by the server and the browser (no tool implementations here).

import type { ActionTool } from "@/lib/db/schema"

/** Tools that change the user's world. The agent can propose them; only the user can approve them. */
export const APPROVAL_REQUIRED = ["create_event", "update_event", "delete_event", "send_email", "call_contact"] as const

const s = (v: unknown) => (typeof v === "string" ? v : "")

/**
 * The one-line description on an approval card. Built by code from the exact
 * input that will run, so a model (or an MCP client) can't word its way past it.
 * With the event's start, an update or delete names the occurrence (a weekly
 * standup has one per week).
 */
export function describeProposal(tool: ActionTool, input: Record<string, unknown>, eventTitle?: string, eventStart?: string): string {
  const when = eventStart ? ` (${eventStart.slice(0, 10)} ${eventStart.slice(11, 16)})` : ""
  switch (tool) {
    case "create_event":
      return `Create "${s(input.title)}" on ${s(input.date)} at ${s(input.startTime)} (${Number(input.durationMinutes ?? 60)} min)${input.location ? ` at ${s(input.location)}` : ""}`
    case "update_event": {
      const changes = [
        input.newTitle && `rename to "${s(input.newTitle)}"`,
        (input.newDate || input.newStartTime) && `move to ${[s(input.newDate), s(input.newStartTime)].filter(Boolean).join(" ")}`,
        input.newDurationMinutes && `make it ${Number(input.newDurationMinutes)} min`,
        input.newLocation && `set location to ${s(input.newLocation)}`,
      ].filter(Boolean)
      return `Change "${eventTitle ?? s(input.eventId)}"${when}: ${changes.join(", ") || "no changes"}`
    }
    case "delete_event":
      return `Delete "${eventTitle ?? s(input.eventId)}"${when}`
    case "send_email":
      return `Email ${s(input.to)}: "${s(input.subject)}"`
    case "call_contact":
    {
      const by = Array.isArray(input.channels) && input.channels.length ? (input.channels as string[]).map((c) => (c === "email" ? "email" : "WhatsApp")).join(" and ") : null
      const reach = [s(input.email), s(input.phone)].filter(Boolean).join(", ")
      // The meeting it's about, by name: a wrong one picked by the model is the user's to catch here.
      const about = eventTitle ? ` about "${eventTitle}"${when}` : ""
      // The day it resolved to, so a "tomorrow" said after midnight is the user's to catch here.
      const wantedAt = s(input.wantedTime).replace("T", " ").slice(0, 16)
      const weekday = /^\d{4}-\d{2}-\d{2}/.test(wantedAt) ? `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(`${wantedAt.slice(0, 10)}T12:00:00Z`).getUTCDay()]} ` : ""
      const wanted = wantedAt ? `, asking for ${weekday}${wantedAt}` : ""
      return `Reach out to ${s(input.name)}${reach ? ` (${reach})` : ""}${about}${wanted} ${by ? `by ${by} ` : ""}and say: "${s(input.message).slice(0, 160)}${s(input.message).length > 160 ? "…" : ""}"`
    }
  }
}

/**
 * Models sometimes double-escape newlines inside nested JSON ("Hi,\\n\\nThanks").
 * Only applied when the text has escaped newlines and no real ones.
 */
export const unescapeNewlines = (text: string) => (text.includes("\\n") && !text.includes("\n") ? text.replace(/\\n/g, "\n") : text)

export const isWriteTool = (name: string): name is ActionTool => (APPROVAL_REQUIRED as readonly string[]).includes(name)
