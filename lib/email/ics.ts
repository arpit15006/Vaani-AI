import { localToInstant } from "@/lib/time"
import type { CalendarEvent } from "@/lib/workspace/types"
import { EMAIL_RE } from "./recipients"

/** The file name of the invitation attached to meeting emails. */
export const ICS_FILENAME = "invite.ics"
/** Its MIME type: METHOD:REQUEST inside, so mail apps show it as an invitation with RSVP buttons. */
export const ICS_CONTENT_TYPE = 'text/calendar; charset="UTF-8"; method=REQUEST'

/** UTC in the iCalendar basic format, e.g. "20261006T103000Z". */
function utc(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "")
}

/** A TEXT value (RFC 5545 3.3.11): backslashes, semicolons, commas and newlines escaped. */
export function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n")
}

/** A parameter value such as CN: quoted, with the characters a quoted value can't hold removed. */
function paramValue(value: string): string {
  return `"${value.replace(/["\r\n\t\x00-\x1f\x7f]+/g, " ").trim()}"`
}

/**
 * Lines longer than 75 octets are folded (RFC 5545 3.1): CRLF and one space,
 * the space counting toward the next line. A multi-byte character is never split.
 */
export function foldLine(line: string): string {
  const encoder = new TextEncoder()
  const lines: string[] = []
  let current = ""
  let octets = 0
  for (const ch of line) {
    const size = encoder.encode(ch).length
    if (octets + size > (lines.length === 0 ? 75 : 74)) {
      lines.push(current)
      current = ""
      octets = 0
    }
    current += ch
    octets += size
  }
  lines.push(current)
  return lines.join("\r\n ")
}

/**
 * A calendar invitation (METHOD:REQUEST) for one event, attached to emails
 * about it so any mail app can add it to a calendar. Times are written in UTC
 * from the event's wall-clock times in the user's timezone. The UID is
 * Google's own when the event has one, so a guest who also got Google's
 * invitation ends up with one event, not two.
 */
export function buildIcs(
  event: Pick<CalendarEvent, "id" | "title" | "start" | "end" | "location" | "attendees" | "joinUrl" | "ical">,
  opts: { timeZone: string; organizer: { name: string; email: string }; recipients?: string[]; now?: Date },
): string {
  const organizer = opts.organizer.email.toLowerCase()
  const guests = [...new Set([...(event.attendees ?? []), ...(opts.recipients ?? [])].map((a) => a.trim().toLowerCase()))].filter((a) => EMAIL_RE.test(a) && a !== organizer)
  // A link is written as is (URL is not a TEXT value), so only a plain https one is used.
  const joinUrl = event.joinUrl && /^https:\/\/[^\s"<>\\]+$/.test(event.joinUrl) ? event.joinUrl : undefined
  const description = joinUrl ? `Join with Google Meet: ${joinUrl}` : ""
  const lines = [
    "BEGIN:VCALENDAR",
    "PRODID:-//Vaani//Vaani//EN",
    "VERSION:2.0",
    "CALSCALE:GREGORIAN",
    "METHOD:REQUEST",
    "BEGIN:VEVENT",
    `UID:${(event.ical?.uid ?? `${event.id}@vaani`).replace(/[\r\n]+/g, "")}`,
    `SEQUENCE:${event.ical?.sequence ?? 0}`,
    `DTSTAMP:${utc(opts.now ?? new Date())}`,
    `DTSTART:${utc(localToInstant(event.start, opts.timeZone))}`,
    `DTEND:${utc(localToInstant(event.end, opts.timeZone))}`,
    `SUMMARY:${escapeText(event.title)}`,
    // With no place given, the call link is where it happens.
    ...(event.location || joinUrl ? [`LOCATION:${escapeText(event.location || joinUrl!)}`] : []),
    ...(description ? [`DESCRIPTION:${escapeText(description)}`] : []),
    ...(joinUrl ? [`URL:${joinUrl}`] : []),
    EMAIL_RE.test(organizer) ? `ORGANIZER;CN=${paramValue(opts.organizer.name || organizer)}:mailto:${organizer}` : "",
    ...guests.map((a) => `ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${a}`),
    "STATUS:CONFIRMED",
    "TRANSP:OPAQUE",
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter(Boolean)
  return `${lines.map(foldLine).join("\r\n")}\r\n`
}
