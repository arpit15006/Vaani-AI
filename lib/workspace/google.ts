import { randomUUID } from "node:crypto"
import { buildIcs, ICS_CONTENT_TYPE, ICS_FILENAME } from "@/lib/email/ics"
import { LOGO } from "@/lib/email/logo"
import { EMAIL_RE, recipientProblem, splitRecipients } from "@/lib/email/recipients"
import { renderEmail, type EmailSender } from "@/lib/email/template"
import { SITE_URL } from "@/lib/site/url"
import { localToInstant, nowLocal } from "@/lib/time"
import {
  WorkspaceError,
  type CalendarEvent,
  type Email,
  type EventPatch,
  type NewEvent,
  type OutgoingEmail,
  type SentEmail,
  type Contact,
  type FoundFile,
  type BulkSender,
  type Workspace,
} from "./types"

const CAL = "https://www.googleapis.com/calendar/v3/calendars/primary/events"
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me/messages"
const PEOPLE = "https://people.googleapis.com/v1"
// Two pages of each list is plenty to find someone by name, and keeps a refresh fast.
const CONTACT_PAGES = 2
// A busy week of events, in pages of 50; enough for any range the agent asks about.
const EVENT_PAGES = 5

/** "MM-DD", or "YYYY-MM-DD" when the year is saved; undefined without a real month and day. */
export function birthdayOf(p: { birthdays?: { date?: { year?: number; month?: number; day?: number } }[] }): string | undefined {
  const d = p.birthdays?.find((b) => b.date?.month && b.date.day)?.date
  if (!d?.month || !d.day || d.month > 12 || d.day > 31) return undefined
  const md = `${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`
  return d.year && d.year > 1900 ? `${d.year}-${md}` : md
}

interface GooglePerson {
  names?: { displayName?: string }[]
  emailAddresses?: { value?: string }[]
  phoneNumbers?: { value?: string; canonicalForm?: string }[]
  birthdays?: { date?: { year?: number; month?: number; day?: number } }[]
}

export class GoogleAuthExpiredError extends WorkspaceError {}

/** The event fields Vaani uses (GoogleEvent), asked for by name. */
const EVENT_FIELDS = "id,summary,location,start,end,attendees(email,self,responseStatus),hangoutLink,htmlLink,status"
/** One event also brings what a change, a deletion or an attached invitation needs: whether Google invited its guests, and its UID. */
const ONE_EVENT_FIELDS = `${EVENT_FIELDS},iCalUID,sequence,recurringEventId,extendedProperties(private)`
const READ_MEMO_MS = 60_000
/** Marks an event whose guests Google emailed an invitation (private to the user's own calendar). */
const INVITED_PROPERTY = "vaaniInvites"

interface GoogleEvent {
  id: string
  summary?: string
  location?: string
  start: { dateTime?: string; date?: string }
  end: { dateTime?: string; date?: string }
  attendees?: { email: string; self?: boolean; responseStatus?: string }[]
  hangoutLink?: string
  htmlLink?: string
  /** "cancelled" for a deleted event: Google still returns it by id. */
  status?: string
  iCalUID?: string
  sequence?: number
  /** Set on one occurrence of a repeating event; its iCalUID is the whole series'. */
  recurringEventId?: string
  extendedProperties?: { private?: Record<string, string> }
  conferenceData?: { createRequest?: { status?: { statusCode?: string } } }
}

/** A file attached to an email. */
export interface Attachment {
  filename: string
  contentType: string
  content: string
}

interface GmailPart {
  mimeType?: string
  body?: { data?: string }
  parts?: GmailPart[]
  headers?: { name: string; value: string }[]
}

function decodeBase64Url(data = ""): string {
  return Buffer.from(data, "base64url").toString("utf8")
}

/** Prefer the plain-text part; fall back to stripped HTML. */
export function extractText(part: GmailPart): string {
  const find = (p: GmailPart, type: string): string | null => {
    if (p.mimeType === type && p.body?.data) return decodeBase64Url(p.body.data)
    for (const child of p.parts ?? []) {
      const hit = find(child, type)
      if (hit) return hit
    }
    return null
  }
  const plain = find(part, "text/plain")
  if (plain) return plain
  const html = find(part, "text/html")
  if (html) {
    return html
      .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>|<\/p>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  }
  return ""
}

/** RFC 2047 encoding for a header value that isn't plain ASCII. */
function encodeHeader(value: string): string {
  return /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`
}

/** A From display name: quoted when ASCII (a comma would otherwise split it), encoded when not. */
function displayName(value: string): string {
  return /^[\x20-\x7e]*$/.test(value) ? `"${value}"` : encodeHeader(value)
}

/** Base64 wrapped at 76 characters per line, as MIME expects. */
function base64Lines(data: string | Buffer): string {
  return (typeof data === "string" ? Buffer.from(data, "utf8") : data).toString("base64").replace(/.{76}(?=.)/g, "$&\r\n")
}

/** A safe quoted file name for a MIME header: ASCII letters, digits, dots, dashes and underscores only. */
function fileName(name: string): string {
  return `"${name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 60) || "attachment"}"`
}

/**
 * Puts a message's body part (its own Content-Type header and content) and the
 * attachments into one multipart/mixed message, each attachment in base64.
 * Returns the lines that follow the message headers.
 */
function withAttachments(body: { contentType: string; lines: string[] }, attachments: Attachment[]): { contentType: string; lines: string[] } {
  if (!attachments.length) return body
  const mixed = `vaani-mixed-${randomUUID()}`
  return {
    contentType: `multipart/mixed; boundary="${mixed}"`,
    lines: [
      "",
      `--${mixed}`,
      `Content-Type: ${body.contentType}`,
      ...body.lines,
      ...attachments.flatMap((a) => [
        `--${mixed}`,
        `Content-Type: ${a.contentType.replace(/[\r\n]+/g, " ")}; name=${fileName(a.filename)}`,
        "Content-Transfer-Encoding: base64",
        `Content-Disposition: attachment; filename=${fileName(a.filename)}`,
        "",
        base64Lines(a.content),
      ]),
      `--${mixed}--`,
      "",
    ],
  }
}

/**
 * RFC 2822 message for Gmail's send endpoint: the designed HTML email (logo
 * embedded by Content-ID so it shows even when remote images are blocked) with
 * a plain-text alternative, and any attachments (a meeting's .ics) after it.
 * Recipient, subject and sender name are validated so a model-written value
 * can't smuggle in extra headers (Bcc...).
 */
export function buildRawEmail(msg: { to: string; subject: string; body: string }, sender?: EmailSender, appUrl?: string, attachments: Attachment[] = []): string {
  const problem = recipientProblem(msg.to)
  const recipients = splitRecipients(msg.to).valid
  if (problem || recipients.includes("me")) throw new WorkspaceError(problem ?? 'Resolve "me" to an address before sending')
  // Each address matched EMAIL_RE (no spaces, CR/LF or separators), so joining them is header-safe.
  const to = recipients.join(", ")
  const subject = msg.subject.replace(/[\r\n]+/g, " ").trim()
  const from = sender && EMAIL_RE.test(sender.email) ? { name: sender.name.replace(/[\r\n"\\<>]+/g, " ").trim(), email: sender.email } : undefined
  if (!from) {
    const part = withAttachments({ contentType: 'text/plain; charset="UTF-8"', lines: ["Content-Transfer-Encoding: base64", "", base64Lines(msg.body)] }, attachments)
    const plain = [`To: ${to}`, `Subject: ${encodeHeader(subject)}`, "MIME-Version: 1.0", `Content-Type: ${part.contentType}`, ...part.lines]
    return Buffer.from(plain.join("\r\n"), "utf8").toString("base64url")
  }
  const { html, text } = renderEmail({
    subject,
    body: msg.body,
    sender: from,
    logoSrc: "cid:vaani-logo",
    logoSize: LOGO,
    appUrl,
  })
  const alt = `vaani-alt-${randomUUID()}`
  const rel = `vaani-rel-${randomUUID()}`
  const alternative = [
    "",
    `--${alt}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(text),
    `--${alt}`,
    `Content-Type: multipart/related; boundary="${rel}"`,
    "",
    `--${rel}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(html),
    `--${rel}`,
    "Content-Type: image/png",
    "Content-Transfer-Encoding: base64",
    "Content-ID: <vaani-logo>",
    'Content-Disposition: inline; filename="vaani.png"',
    "",
    base64Lines(Buffer.from(LOGO.png, "base64")),
    `--${rel}--`,
    `--${alt}--`,
  ]
  const body = withAttachments({ contentType: `multipart/alternative; boundary="${alt}"`, lines: attachments.length ? alternative : [...alternative, ""] }, attachments)
  const mime = [
    `From: ${displayName(`${from.name || from.email} via Vaani`)} <${from.email}>`,
    `To: ${to}`,
    `Subject: ${encodeHeader(subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: ${body.contentType}`,
    ...body.lines,
  ].join("\r\n")
  return Buffer.from(mime, "utf8").toString("base64url")
}

/** A cache shared across requests (lib/server/calendar-cache.ts); a write invalidates it. */
export interface SharedReadCache {
  get(key: string): Promise<unknown | null>
  set(key: string, value: unknown): Promise<void>
  invalidate(): Promise<void>
}

/** The user's real Google Calendar and Gmail behind the same interface as the demo. */
export class GoogleWorkspace implements Workspace {
  readonly kind = "google" as const

  constructor(
    private readonly account: { name: string; email: string },
    private readonly timeZone: string,
    private readonly accessToken: () => Promise<string>,
    private readonly fetchImpl: typeof fetch = fetch,
    /** Calendar lists shared across requests for a short while. */
    private readonly shared?: SharedReadCache,
  ) {}

  /** After a calendar change: no request anywhere is served the old list. */
  private async calendarChanged() {
    await this.shared?.invalidate().catch((err) => console.warn("[vaani] calendar cache not cleared:", err instanceof Error ? err.message : err))
  }

  owner() {
    return this.account
  }

  /**
   * Reads already made by this instance (one per request): checking a batch's changes, approving
   * and then making one, or a look-up after a look-up asks Google the same thing several times.
   * Any write clears them; they're never kept more than a minute.
   */
  private reads = new Map<string, { at: number; value: Promise<unknown> }>()

  private call<T>(url: string, init: RequestInit = {}): Promise<T> {
    if ((init.method ?? "GET") !== "GET") {
      this.reads.clear()
      return this.request<T>(url, init)
    }
    const hit = this.reads.get(url)
    if (hit && Date.now() - hit.at < READ_MEMO_MS) return hit.value as Promise<T>
    const value = this.request<T>(url, init)
    this.reads.set(url, { at: Date.now(), value })
    // A failed read is asked again next time.
    value.catch(() => this.reads.delete(url))
    return value
  }

  private async request<T>(url: string, init: RequestInit = {}, attempt = 0): Promise<T> {
    const read = (init.method ?? "GET") === "GET"
    let res: Response
    try {
      res = await this.fetchImpl(url, {
        ...init,
        headers: { authorization: `Bearer ${await this.accessToken()}`, "content-type": "application/json", ...init.headers },
        signal: AbortSignal.timeout(10_000),
      })
    } catch (err) {
      if (err instanceof WorkspaceError) throw err // the token refresh's own (e.g. expired)
      // A read is tried once more; a write might have gone through, so it never is.
      if (read && attempt === 0) return this.request<T>(url, init, 1)
      throw new WorkspaceError(`Vaani couldn't reach Google just now (${err instanceof Error && err.name === "TimeoutError" ? "it didn't answer in time" : "network error"}). Try again in a moment.`)
    }
    if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T
    // Google's own hiccups (rate limit, a 5xx): one more try for a read, after a short pause.
    if (read && attempt === 0 && (res.status === 429 || res.status >= 500)) {
      await res.body?.cancel().catch(() => {})
      await new Promise((r) => setTimeout(r, 300))
      return this.request<T>(url, init, 1)
    }
    const body = await res.text().catch(() => "")
    if (res.status === 401) throw new GoogleAuthExpiredError("The Google connection has expired. Reconnect Google from the workspace panel.")
    if (res.status === 403 && /insufficient|scope|permission/i.test(body)) {
      throw new WorkspaceError("Vaani doesn't have permission for this. Reconnect Google and allow all the requested access.")
    }
    if (res.status === 404) throw new WorkspaceError("Not found in your Google account")
    throw new WorkspaceError(`Google returned an error (${res.status})`)
  }

  private toEvent(e: GoogleEvent): CalendarEvent {
    const local = (t: { dateTime?: string; date?: string }) => (t.dateTime ? nowLocal(this.timeZone, new Date(t.dateTime)) : `${t.date}T00:00`)
    return {
      id: e.id,
      title: e.summary ?? "(no title)",
      start: local(e.start),
      end: local(e.end),
      ...(e.location && { location: e.location }),
      ...(e.attendees?.length && { attendees: e.attendees.map((a) => a.email) }),
      ...(e.hangoutLink?.startsWith("https://") && { joinUrl: e.hangoutLink }),
      ...(e.htmlLink?.startsWith("https://") && { url: e.htmlLink }),
      ...(e.attendees?.length && e.extendedProperties?.private?.[INVITED_PROPERTY] === "sent" && { invited: true }),
      // One occurrence of a repeating event shares the series' UID; an .ics with it would replace the whole series.
      ...(e.iCalUID && !e.recurringEventId && { ical: { uid: e.iCalUID.slice(0, 300), sequence: e.sequence ?? 0 } }),
    }
  }

  private toGoogleTime(local: string) {
    return { dateTime: `${local}:00`, timeZone: this.timeZone }
  }

  async listEvents(range: { from: string; to: string }, query?: string): Promise<CalendarEvent[]> {
    const params = new URLSearchParams({
      timeMin: localToInstant(range.from, this.timeZone).toISOString(),
      timeMax: localToInstant(range.to, this.timeZone).toISOString(),
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: "50",
      timeZone: this.timeZone,
      // Only what Vaani reads: a full event resource is several times bigger.
      fields: `items(${EVENT_FIELDS}),nextPageToken`,
      ...(query && { q: query }),
    })
    const key = params.toString()
    const hit = await this.shared?.get(key).catch(() => null)
    if (Array.isArray(hit)) return hit as CalendarEvent[]
    const items: GoogleEvent[] = []
    for (let page = 0, token = ""; page < EVENT_PAGES; page++) {
      const data = await this.call<{ items?: GoogleEvent[]; nextPageToken?: string }>(`${CAL}?${params}${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`)
      items.push(...(data.items ?? []))
      if (!data.nextPageToken) break
      token = data.nextPageToken
    }
    // Invitations the user declined still come back; they aren't plans, and never clashes.
    const declined = (e: GoogleEvent) => e.attendees?.some((a) => a.self && a.responseStatus === "declined")
    const events = items.filter((e) => !declined(e)).map((e) => this.toEvent(e))
    await this.shared?.set(key, events).catch(() => {})
    return events
  }

  async getEvent(id: string): Promise<CalendarEvent> {
    const e = await this.call<GoogleEvent>(`${CAL}/${encodeURIComponent(id)}?fields=${encodeURIComponent(ONE_EVENT_FIELDS)}`)
    // A deleted event is still returned by id, marked cancelled: to everything here it's gone.
    if (e.status === "cancelled") throw new WorkspaceError("Not found in your Google account")
    return this.toEvent(e)
  }

  /**
   * With `invite` and attendees, Google emails each of them a real invitation (with the .ics and
   * the Meet link), and the event is marked so a later change or deletion reaches them too. With
   * `meet`, Google adds a Meet conference.
   */
  async createEvent(event: NewEvent): Promise<CalendarEvent> {
    if (event.end <= event.start) throw new WorkspaceError("Event must end after it starts")
    const attendees = (event.attendees ?? []).filter((a) => EMAIL_RE.test(a)).map((email) => ({ email }))
    const invite = Boolean(event.invite && attendees.length)
    const params = new URLSearchParams({ sendUpdates: invite ? "all" : "none", ...(event.meet && { conferenceDataVersion: "1" }) })
    let created = await this.call<GoogleEvent>(`${CAL}?${params}`, {
      method: "POST",
      body: JSON.stringify({
        summary: event.title,
        ...(event.location && { location: event.location }),
        start: this.toGoogleTime(event.start),
        end: this.toGoogleTime(event.end),
        ...(attendees.length && { attendees }),
        // A new requestId each time: Google ignores a create request it has seen before.
        ...(event.meet && { conferenceData: { createRequest: { requestId: randomUUID(), conferenceSolutionKey: { type: "hangoutsMeet" } } } }),
        ...(invite && { extendedProperties: { private: { [INVITED_PROPERTY]: "sent" } } }),
      }),
    })
    await this.calendarChanged()
    // Google makes the Meet link almost always at once; when it's still pending, one look a moment later.
    if (event.meet && !created.hangoutLink && created.conferenceData?.createRequest?.status?.statusCode === "pending") {
      await new Promise((r) => setTimeout(r, 500))
      created = await this.call<GoogleEvent>(`${CAL}/${encodeURIComponent(created.id)}?fields=${encodeURIComponent(ONE_EVENT_FIELDS)}`).catch(() => created)
    }
    return this.toEvent(created)
  }

  /** An event whose guests Google invited hears about the change from Google too (the approval card says so). */
  async updateEvent(id: string, patch: EventPatch): Promise<CalendarEvent> {
    if (patch.start && patch.end && patch.end <= patch.start) throw new WorkspaceError("Event must end after it starts")
    const existing = await this.getEvent(id)
    const updated = await this.call<GoogleEvent>(`${CAL}/${encodeURIComponent(id)}?sendUpdates=${existing.invited ? "all" : "none"}`, {
      method: "PATCH",
      body: JSON.stringify({
        ...(patch.title && { summary: patch.title }),
        ...(patch.location && { location: patch.location }),
        ...(patch.start && { start: this.toGoogleTime(patch.start) }),
        ...(patch.end && { end: this.toGoogleTime(patch.end) }),
      }),
    })
    await this.calendarChanged()
    return this.toEvent(updated)
  }

  /** Guests Google invited get Google's cancellation; anyone else's calendar changes without an email. */
  async deleteEvent(id: string): Promise<CalendarEvent> {
    const event = await this.getEvent(id)
    await this.call(`${CAL}/${encodeURIComponent(id)}?sendUpdates=${event.invited ? "all" : "none"}`, { method: "DELETE" })
    await this.calendarChanged()
    return event
  }

  async listEmails(opts: { query?: string; unreadOnly?: boolean; primaryOnly?: boolean; limit: number }): Promise<Email[]> {
    const q = [opts.query, opts.unreadOnly ? "is:unread" : "", "in:inbox", opts.primaryOnly ? "category:primary" : ""].filter(Boolean).join(" ")
    return this.search(q, opts.limit)
  }

  /** Emails with attachments matching a search, with the files' names (one light read each). */
  async findAttachments(query: string, limit: number): Promise<FoundFile[]> {
    const q = `has:attachment ${query}`.trim()
    const list = await this.call<{ messages?: { id: string }[] }>(`${GMAIL}?${new URLSearchParams({ maxResults: String(limit), q })}`)
    type Part = { filename?: string; parts?: Part[]; headers?: { name: string; value: string }[] }
    const got = await Promise.allSettled(
      (list.messages ?? []).map((m) => this.call<{ id: string; internalDate: string; payload: Part }>(`${GMAIL}/${m.id}?format=full&fields=id,internalDate,payload(headers,filename,parts(filename,parts(filename)))`)),
    )
    const out: FoundFile[] = []
    for (const r of got) {
      if (r.status !== "fulfilled") continue
      const m = r.value
      const names: string[] = []
      const walk = (p: Part) => {
        if (p.filename) names.push(p.filename)
        p.parts?.forEach(walk)
      }
      walk(m.payload)
      if (!names.length) continue
      const header = (n: string) => m.payload.headers?.find((h) => h.name.toLowerCase() === n)?.value ?? ""
      out.push({ where: "email", emailId: m.id, names: [...new Set(names)].slice(0, 6), title: header("subject") || "(no subject)", from: header("from"), when: nowLocal(this.timeZone, new Date(Number(m.internalDate))), url: `https://mail.google.com/mail/u/0/#all/${m.id}` })
    }
    return out
  }

  /** Bulk senders (promotions, newsletters) in the last `days`, with their unsubscribe headers. */
  async listSenders(days: number, limit: number): Promise<BulkSender[]> {
    const q = `newer_than:${Math.max(1, Math.min(90, days))}d (category:promotions OR category:updates OR unsubscribe)`
    const list = await this.call<{ messages?: { id: string }[] }>(`${GMAIL}?${new URLSearchParams({ maxResults: String(limit), q })}`)
    const headers = ["From", "Subject", "List-Unsubscribe", "List-Unsubscribe-Post"].map((h) => `metadataHeaders=${h}`).join("&")
    const got = await Promise.allSettled((list.messages ?? []).map((m) => this.call<{ id: string; labelIds?: string[]; payload: GmailPart }>(`${GMAIL}/${m.id}?format=metadata&${headers}`)))
    const by = new Map<string, BulkSender>()
    for (const r of got) {
      if (r.status !== "fulfilled") continue
      const h = (n: string) => r.value.payload.headers?.find((x) => x.name.toLowerCase() === n.toLowerCase())?.value ?? ""
      const from = h("From")
      const address = (/<([^>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase()
      if (!address.includes("@")) continue
      const raw = h("List-Unsubscribe")
      const links = [...raw.matchAll(/<([^>]+)>/g)].map((m) => m[1].trim())
      const mailto = links.find((l) => /^mailto:/i.test(l))
      const url = links.find((l) => /^https:\/\//i.test(l))
      const s = by.get(address) ?? { name: from.replace(/<[^>]*>/, "").replace(/"/g, "").trim() || address, address, count: 0, unread: 0, lastSubject: h("Subject").slice(0, 120), unsubscribe: { oneClick: false } }
      s.count++
      if (r.value.labelIds?.includes("UNREAD")) s.unread++
      if (mailto && !s.unsubscribe.mailto) s.unsubscribe.mailto = mailto.slice(0, 500)
      if (url && !s.unsubscribe.url) {
        s.unsubscribe.url = url.slice(0, 1000)
        s.unsubscribe.oneClick = /one-click/i.test(h("List-Unsubscribe-Post"))
      }
      by.set(address, s)
    }
    return [...by.values()].sort((a, b) => b.count - a.count)
  }

  /** An attachment's bytes: the PDF (or the one named), at most 10 MB. */
  async readAttachment(emailId: string, filename?: string): Promise<{ filename: string; type: string; bytes: Uint8Array }> {
    type Part = { filename?: string; mimeType?: string; body?: { attachmentId?: string; size?: number }; parts?: Part[] }
    const m = await this.call<{ payload: Part }>(`${GMAIL}/${encodeURIComponent(emailId)}?format=full&fields=payload(filename,mimeType,body(attachmentId,size),parts(filename,mimeType,body(attachmentId,size),parts(filename,mimeType,body(attachmentId,size))))`)
    const all: Part[] = []
    const walk = (p: Part) => {
      if (p.filename && p.body?.attachmentId) all.push(p)
      p.parts?.forEach(walk)
    }
    walk(m.payload)
    const wanted = filename?.toLowerCase()
    const pick = (wanted && all.find((p) => p.filename!.toLowerCase().includes(wanted))) || all.find((p) => /pdf/i.test(p.mimeType ?? "") || /\.pdf$/i.test(p.filename!)) || all[0]
    if (!pick) throw new WorkspaceError("That email has no attachment.")
    if ((pick.body?.size ?? 0) > 10_000_000) throw new WorkspaceError("That file is too big to read here.")
    const a = await this.call<{ data: string }>(`${GMAIL}/${encodeURIComponent(emailId)}/attachments/${encodeURIComponent(pick.body!.attachmentId!)}`)
    return { filename: pick.filename!, type: pick.mimeType ?? "application/octet-stream", bytes: new Uint8Array(Buffer.from(a.data, "base64url")) }
  }

  /** Google Drive files by name or contents (names and links only). Needs the Drive permission. */
  async searchDrive(query: string, limit: number): Promise<FoundFile[]> {
    const safe = query.replace(/\\/g, "").replace(/'/g, "\\'").slice(0, 100)
    const q = `(name contains '${safe}' or fullText contains '${safe}') and trashed = false`
    const res = await this.call<{ files?: { id: string; name: string; modifiedTime?: string; webViewLink?: string; owners?: { displayName?: string }[] }[] }>(
      `https://www.googleapis.com/drive/v3/files?${new URLSearchParams({ q, pageSize: String(limit), orderBy: "modifiedTime desc", fields: "files(id,name,modifiedTime,webViewLink,owners(displayName))" })}`,
    )
    return (res.files ?? []).map((f) => ({ where: "drive" as const, names: [f.name], title: f.name, ...(f.owners?.[0]?.displayName && { from: f.owners[0].displayName }), when: f.modifiedTime ? nowLocal(this.timeZone, new Date(f.modifiedTime)) : "", url: f.webViewLink ?? `https://drive.google.com/file/d/${f.id}/view` }))
  }

  /** What the user sent, from Gmail or anywhere else, since a moment. */
  async listSent(opts: { afterSeconds: number; limit: number }): Promise<Email[]> {
    return this.search(`in:sent after:${Math.floor(opts.afterSeconds)}`, opts.limit)
  }

  private async search(q: string, limit: number): Promise<Email[]> {
    const list = await this.call<{ messages?: { id: string }[] }>(`${GMAIL}?${new URLSearchParams({ maxResults: String(limit), q })}`)
    const headers = ["From", "To", "Subject"].map((h) => `metadataHeaders=${h}`).join("&")
    const fetched = await Promise.allSettled(
      (list.messages ?? []).map((m) =>
        this.call<{ id: string; snippet?: string; internalDate: string; labelIds?: string[]; payload: GmailPart }>(
          `${GMAIL}/${m.id}?format=metadata&${headers}`,
        ),
      ),
    )
    // One message deleted between the search and the fetch is left out, not the whole inbox. An expired
    // connection (or nothing at all coming back) is still an error.
    const failures = fetched.flatMap((r) => (r.status === "rejected" ? [r.reason] : []))
    const expired = failures.find((e) => e instanceof GoogleAuthExpiredError)
    if (expired) throw expired
    const messages = fetched.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []))
    if (failures.length && !messages.length) throw failures[0]
    // Moved to the bin or spam between the search and the fetch: never read out.
    return messages.filter((m) => !m.labelIds?.some((l) => l === "TRASH" || l === "SPAM")).map((m) => this.toEmail(m, m.snippet ?? ""))
  }

  async readEmail(id: string): Promise<Email> {
    const m = await this.call<{ id: string; internalDate: string; labelIds?: string[]; payload: GmailPart }>(`${GMAIL}/${encodeURIComponent(id)}?format=full`)
    return this.toEmail(m, extractText(m.payload).slice(0, 5000))
  }

  private toEmail(m: { id: string; internalDate: string; labelIds?: string[]; payload: GmailPart }, body: string): Email {
    const header = (name: string) => m.payload.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? ""
    return {
      id: m.id,
      from: header("From").slice(0, 200),
      to: header("To").slice(0, 200),
      subject: header("Subject").slice(0, 300) || "(no subject)",
      body,
      receivedAt: nowLocal(this.timeZone, new Date(Number(m.internalDate))),
      unread: m.labelIds?.includes("UNREAD") ?? false,
    }
  }

  /**
   * Google Contacts plus "Other contacts" (people the user emailed, which Gmail
   * saves on its own), via the People API. Needs the contacts scopes; without
   * them (or with the API off in the Cloud project) this returns what it can.
   */
  async listContacts(): Promise<Contact[]> {
    const collect = async (url: string, field: "connections" | "otherContacts", source: Contact["source"]) => {
      const out: Contact[] = []
      let token = ""
      for (let page = 0; page < CONTACT_PAGES; page++) {
        const res = await this.call<Record<string, unknown> & { nextPageToken?: string }>(`${url}${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`)
        for (const p of (res[field] as GooglePerson[] | undefined) ?? []) {
          const name = p.names?.[0]?.displayName?.trim().slice(0, 100) ?? ""
          const phones = [...new Set((p.phoneNumbers ?? []).map((n) => (n.canonicalForm ?? n.value ?? "").trim()).filter(Boolean))].slice(0, 5)
          const birthday = birthdayOf(p)
          let any = false
          for (const e of p.emailAddresses ?? []) {
            const email = e.value?.trim().toLowerCase()
            if (email && EMAIL_RE.test(email)) {
              any = true
              out.push({ name: name || email.split("@")[0], email, source, ...(phones.length && { phones }), ...(birthday && { birthday }) })
            }
          }
          // A phone-only contact (no email): kept for calls and birthdays, never for mail.
          if (!any && name && (phones.length || birthday)) out.push({ name, email: "", source, ...(phones.length && { phones }), ...(birthday && { birthday }) })
        }
        if (!res.nextPageToken) break
        token = res.nextPageToken
      }
      return out
    }
    const lists = await Promise.allSettled([
      collect(`${PEOPLE}/people/me/connections?personFields=names,emailAddresses,phoneNumbers,birthdays&pageSize=1000`, "connections", "contacts"),
      collect(`${PEOPLE}/otherContacts?readMask=names,emailAddresses&pageSize=1000`, "otherContacts", "other"),
    ])
    for (const l of lists) if (l.status === "rejected") console.warn("[vaani] contacts unavailable:", l.reason instanceof Error ? l.reason.message : l.reason)
    return lists.flatMap((l) => (l.status === "fulfilled" ? l.value : []))
  }

  /** An email about a meeting carries its invitation (.ics) as an attachment. */
  async sendEmail(email: OutgoingEmail): Promise<SentEmail> {
    const { event, ...message } = email
    const attachments = event ? [{ filename: ICS_FILENAME, contentType: ICS_CONTENT_TYPE, content: buildIcs(event, { timeZone: this.timeZone, organizer: this.account, recipients: splitRecipients(message.to).valid }) }] : []
    const sent = await this.call<{ id: string }>(`${GMAIL}/send`, { method: "POST", body: JSON.stringify({ raw: buildRawEmail(message, this.account, SITE_URL, attachments) }) })
    return { id: sent.id, ...message, sentAt: nowLocal(this.timeZone) }
  }
}
