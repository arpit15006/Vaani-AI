import { z } from "zod"

// Wall-clock local datetime in the user's timezone, e.g. "2026-09-26T15:00"
export const localDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Expected YYYY-MM-DDTHH:mm")

export const calendarEventSchema = z.object({
  id: z.string().max(64),
  title: z.string().max(200),
  start: localDateTime,
  end: localDateTime,
  location: z.string().max(200).optional(),
  attendees: z.array(z.string().max(200)).max(20).optional(),
  /** Video call link (Google Meet), when the event has one. */
  joinUrl: z.string().max(300).optional(),
  /** The event in Google Calendar. */
  url: z.string().max(500).optional(),
  /** Google emailed the attendees an invitation (Vaani created it with invites), so a change or deletion is emailed to them too. */
  invited: z.boolean().optional(),
  /** Google's iCalendar UID and sequence, for the .ics attached to emails about it. */
  ical: z.object({ uid: z.string().max(300), sequence: z.number().int().min(0) }).optional(),
})

export const emailSchema = z.object({
  id: z.string().max(64),
  from: z.string().max(200),
  to: z.string().max(200),
  subject: z.string().max(300),
  body: z.string().max(5000),
  receivedAt: localDateTime,
  unread: z.boolean(),
})

export const sentEmailSchema = z.object({
  id: z.string().max(64),
  to: z.string().max(200),
  subject: z.string().max(300),
  // A little over the 5000 a draft may have: a meeting's Meet link can be added to it.
  body: z.string().max(5400),
  sentAt: localDateTime,
  /** The calendar invitation attached to an email about a meeting. */
  invite: z.object({ filename: z.string().max(60), ics: z.string().max(10_000) }).optional(),
})

export const demoStateSchema = z.object({
  version: z.literal(1),
  owner: z.object({ name: z.string().max(100), email: z.string().max(200) }),
  events: z.array(calendarEventSchema).max(100),
  inbox: z.array(emailSchema).max(100),
  sent: z.array(sentEmailSchema).max(100),
})

export type CalendarEvent = z.infer<typeof calendarEventSchema>
export type Email = z.infer<typeof emailSchema>
export type SentEmail = z.infer<typeof sentEmailSchema>
export type DemoState = z.infer<typeof demoStateSchema>

/**
 * `meet`: create it with a Google Meet link. `invite`: Google emails each attendee an
 * invitation. Both are off unless asked for, so nothing is sent that the approval card
 * didn't say.
 */
export type NewEvent = Omit<CalendarEvent, "id" | "joinUrl" | "url" | "invited" | "ical"> & { meet?: boolean; invite?: boolean }
export type EventPatch = Partial<Omit<CalendarEvent, "id" | "joinUrl" | "url" | "invited" | "ical">>

/** An email to send. `event`: the meeting it's about, attached as a calendar invitation (.ics). */
export interface OutgoingEmail {
  to: string
  subject: string
  body: string
  event?: CalendarEvent
}

/**
 * Everything the agent can do to a user's workspace. Tools only talk to this
 * interface, so the same agent runs against the sandboxed demo workspace or a
 * real Google account.
 */
/** Someone the user can email: from contacts, people they've emailed, the inbox or events. */
export interface Contact {
  name: string
  email: string
  source: "contacts" | "other" | "inbox" | "sent" | "calendar" | "memory"
  /** Phone numbers as saved (Google Contacts only), for calls Vaani makes. */
  phones?: string[]
  /** Their birthday as saved in Google Contacts: "MM-DD", or "YYYY-MM-DD" with the year. */
  birthday?: string
}

export interface Workspace {
  readonly kind: "demo" | "google"
  owner(): { name: string; email: string }
  listEvents(range: { from: string; to: string }, query?: string): Promise<CalendarEvent[]>
  getEvent(id: string): Promise<CalendarEvent>
  createEvent(event: NewEvent): Promise<CalendarEvent>
  updateEvent(id: string, patch: EventPatch): Promise<CalendarEvent>
  deleteEvent(id: string): Promise<CalendarEvent>
  /** `primaryOnly`: Gmail's Primary tab only (no Promotions, Social, Updates or Forums). */
  listEmails(opts: { query?: string; unreadOnly?: boolean; primaryOnly?: boolean; limit: number }): Promise<Email[]>
  readEmail(id: string): Promise<Email>
  /** Emails with attachments matching a search, with the files' names. */
  findAttachments?(query: string, limit: number): Promise<FoundFile[]>
  /** Bulk senders in the last weeks, with how to unsubscribe from each (from their own headers). */
  listSenders?(days: number, limit: number): Promise<BulkSender[]>
  /** One email's attachment (a PDF by default; by name when there are several), as bytes. */
  readAttachment?(emailId: string, filename?: string): Promise<{ filename: string; type: string; bytes: Uint8Array }>
  /** Google Drive files matching a search (names and links only); only with the Drive permission. */
  searchDrive?(query: string, limit: number): Promise<FoundFile[]>
  /** Mail the user sent (from anywhere), newest first, since a moment (Unix seconds). `from` is the user. */
  listSent?(opts: { afterSeconds: number; limit: number }): Promise<Email[]>
  sendEmail(email: OutgoingEmail): Promise<SentEmail>
  /** People the user can email. Never throws: an empty list when unavailable. */
  listContacts(): Promise<Contact[]>
}

/** Someone who sends the user bulk mail (newsletters, promotions), and how to stop it. */
export interface BulkSender {
  name: string
  address: string
  /** Emails from them in the period, and how many are still unread. */
  count: number
  unread: number
  lastSubject: string
  /** From List-Unsubscribe: an address to email, a link, and whether the link takes a one-click POST (RFC 8058). */
  unsubscribe: { mailto?: string; url?: string; oneClick: boolean }
}

/** A file found for the user: in an email (with the email's subject and sender) or in Drive. */
export interface FoundFile {
  where: "email" | "drive"
  /** The email it's attached to (for reading it). */
  emailId?: string
  /** The file's name (or names, for an email with several). */
  names: string[]
  /** The email's subject, or the file's name. */
  title: string
  from?: string
  /** Local "YYYY-MM-DDTHH:mm", or Drive's last change. */
  when: string
  url: string
}

export class WorkspaceError extends Error {}
