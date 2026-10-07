// Pure helpers shared by the server and the browser (no tool implementations here).

import type { ActionTool } from "@/lib/db/schema"

/** Tools that change the user's world. The agent can propose them; only the user can approve them. */
export const APPROVAL_REQUIRED = ["create_event", "update_event", "delete_event", "send_email", "call_contact", "change_day", "protect_time", "unsubscribe"] as const

const s = (v: unknown) => (typeof v === "string" ? v : "")

/** The guests create_event invites: the addresses it was given. */
export const guestsOf = (input: Record<string, unknown>) => (Array.isArray(input.attendees) ? input.attendees.map(s).filter(Boolean) : [])

/** Whether create_event adds a Google Meet link: as asked, else whenever it invites someone. */
export const wantsMeet = (input: Record<string, unknown>) => (typeof input.meet === "boolean" ? input.meet : guestsOf(input).length > 0)

/** What Google emails the guests of an event it invited them to, when it's changed or deleted (else nothing). */
export function guestNotice(tool: ActionTool, event?: { attendees?: string[]; invited?: boolean }): string {
  if (!event?.invited || !event.attendees?.length) return ""
  if (tool === "update_event") return `Google emails the change to ${event.attendees.join(", ")}`
  if (tool === "delete_event") return `Google emails a cancellation to ${event.attendees.join(", ")}`
  return ""
}

/**
 * The one-line description on an approval card. Built by code from the exact
 * input that will run, so a model (or an MCP client) can't word its way past it.
 * With the event's start, an update or delete names the occurrence (a weekly
 * standup has one per week). With the event itself, it also says what Google
 * emails its guests, and what an email about it carries.
 */
export function describeProposal(
  tool: ActionTool,
  input: Record<string, unknown>,
  eventTitle?: string,
  eventStart?: string,
  event?: { attendees?: string[]; invited?: boolean; joinUrl?: string },
): string {
  const when = eventStart ? ` (${eventStart.slice(0, 10)} ${eventStart.slice(11, 16)})` : ""
  const notice = guestNotice(tool, event)
  switch (tool) {
    case "create_event": {
      const guests = guestsOf(input)
      const meet = wantsMeet(input)
      const invites = guests.length ? `; Google sends invites to ${guests.join(", ")}${meet ? " with a Meet link" : ""}` : meet ? " with a Google Meet link" : ""
      return `Create "${s(input.title)}" on ${s(input.date)} at ${s(input.startTime)} (${Number(input.durationMinutes ?? 60)} min)${input.location ? ` at ${s(input.location)}` : ""}${invites}`
    }
    case "update_event": {
      const changes = [
        input.newTitle && `rename to "${s(input.newTitle)}"`,
        (input.newDate || input.newStartTime) && `move to ${[s(input.newDate), s(input.newStartTime)].filter(Boolean).join(" ")}`,
        input.newDurationMinutes && `make it ${Number(input.newDurationMinutes)} min`,
        input.newLocation && `set location to ${s(input.newLocation)}`,
      ].filter(Boolean)
      return `Change "${eventTitle ?? s(input.eventId)}"${when}: ${changes.join(", ") || "no changes"}${notice ? `; ${notice}` : ""}`
    }
    case "delete_event":
      return `Delete "${eventTitle ?? s(input.eventId)}"${when}${notice ? `; ${notice}` : ""}`
    case "send_email": {
      // Without the event at hand (the chat's card), the server's note on the card names it.
      const meeting = eventTitle ? ` for "${eventTitle}"${when}` : " for the meeting"
      const invite = input.eventId ? ` with a calendar invite (.ics)${meeting}${event?.joinUrl ? " and its Meet link" : ""}` : ""
      return `Email ${s(input.to)}: "${s(input.subject)}"${invite}`
    }
    case "unsubscribe": {
      const who = Array.isArray(input.senders) ? (input.senders as unknown[]).map(s).filter(Boolean) : []
      return `Unsubscribe from ${who.length === 1 ? who[0] : `${who.length} senders: ${who.slice(0, 5).join(", ")}${who.length > 5 ? "…" : ""}`} (by their own unsubscribe link or email)`
    }
    case "protect_time": {
      const m = Number(input.minutes ?? 60)
      const len = m % 60 === 0 ? `${m / 60} hour${m === 60 ? "" : "s"}` : `${m} min`
      const d = Array.isArray(input.days) ? (input.days as number[]) : []
      const days = !d.length || d.length === 7 ? "every day" : [...d].sort().join() === "1,2,3,4,5" ? "on weekdays" : `on ${[...d].sort().map((x) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][x]).join(", ")}`
      const window = `between ${s(input.from) || "08:00"} and ${s(input.to) || "21:00"}`
      const prefer = input.prefer && input.prefer !== "any" ? `, ${s(input.prefer)}s if possible` : ""
      return `Protect ${len} for ${s(input.title)} ${days}, ${window}${prefer}: added to your calendar each day, and moved if a meeting lands on it`
    }
    case "change_day": {
      const part = input.fromTime || input.untilTime ? ` (${input.fromTime ? `from ${s(input.fromTime)}` : ""}${input.fromTime && input.untilTime ? " " : ""}${input.untilTime ? `until ${s(input.untilTime)}` : ""})` : ""
      const where = input.action === "cancel" ? "Cancel" : "Move"
      const to = input.action !== "cancel" && input.moveFrom ? ` to ${s(input.moveFrom)}${input.moveTo && input.moveTo !== input.moveFrom ? `-${s(input.moveTo)}` : ""}` : input.action !== "cancel" ? " to the next free times" : ""
      const tell = input.tellGuests === false ? "; guests aren't told" : `; guests are told${input.reason ? `: "${s(input.reason)}"` : ""}`
      return `${where} the meetings on ${s(input.date)}${part}${to}${tell}`
    }
    case "call_contact":
    {
      const by = Array.isArray(input.channels) && input.channels.length ? (input.channels as string[]).map((c) => (c === "email" ? "email" : "WhatsApp")).join(" and ") : null
      const reach = [s(input.email), s(input.phone)].filter(Boolean).join(", ")
      // The meeting it's about, by name: a wrong one picked by the model is the user's to catch here.
      const about = eventTitle ? ` about "${eventTitle}"${when}` : ""
      // The day it resolved to, so a "tomorrow" said after midnight is the user's to catch here.
      const wantedAt = s(input.wantedTime).replace("T", " ").slice(0, 16)
      const weekdayOf = (at: string) => (/^\d{4}-\d{2}-\d{2}/.test(at) ? `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(`${at.slice(0, 10)}T12:00:00Z`).getUTCDay()]} ` : "")
      const weekday = weekdayOf(wantedAt)
      const wanted = wantedAt ? `, asking for ${weekday}${wantedAt}` : ""
      // The follow-up she'll make by herself later: on the card, so the user agrees to it here.
      const cb = input.checkBack as { at?: unknown; ask?: unknown; onlyIfUnanswered?: unknown } | undefined
      const cbAt = s(cb?.at).replace("T", " ").slice(0, 16)
      const checkBack = cb && cbAt ? `; checks back on ${weekdayOf(cbAt)}${cbAt} ${cb.onlyIfUnanswered ? "if there's no answer" : `unless ${s(input.name).split(" ")[0]} gets back first`}, asking: "${s(cb.ask).slice(0, 120)}"` : ""
      // Finding a time: what, how long and the days, so a wrong week is the user's to catch here.
      const between = input.between as { from?: unknown; to?: unknown } | undefined
      const days = between?.from ? ` between ${weekdayOf(s(between.from))}${s(between.from)} and ${weekdayOf(s(between.to))}${s(between.to)}` : ""
      if (input.purpose === "schedule") return `Find a time with ${s(input.name)}${reach ? ` (${reach})` : ""} for "${s(input.meetingTitle) || `Meeting with ${s(input.name).split(" ")[0]}`}" (${Number(input.durationMinutes ?? 30)} min)${days}${wanted} ${by ? `by ${by} ` : ""}and say: "${s(input.message).slice(0, 160)}${s(input.message).length > 160 ? "…" : ""}"; books nothing until you say yes${checkBack}`
      return `Reach out to ${s(input.name)}${reach ? ` (${reach})` : ""}${about}${wanted} ${by ? `by ${by} ` : ""}and say: "${s(input.message).slice(0, 160)}${s(input.message).length > 160 ? "…" : ""}"${checkBack}`
    }
  }
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
const spokenDay = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`)
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
}
const spokenClock = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number)
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`
}

/**
 * An approval card's line as she'd say it: "on 2026-10-04 at 13:00 (60 min)" becomes "on Sunday 4
 * October at 1 PM for an hour". For the voice (`voice`), addresses and numbers are left out: they're
 * on the card, and read aloud they're noise.
 */
export function spokenSummary(summary: string, opts: { voice: boolean }): string {
  let out = summary
    // A day's plan: "→" said as "to".
    .replace(/ → /g, " to ")
    // "Thu 2026-10-08" on the card: the spoken date names the day itself.
    .replace(/\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (?=\d{4}-\d{2}-\d{2})/g, "")
    .replace(/(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/g, (_m, d: string, t: string) => `${spokenDay(d)} at ${spokenClock(t)}`)
    .replace(/(\d{4}-\d{2}-\d{2}) at (\d{2}:\d{2})/g, (_m, d: string, t: string) => `${spokenDay(d)} at ${spokenClock(t)}`)
    .replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (_m, d: string) => spokenDay(d))
    .replace(/\bat (\d{2}:\d{2})\b/g, (_m, t: string) => `at ${spokenClock(t)}`)
    .replace(/ \((\d+) min\)/g, (_m, n: string) => (n === "60" ? " for an hour" : ` for ${n} minutes`))
    .replace(/\((\w+day \d+ \w+ at [^)]+)\)/g, "on $1")
  if (opts.voice)
    out = out
      .replace(/ \([^)]*(@|\+?\d{6,})[^)]*\)/g, "")
      .replace(/ \(\.ics\)/g, "")
      // "priya@acme.example" said as "priya".
      .replace(/\b([A-Za-z0-9._%+-]+)@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "$1")
  return out
}

/**
 * Models sometimes double-escape newlines inside nested JSON ("Hi,\\n\\nThanks").
 * Only applied when the text has escaped newlines and no real ones.
 */
export const unescapeNewlines = (text: string) => (text.includes("\\n") && !text.includes("\n") ? text.replace(/\\n/g, "\n") : text)

export const isWriteTool = (name: string): name is ActionTool => (APPROVAL_REQUIRED as readonly string[]).includes(name)
