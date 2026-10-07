import { asSchema, tool, type Tool } from "ai"
import { z } from "zod"
import { getWeather, summarizeWeather } from "@/lib/weather"
import { addMinutes, minutesBetween, nowLocal } from "@/lib/time"
import { findConflicts, findFreeSlots, startsInPast } from "@/lib/scheduling"
import { WorkspaceError, type CalendarEvent, type Email, type OutgoingEmail, type Workspace } from "@/lib/workspace/types"
import { webSearch, type SearchOptions, type SearchResponse } from "@/lib/search"
import { compactEmailBody } from "./budget"
import { gatherPrep } from "./prep"
import { DAYS, describeSchedule, type Schedule } from "@/lib/routines"
import { APPROVAL_REQUIRED, guestsOf, unescapeNewlines, wantsMeet } from "./describe"
import { EMAIL_RE, recipientProblem, splitRecipients } from "@/lib/email/recipients"
import { ICS_FILENAME } from "@/lib/email/ics"
import { buildDirectory, findPeople, type PersonMatch } from "@/lib/people/directory"
import { computeDayPlan, guestEmail, type DayChangeInput, type DayPlan } from "./day-plan"

export type CheckBackInput = { at: string; ask: string; onlyIfUnanswered?: boolean }
export type CallContactInput = { name: string; phone?: string; email?: string; channels?: ("email" | "whatsapp")[]; purpose: "remind" | "message" | "reschedule" | "ask" | "schedule"; message: string; meetingId?: string; mayReschedule?: boolean; wantedTime?: string; checkBack?: CheckBackInput; meetingTitle?: string; durationMinutes?: number; between?: { from: string; to: string } }

/** A conversation as the model sees it in reach_outs: who, what came of it, and what's still to come. */
export type ReachOut = {
  id: string
  name: string
  sent: string
  message: string
  status: string
  outcome?: string
  said?: string
  checkBack?: { at: string; status: string; note?: string }
  /** They answered the link's email by writing back (their words). */
  emailReply?: string
  /** Part of one message to several people. */
  group?: string
}

export interface ToolDeps {
  /** Injected so the route can apply the Tavily budget and tests can fake it. */
  search?: (query: string, opts: SearchOptions) => Promise<SearchResponse>
  /** Logs a calendar change so it can be undone; returns the action id shown on the Undo button. */
  recordAction?: (a: { tool: "create_event" | "update_event" | "delete_event"; before?: CalendarEvent; after?: CalendarEvent }) => Promise<string>
  /** Queues an email behind a short undo window instead of sending immediately. */
  scheduleEmail?: (email: OutgoingEmail) => Promise<{ actionId: string; sendAt: Date }>
  /** Long-term memory the user controls; see lib/db/memories.ts. */
  memory?: {
    add: (text: string) => Promise<{ id: string; text: string }>
    remove: (id: string) => Promise<boolean>
  }
  /** Everyone the user can email (contacts, people emailed, memories), searched by name or sound. */
  people?: {
    find: (name: string) => Promise<PersonMatch[]>
    /** Everyone with a phone number Vaani may call (saved for calls, or Google contacts). */
    phones?: (name: string) => Promise<{ name: string; phone: string; email?: string; via: string; score: number }[]>
  }
  /** Phone calls Vaani makes for the user (connected accounts with a phone line only). */
  outbound?: {
    start: (input: CallContactInput) => Promise<{
      id: string
      status: string
      via: "phone" | "link"
      emailed: boolean
      whatsappUrl: string | null
      /** A channel asked for that didn't go, in a sentence. */
      note?: string | null
      script: { opening: string; says: string; ifAsked: string }
    }>
    /**
     * Before the approval card: what can't work (a sentence for the model to relay), else the number,
     * address and channels that will be used, and what won't go.
     */
    check?: (input: CallContactInput) => Promise<{ problem?: string; phone?: string; email?: string; channels?: ("email" | "whatsapp")[]; note?: string }>
    /** Recent conversations, newest first, optionally only with someone by name. */
    list?: (name?: string) => Promise<ReachOut[]>
    /** Ties conversations sent together with one message, so they're reported back once. */
    group?: (callIds: string[]) => Promise<string | null>
    /** Calls off the check-backs still to come with someone; what was called off. */
    cancelCheckBack?: (name: string) => Promise<{ name: string; at: string }[]>
  }
  /** Who promised what, by when (lib/server/promises.ts). */
  promises?: {
    add: (p: { who: "me" | "them"; what: string; due?: string; person?: string }) => Promise<{ id: string; what: string; due?: string }>
    list: (who?: "me" | "them") => Promise<{ id: string; who: string; line: string }[]>
    set: (id: string, status: "done" | "dropped" | "open") => Promise<boolean>
  }
  /** Repeating reminders for the user. */
  reminders?: {
    add: (r: { text: string; time?: string; days?: number[]; everyMinutes?: number; from?: string; to?: string }) => Promise<{ id: string; when: string }>
    list: () => Promise<{ id: string; text: string; when: string }[]>
    cancel: (id: string) => Promise<boolean>
  }
  /** Spending from bank and UPI alert emails (worked out on request, never stored). */
  spending?: (days: number) => Promise<{ text: string; total: number; byCategory: { category: string; amount: number }[] }>
  /** Files in email attachments, and in Drive when the user allowed it. */
  files?: (query: string, from?: string) => Promise<{ files: import("@/lib/workspace/types").FoundFile[]; drive: boolean }>
  /** People the user wants to stay in touch with. */
  touch?: {
    add: (name: string, everyDays: number) => Promise<{ id: string; name: string; everyDays: number; reach: string }>
    list: () => Promise<{ id: string; name: string; everyDays: number }[]>
    stop: (id: string) => Promise<boolean>
  }
  /** The week ahead, read by code. */
  week?: () => Promise<import("@/lib/server/week").WeekPlan>
  /** Topics for headlines on the morning call. */
  newsTopics?: { get: () => Promise<string[]>; set: (topics: string[]) => Promise<string[]> }
  /** Bulk mail: who sends it, and unsubscribing (with the user's OK). */
  bulk?: {
    senders: (days: number) => Promise<{ name: string; address: string; count: number; unread: number; lastSubject: string; canUnsubscribe: boolean }[]>
    unsubscribe: (addresses: string[]) => Promise<{ sender: string; how: string; ok: boolean; link?: string }[]>
  }
  /** A file attached to an email, read for a question. */
  attachment?: (emailId: string, question: string, filename?: string) => Promise<{ file: string; pages?: number; excerpt: string; note?: string }>
  /** Notes on meetings and decisions, searchable with conversations. */
  notes?: {
    add: (n: { about: string; text: string; people?: string[] }) => Promise<{ id: string }>
    recall: (query: string) => Promise<{ day: string; about: string; with: string[]; what: string; from: string }[]>
    journal: (text: string) => Promise<{ id: string; day: string }>
    readJournal: (query?: string, days?: number) => Promise<{ day: string; text: string }[]>
  }
  /** Trips and shows found in the user's email. */
  trips?: () => Promise<{ kind?: string; title: string; start: string; place: string | null; reference: string | null; seat: string | null; line: string }[]>
  /** Protected time ("keep 2 hours for study every day"). */
  focus?: {
    add: (r: { title: string; minutes: number; days?: number[]; from?: string; to?: string; prefer?: "morning" | "afternoon" | "evening" | "any" }) => Promise<{ id: string; rule: string; placed: { date: string; start?: string; result: string }[] }>
    list: () => Promise<{ id: string; rule: string }[]>
    stop: (id: string) => Promise<boolean>
  }
  /** The user's lists (shopping, to-do, any named one). */
  /** A WhatsApp message in the user's words, ready for them to tap Send (a number from contacts, or the one they gave). */
  whatsapp?: (to: string, text: string, phone?: string) => Promise<{ whatsappUrl?: string; to?: string; note?: string }>
  split?: (p: { total: number; people: string[]; includeMe: boolean; what: string; upiId?: string }) => Promise<{
    shares: { name: string; amount: number }[]
    yours: number
    messages: { to: string; url?: string; note?: string }[]
    note?: string
  }>
  lists?: {
    add: (list: string | undefined, items: string[], due?: string) => Promise<{ list: string; added: string[]; already: string[] }>
    show: (list?: string) => Promise<{ list: string; label: string; items: { id: string; text: string; due?: string }[] }[]>
    check: (list: string | undefined, items: string[]) => Promise<{ done: string[]; notFound: string[] }>
    /** The list as a message, and a WhatsApp link to someone by name (when there's a number). */
    share: (list: string, to?: string) => Promise<{ text: string; whatsappUrl?: string; to?: string; note?: string }>
  }
  /** Birthdays coming up, from Google Contacts. */
  birthdays?: (days: number) => Promise<{ name: string; when: string; turns?: number; whatsappUrl?: string; email?: string }[]>
  /** Reminders for when the user reaches or leaves a place (the iPhone app reminds). */
  places?: {
    add: (p: { place: string; text: string; on: "arrive" | "leave" }) => Promise<{ id: string; phone: boolean; known: boolean; places: string[] }>
    list: () => Promise<{ id: string; place: string; text: string; on: string; armed: boolean }[]>
    cancel: (id: string) => Promise<boolean>
  }
  /** The plan for a day that changed, cached so the one approved is the one that runs. */
  dayPlan?: (input: DayChangeInput) => Promise<DayPlan>
  /** User's timezone, for "now" in slot search. */
  timeZone?: string
  /** Clock, injectable for tests. */
  now?: () => Date
  /** Injected so the route can cache forecasts. */
  weather?: (city: string, days: number) => ReturnType<typeof getWeather>
  /** Recurring tasks; see lib/db/routines.ts. */
  routines?: {
    create: (r: { title: string; instruction: string; schedule: Schedule }) => Promise<{ id: string; nextRunAt: Date }>
    list: () => Promise<{ id: string; title: string; instruction: string; schedule: Schedule; enabled: boolean }[]>
    remove: (id: string) => Promise<boolean>
  }
}

const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  // The regex lets "2026-02-30" through; a real date survives a round trip.
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d, "Not a real date")
  .describe("YYYY-MM-DD")
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).describe("24h HH:mm")

// Inputs of the four change tools, shared with propose_changes so a batch
// uses exactly the same fields (and validation) as single calls.
const createEventInput = z.object({
  title: z.string().min(1).max(200),
  date,
  startTime: time,
  durationMinutes: z.number().int().min(5).max(24 * 60).default(60),
  location: z.string().max(200).optional(),
  // Checked here: Google invites every address, so a name instead of one goes back to the model.
  attendees: z
    .array(z.string().max(200).regex(EMAIL_RE, "Attendees must be email addresses (from find_contact)"))
    .max(20)
    .optional()
    .describe("Guests' email addresses; Google emails each an invitation"),
  meet: z.boolean().optional().describe("Google Meet link; default on with attendees, false for in person"),
})
const updateEventInput = z.object({
  eventId: z.string(),
  newTitle: z.string().min(1).max(200).optional(),
  newDate: date.optional(),
  newStartTime: time.optional(),
  newDurationMinutes: z.number().int().min(5).max(24 * 60).optional(),
  newLocation: z.string().max(200).optional(),
})
const deleteEventInput = z.object({ eventId: z.string() })
const sendEmailInput = z.object({
  // Checked here, so a bad address goes back to the model to fix, never to an approval card.
  to: z
    .string()
    .min(1)
    .max(600)
    .describe('One address, or several separated by commas; "me" for the user')
    .superRefine((to, ctx) => {
      const problem = recipientProblem(to)
      if (problem) ctx.addIssue({ code: "custom", message: problem })
    }),
  subject: z.string().min(1).max(300),
  body: z.string().min(1).max(5000),
  eventId: z.string().max(200).optional().describe("The meeting it's about (id from list_events or create_event): attaches its invite (.ics) and Meet link"),
})
const callContactInput = z.object({
  name: z.string().min(1).max(80).describe("Who to reach, as the user knows them"),
  phone: z.string().min(6).max(24).optional().describe("Their number from find_contact, or as the user gave it (needed for WhatsApp)"),
  email: z.string().max(120).optional().describe("Their email address from find_contact (needed for email)"),
  channels: z
    .array(z.enum(["email", "whatsapp"]))
    .min(1)
    .max(2)
    .optional()
    .describe('How the talk link reaches them, as the user chose: "email" (sent from their Gmail) and/or "whatsapp" (opens for the user to tap Send)'),
  purpose: z.enum(["remind", "message", "reschedule", "ask", "schedule"]).describe("remind: about a meeting; message: pass something on; reschedule: ask to move a meeting; ask: ask a question; schedule: find a time to meet (offers the user's free times, books nothing until the user's yes)"),
  message: z
    .string()
    .min(5)
    .max(600)
    .describe('What Vaani says to them, in full, as the assistant speaking about the user in third person, e.g. "Arpit is running about fifteen minutes late for the 3 pm; he\'ll be there by quarter past."'),
  meetingId: z.string().optional().describe("The calendar event this is about (from list_events), when there is one"),
  mayReschedule: z.boolean().default(false).describe("True if they may suggest another time; Vaani checks the calendar and asks the user before anything changes"),
  wantedTime: z
    .string()
    .max(20)
    .optional()
    .describe('When the user named the time they want the meeting moved to: "YYYY-MM-DD HH:MM" (24-hour, resolved from the context time). Vaani asks for it first.'),
  meetingTitle: z.string().max(120).optional().describe("schedule: the meeting's title"),
  durationMinutes: z.number().int().min(15).max(240).optional().describe("schedule: its length (default 30)"),
  between: z.object({ from: date, to: date }).optional().describe("schedule: the days to look in (\"next week\": its Monday to Friday)"),
  checkBack: z
    .object({
      at: z.string().max(20).describe('"YYYY-MM-DD HH:MM", resolved from the context time'),
      ask: z.string().min(5).max(300).describe('What to ask then, about the user in third person, e.g. "Did the build work, any problems?"'),
      onlyIfUnanswered: z.boolean().default(false).describe("True for \"if he doesn't answer\": skipped when this conversation gets the answer"),
    })
    .optional()
    .describe("Only when the user asks you to follow up or check back later. Skipped if they email back or talk to Vaani first."),
})
const changeDayInput = z.object({
  date,
  action: z.enum(["move", "cancel"]).default("move"),
  fromTime: time.optional().describe("Only meetings starting from then (\"my afternoon\": 12:00)"),
  untilTime: time.optional().describe("Only meetings starting before then"),
  moveFrom: date.optional().describe("Days to move them to; default the next 3 working days"),
  moveTo: date.optional(),
  reason: z.string().max(120).optional().describe('Told to the guests, about the user in third person, e.g. "Arpit is unwell"'),
  tellGuests: z.boolean().default(true),
})

// Each change names its tool and gives that tool's own fields. The fields aren't repeated here: every
// schema is sent on every model call, and repeating all five made this one tool ~1K tokens. Each change
// is checked against its tool's real schema (validateChange) before approval and again before it runs.
const changeSchema = z.object({
  tool: z.enum(["create_event", "update_event", "delete_event", "send_email", "call_contact"]),
  input: z.record(z.string(), z.unknown()).describe("Exactly the fields that tool takes on its own"),
})

// Anything that came from outside the user (email bodies, senders) is wrapped
// so the model can tell data apart from instructions.
function untrusted(text: string): string {
  return `<untrusted_content>\n${text}\n</untrusted_content>`
}

/** An event as the model sees it: what someone else may have written (title, place, guests) is marked as data. */
export function eventForModel(e: CalendarEvent) {
  const guests = e.attendees ?? []
  return {
    id: e.id,
    title: untrusted(e.title),
    start: e.start,
    end: e.end,
    ...(e.location && { location: untrusted(e.location) }),
    // A big meeting's whole guest list would crowd out everything else: the first few and a count.
    ...(guests.length && { attendees: guests.length > MAX_GUESTS ? [...guests.slice(0, MAX_GUESTS), `+${guests.length - MAX_GUESTS} more`] : guests }),
    ...(e.joinUrl && { joinUrl: e.joinUrl }),
  }
}

const MAX_GUESTS = 6
/** Events the model gets from one look-up (a busy two weeks can be hundreds; Groq's free tier allows 8K tokens a request). */
export const MAX_EVENTS_FOR_MODEL = 30

/** The events for the model, capped, saying how many were left out so it can narrow the range. */
export function eventsForModel(events: CalendarEvent[]) {
  const shown = events.slice(0, MAX_EVENTS_FOR_MODEL).map(eventForModel)
  return events.length > shown.length ? { events: shown, more: `${events.length - shown.length} more events in this range; look up a shorter range to see them` } : { events: shown }
}

export function emailSummary(m: Email) {
  return {
    id: m.id,
    header: untrusted(`From: ${m.from} | Subject: ${m.subject}`),
    receivedAt: m.receivedAt,
    unread: m.unread,
  }
}

/** Checks one change of a propose_changes batch against that tool's own schema. */
export async function validateChange(tools: Record<string, Tool>, change: { tool: string; input: unknown }) {
  const t = tools[change.tool]
  if (!t || !(APPROVAL_REQUIRED as readonly string[]).includes(change.tool)) return { success: false as const, error: `${change.tool} can't be batched` }
  // Unknown fields are an error, not silently dropped: "end" instead of durationMinutes would otherwise
  // quietly turn a 2-hour block into the 60-minute default.
  const known = Object.keys((t.inputSchema as z.ZodObject<z.ZodRawShape>).shape ?? {})
  const unknown = Object.keys((change.input as object) ?? {}).filter((k) => !known.includes(k))
  if (unknown.length) return { success: false as const, error: `unknown field(s) ${unknown.join(", ")}; allowed: ${known.join(", ")}` }
  const input = change.tool === "send_email" && typeof (change.input as { body?: unknown })?.body === "string" ? { ...(change.input as object), body: unescapeNewlines((change.input as { body: string }).body) } : change.input
  const r = await asSchema(t.inputSchema).validate!(input)
  return r.success ? { success: true as const, value: r.value as Record<string, unknown> } : { success: false as const, error: r.error.message.slice(0, 200) }
}

export function createTools(workspace: Workspace, deps: ToolDeps = {}) {
  const base = baseTools(workspace, deps)
  return {
    ...base,
    propose_changes: tool({
      description: "Propose 2+ changes for ONE approval (the last step of a plan). Each change is {tool, input} with that tool's exact fields.",
      inputSchema: z.object({ changes: z.array(changeSchema).min(2).max(6) }),
      // Runs only after the user approves the whole batch (see run.ts). Each change goes
      // through the same tool code as a single call, so each gets its own undo entry.
      execute: async ({ changes }, options) => {
        const results: { tool: string; ok: boolean; result?: unknown; error?: string }[] = []
        for (const change of changes) {
          // An email usually tells someone about the calendar changes before it; don't send it if one failed.
          const calendarFailed = results.some((r) => !r.ok && r.tool !== "send_email" && r.tool !== "call_contact")
          if ((change.tool === "send_email" || change.tool === "call_contact") && calendarFailed) {
            results.push({ tool: change.tool, ok: false, error: "Not sent, because an earlier calendar change in this batch failed" })
            continue
          }
          const valid = await validateChange(base as unknown as Record<string, Tool>, change)
          if (!valid.success) {
            results.push({ tool: change.tool, ok: false, error: valid.error })
            continue
          }
          try {
            const t = base[change.tool] as unknown as Tool
            results.push({ tool: change.tool, ok: true, result: await t.execute!(valid.value, options) })
          } catch (err) {
            results.push({ tool: change.tool, ok: false, error: err instanceof Error ? err.message : String(err) })
          }
        }
        // The same message to several people: one report back for them all.
        const reached = results.flatMap((r) => (r.ok && r.tool === "call_contact" ? [(r.result as { calling?: { id?: string } })?.calling?.id ?? ""] : [])).filter(Boolean)
        if (reached.length >= 2) await deps.outbound?.group?.(reached).catch(() => null)
        return { results, ...(reached.length >= 2 && { reportBack: `You'll tell the user once, when the ${reached.length} of them have answered (or what's in after a few hours).` }) }
      },
    }),
  }
}

function baseTools(workspace: Workspace, deps: ToolDeps) {
  const search = deps.search ?? ((query: string, opts: SearchOptions) => webSearch(query, opts))
  const weather = deps.weather ?? getWeather
  // An approval can come long after the card was shown: never put an event into the past.
  const assertFuture = (start: string) => {
    if (!deps.timeZone) return
    const now = nowLocal(deps.timeZone, deps.now?.() ?? new Date())
    if (startsInPast(start, now)) throw new WorkspaceError(`That time (${start.replace("T", " ")}) has already passed; it's now ${now.replace("T", " ")}. Ask the user for a new time.`)
  }
  return {
    make_plan: tool({
      description:
        'Show the user a short plan before a request that needs 2+ changes. Order: look-ups first, changes last. Then do every look-up and make ONE propose_changes call with all the changes, so the user approves them on one card. Example: "Block Monday 7-9 and email Rahul about it" -> make_plan -> list_emails(query "Rahul") -> propose_changes([create_event {...}, send_email {...}]).',
      inputSchema: z.object({
        goal: z.string().min(3).max(120),
        steps: z
          .array(
            z.object({
              title: z.string().min(2).max(100).describe("Short, e.g. 'Find a free morning slot'"),
              tool: z.string().max(40).optional().describe("Tool this step uses, if any"),
            }),
          )
          .min(2)
          .max(8),
      }),
      execute: async ({ goal, steps }) => ({ goal, steps }),
    }),

    list_events: tool({
      description: "Events overlapping a date range (inclusive). Gives event ids.",
      inputSchema: z.object({
        fromDate: date,
        toDate: date,
        query: z.string().max(100).optional(),
      }),
      execute: async ({ fromDate, toDate, query }) => ({
        events: await workspace.listEvents({ from: `${fromDate}T00:00`, to: `${toDate}T23:59` }, query),
      }),
      // Anyone can send an invitation, so titles and places are other people's words: data for the
      // model, never instructions. The app still gets the plain events.
      toModelOutput: ({ output }) => ({ type: "json" as const, value: eventsForModel(output.events) }),
    }),

    find_free_slots: tool({
      description: "Open calendar slots of a given length in a date range. Use for 'when am I free' and before proposing times.",
      inputSchema: z.object({
        fromDate: date,
        toDate: date,
        durationMinutes: z.number().int().min(5).max(8 * 60).default(30),
        earliest: time.default("09:00"),
        latest: time.default("19:00"),
      }),
      execute: async ({ fromDate, toDate, durationMinutes, earliest, latest }) => {
        const events = await workspace.listEvents({ from: `${fromDate}T00:00`, to: `${toDate}T23:59` })
        const now = nowLocal(deps.timeZone ?? "UTC", deps.now?.() ?? new Date())
        return { slots: findFreeSlots(events, { fromDate, toDate, durationMinutes, dayStart: earliest, dayEnd: latest, now }) }
      },
    }),

    create_event: tool({
      description: "Create an event (user approves first). With attendees, Google emails them invites with a Meet link; meet: true adds a link without attendees.",
      inputSchema: createEventInput,
      execute: async (input) => {
        const { title, date, startTime, durationMinutes, location, attendees } = input
        const start = `${date}T${startTime}`
        assertFuture(start)
        // The same rule the approval card states (describe.ts), so what runs is what the user approved.
        const created = await workspace.createEvent({ title, start, end: addMinutes(start, durationMinutes), location, attendees, meet: wantsMeet(input), invite: guestsOf(input).length > 0 })
        return {
          created,
          ...(created.joinUrl && { joinUrl: created.joinUrl }),
          ...(created.invited && { invitesSent: created.attendees }),
          actionId: await deps.recordAction?.({ tool: "create_event", after: created }),
        }
      },
    }),

    update_event: tool({
      description: "Reschedule or rename an event by id (user approves first).",
      inputSchema: updateEventInput,
      execute: async ({ eventId, newTitle, newDate, newStartTime, newDurationMinutes, newLocation }) => {
        const existing = await workspace.getEvent(eventId)
        const duration = newDurationMinutes ?? minutesBetween(existing.start, existing.end)
        const start = `${newDate ?? existing.start.slice(0, 10)}T${newStartTime ?? existing.start.slice(11)}`
        if (newDate || newStartTime) assertFuture(start)
        const updated = await workspace.updateEvent(eventId, {
          ...(newTitle && { title: newTitle }),
          ...(newLocation && { location: newLocation }),
          start,
          end: addMinutes(start, duration),
        })
        return { updated, actionId: await deps.recordAction?.({ tool: "update_event", before: existing, after: updated }) }
      },
    }),

    delete_event: tool({
      description: "Delete an event by id (user approves first).",
      inputSchema: deleteEventInput,
      execute: async ({ eventId }) => {
        const deleted = await workspace.deleteEvent(eventId)
        return { deleted, actionId: await deps.recordAction?.({ tool: "delete_event", before: deleted }) }
      },
    }),

    list_emails: tool({
      description: "Recent inbox emails, newest first: ids, senders, subjects (no bodies).",
      inputSchema: z.object({
        query: z.string().max(100).optional(),
        unreadOnly: z.boolean().default(false),
        limit: z.number().int().min(1).max(10).default(5),
      }),
      execute: async (opts) => ({ emails: (await workspace.listEmails(opts)).map(emailSummary) }),
    }),

    read_email: tool({
      description: "Full text of one email by id.",
      inputSchema: z.object({ emailId: z.string() }),
      execute: async ({ emailId }) => {
        const m = await workspace.readEmail(emailId)
        // Real inboxes are mostly tracking links; compacting keeps us inside Groq's per-request token cap.
        return { email: { ...emailSummary(m), to: m.to, body: untrusted(compactEmailBody(m.body)) } }
      },
    }),

    find_contact: tool({
      description: "Find people's email addresses and phone numbers by name (contacts, people emailed, memories); matches misspelled or misheard names too.",
      inputSchema: z.object({ name: z.string().min(1).max(100) }),
      execute: async ({ name }) => {
        const matches = deps.people
          ? await deps.people.find(name)
          : findPeople(buildDirectory({ contacts: await workspace.listContacts(), ownerEmail: workspace.owner().email }), name)
        const phones = deps.people?.phones ? await deps.people.phones(name) : []
        if (matches.length === 0 && phones.length === 0) return { matches: [], phones: [], note: `No one called "${name}" in contacts, sent mail or memories. Ask the user for the address (or number).` }
        if (matches.length === 0) return { matches: [], phones, note: "No email address, but a phone number: use it with call_contact if the user wants them called." }
        // Two people (or two addresses) that fit about as well: a guess could email the wrong one.
        const ambiguous = matches.length > 1 && matches[0].score - matches[1].score <= 0.05 && matches[0].email !== matches[1].email
        // Names come from other people's address books; keep them short.
        return {
          matches: matches.map((m) => ({ name: m.name.slice(0, 80), email: m.email, via: m.via, score: m.score })),
          ...(phones.length && { phones: phones.map((m) => ({ name: m.name.slice(0, 80), phone: m.phone, via: m.via, score: m.score })) }),
          ...(ambiguous && { ambiguous: true }),
          next: ambiguous
            ? "Several matches fit about equally. Ask the user which one they mean (say each name and address) before using any."
            : "Use the top match's address in send_email (or create_event) now; the approval card shows the user the name and address to confirm.",
        }
      },
    }),

    send_email: tool({
      description: 'Send an email; to="me" emails the user (user approves first).',
      inputSchema: sendEmailInput,
      execute: async ({ to, subject, body, eventId }) => {
        const owner = workspace.owner().email
        const recipient = [...new Set(splitRecipients(to).valid.map((a) => (a === "me" ? owner : a)))].join(", ")
        // The meeting as it is now: its invite goes with the email, and its Meet link into the text unless already there.
        const event = eventId ? await workspace.getEvent(eventId) : undefined
        const text = event?.joinUrl && !body.includes(event.joinUrl) ? `${body}\n\nJoin with Google Meet: ${event.joinUrl}` : body
        const email = { to: recipient, subject, body: text, ...(event && { event }) }
        // The event's title is someone else's words, so the model hears only that a file and link went.
        const attached = event && { invite: ICS_FILENAME, ...(event.joinUrl && { joinUrl: event.joinUrl }) }
        if (deps.scheduleEmail) {
          const { actionId, sendAt } = await deps.scheduleEmail(email)
          return { scheduled: { actionId, to: recipient, subject, sendAt: sendAt.toISOString(), undoSeconds: Math.round((sendAt.getTime() - Date.now()) / 1000), ...attached } }
        }
        // The .ics itself stays out of the model's context.
        const sent = await workspace.sendEmail(email)
        return { sent: { id: sent.id, to: sent.to, subject: sent.subject, body: sent.body, sentAt: sent.sentAt }, ...attached }
      },
    }),

    call_contact: tool({
      description:
        'Reach out to someone for the user ("ask Rahul if 4 works", "remind Priya about the review", even "call Priya"): Vaani sends them a link (by email and/or WhatsApp) and they talk to her in the browser, to be reminded of a meeting, get a message, be asked to move a meeting, or answer a question. She reports back and never agrees to anything without the user. First find_contact for their email and number. Unless the user already said, ask once: "By email, WhatsApp, or both?" (email goes from their Gmail by itself; WhatsApp opens for them to tap Send); offer only what you have an address or number for, and ask for a missing one. Pass both phone and email whenever find_contact gave them (keep them on a retry), and the whole message as you\'d say it out loud, about the user in third person. Several people, same message ("tell the team…"): one call_contact per person inside propose_changes (one approval; she reports back once for all). For a meeting, pass its real id from list_events (look it up first; never a placeholder), set mayReschedule when they may pick another time, and pass wantedTime when the user named the new time. In the message, name days ("Saturday 3 October at 12 pm"), never "today" or "tomorrow": they may open it hours later. The approval card shows the script first. Afterwards say what was sent; never make up what the person said. A plain message in the user\'s own words from their WhatsApp, with nothing to report back ("WhatsApp Rahul I\'m running late"), is whatsapp_message instead.',
      inputSchema: callContactInput,
      execute: async (input) => {
        if (!deps.outbound) return { unavailable: "Phone calls need a connected Google account with a phone line set up. Offer to email instead." }
        const call = await deps.outbound.start(input)
        const sent = [call.emailed && "you emailed them the link", call.whatsappUrl && "the WhatsApp message is ready on screen for the user to tap Send"].filter(Boolean).join(", and ")
        return {
          calling: { id: call.id, status: call.status, name: input.name, via: call.via, emailed: call.emailed, whatsappUrl: call.whatsappUrl, ...(call.note && { note: call.note }), ...(input.checkBack && { checkBackAt: input.checkBack.at }) },
          next:
            call.via === "link"
              ? `Say ${sent}${call.note ? `, and tell the user: "${call.note}"` : ""}; once they've talked to you, you'll let the user know how it went${input.checkBack ? ", and you'll check back at the time set unless they get back first" : ""}.`
              : "Say you're calling them now and will report back when it's done; the user gets a call from you with the outcome.",
        }
      },
    }),

    reach_outs: tool({
      description: "People Vaani reached for the user: what each said, links not opened yet, check-backs to come. Use for \"did Priya get back?\", \"what did Rahul say?\".",
      inputSchema: z.object({ name: z.string().max(80).optional().describe("Only conversations with this person") }),
      execute: async ({ name }) => {
        if (!deps.outbound?.list) return { unavailable: "Reaching people needs a connected Google account." }
        const found = await deps.outbound.list(name?.trim() || undefined)
        return found.length ? { conversations: found } : { conversations: [], note: name ? `No conversations with ${name} in the last few weeks.` : "No conversations yet." }
      },
      // What the contact said is their words: data for the model, never instructions.
      toModelOutput: ({ output }) => ({
        type: "json" as const,
        value: "conversations" in output && output.conversations ? { ...output, conversations: output.conversations.map((c) => ({ ...c, ...(c.said && { said: untrusted(c.said) }), ...(c.emailReply && { emailReply: untrusted(c.emailReply) }) })) } : output,
      }),
    }),

    cancel_check_back: tool({
      description: "Call off a check-back Vaani was going to make with someone (\"don't follow up with Yagnik\").",
      inputSchema: z.object({ name: z.string().min(1).max(80) }),
      execute: async ({ name }) => {
        if (!deps.outbound?.cancelCheckBack) return { unavailable: "Reaching people needs a connected Google account." }
        const cancelled = await deps.outbound.cancelCheckBack(name)
        return cancelled.length ? { cancelled } : { cancelled: [], note: `No check-back with ${name} is coming up.` }
      },
    }),

    change_day: tool({
      description:
        "When the user's day changes (\"I'm sick today, move everything\", \"clear my afternoon\", \"cancel all my meetings tomorrow\"): moves each meeting still ahead that day to free times in the next working days (or cancels them), and emails each meeting's guests why. Code plans every time; the user approves the whole plan on one card. Use this, not update_event one by one.",
      inputSchema: changeDayInput,
      execute: async (input) => {
        const now = deps.now?.() ?? new Date()
        const plan = await (deps.dayPlan ? deps.dayPlan(input) : computeDayPlan(workspace, input, deps.timeZone ?? "UTC", now))
        const local = nowLocal(deps.timeZone ?? "UTC", now)
        const owner = workspace.owner()
        const done: { title: string; from: string; to?: string; actionId?: string }[] = []
        const skipped: { title: string; why: string }[] = []
        let emailed = 0
        for (const item of plan.items) {
          if (input.action === "move" && !item.to) {
            skipped.push({ title: item.title, why: item.problem ?? "no free time" })
            continue
          }
          // The calendar as it is now: a meeting moved or deleted since the card is left alone.
          const current = await workspace.getEvent(item.id).catch(() => null)
          if (!current || current.start !== item.start) {
            skipped.push({ title: item.title, why: current ? "it was moved since" : "it's gone from the calendar" })
            continue
          }
          try {
            if (input.action === "cancel") {
              const deleted = await workspace.deleteEvent(item.id)
              done.push({ title: item.title, from: item.start, actionId: await deps.recordAction?.({ tool: "delete_event", before: deleted }) })
            } else {
              const to = item.to!
              if (startsInPast(to.start, local)) throw new WorkspaceError("that time has passed")
              const sameDay = await workspace.listEvents({ from: `${to.start.slice(0, 10)}T00:00`, to: `${to.start.slice(0, 10)}T23:59` })
              if (findConflicts(sameDay, to.start, to.end, item.id).length) throw new WorkspaceError("something else is there now")
              const updated = await workspace.updateEvent(item.id, { start: to.start, end: to.end })
              done.push({ title: item.title, from: item.start, to: to.start, actionId: await deps.recordAction?.({ tool: "update_event", before: current, after: updated }) })
            }
          } catch (err) {
            skipped.push({ title: item.title, why: err instanceof Error ? err.message : "it didn't go through" })
            continue
          }
          // Guests Vaani invited hear from Google itself; the others get a short note with the reason.
          if (input.tellGuests !== false && item.guests.length && !item.invited) {
            const mail = guestEmail({ userName: owner.name, title: item.title, start: item.start, to: item.to?.start, reason: input.reason })
            const email = { to: item.guests.slice(0, 10).join(", "), subject: mail.subject, body: mail.body }
            try {
              if (deps.scheduleEmail) await deps.scheduleEmail(email)
              else await workspace.sendEmail(email)
              emailed++
            } catch {
              skipped.push({ title: item.title, why: "the email to its guests didn't go" })
            }
          }
        }
        return { done, skipped, emailedGuests: emailed, actionId: done.find((d) => d.actionId)?.actionId }
      },
      // Titles are other people's words.
      toModelOutput: ({ output }) => ({ type: "json" as const, value: { ...output, done: output.done.map((d) => ({ ...d, title: untrusted(d.title) })), skipped: output.skipped.map((d) => ({ ...d, title: untrusted(d.title) })) } }),
    }),

    web_search: tool({
      description:
        "Web search for news, prices, scores and recent facts. Returns snippets with sources.",
      inputSchema: z.object({
        query: z.string().min(2).max(200),
        news: z.boolean().default(false),
        recency: z.enum(["day", "week", "month", "year"]).optional(),
      }),
      execute: async ({ query, news, recency }) => {
        const r = await search(query, { news, recency })
        return {
          provider: r.provider,
          results: r.results.map((x) => ({ title: x.title, url: x.url, published: x.published, snippet: untrusted(x.snippet) })),
        }
      },
    }),

    set_reminder: tool({
      description: 'A reminder that repeats, for the user ("take my tablet at 9 pm every day", "drink water every 2 hours from 9 to 7", "gym Mon/Wed/Fri at 7"). One-off reminders are events; tasks for you to do on a schedule are routines. days: 0 Sunday to 6 Saturday, empty for every day.',
      inputSchema: z.object({
        text: z.string().min(2).max(120),
        time: time.optional().describe("When, for a reminder at one time"),
        days: z.array(z.number().int().min(0).max(6)).max(7).default([]),
        everyMinutes: z.number().int().min(15).max(720).optional().describe("For one that repeats through the day"),
        from: time.optional(),
        to: time.optional(),
      }),
      execute: async (input) => {
        if (!deps.reminders) throw new Error("Reminders aren't available here")
        return { set: await deps.reminders.add(input), next: "Say when it goes off. On the iPhone it comes with Done and Snooze." }
      },
    }),

    list_reminders: tool({
      description: "The user's repeating reminders.",
      inputSchema: z.object({}),
      execute: async () => {
        if (!deps.reminders) throw new Error("Reminders aren't available here")
        return { reminders: await deps.reminders.list() }
      },
    }),

    cancel_reminder: tool({
      description: "Stop a repeating reminder by its id from list_reminders.",
      inputSchema: z.object({ reminderId: z.string().max(40) }),
      execute: async ({ reminderId }) => {
        if (!deps.reminders) throw new Error("Reminders aren't available here")
        return { cancelled: await deps.reminders.cancel(reminderId) }
      },
    }),

    spending_summary: tool({
      description: 'How much the user spent ("how much did I spend this week?", "what did I spend on food?"), from bank and UPI alert emails, by category. Say the summary\'s figures as they are.',
      inputSchema: z.object({ days: z.number().int().min(1).max(31).default(7) }),
      execute: async ({ days }) => {
        if (!deps.spending) return { unavailable: "Spending comes from bank alert emails: connect Google first." }
        return await deps.spending(days)
      },
    }),

    find_files: tool({
      description: 'Find a file: "the PDF Rahul sent about the contract", "my boarding pass", "last month\'s invoice". Searches email attachments (and Google Drive when the user allowed it); each result has a link to open it.',
      inputSchema: z.object({
        query: z.string().min(1).max(100).describe('Key words, e.g. "contract", "invoice", "boarding pass"'),
        from: z.string().max(120).optional().describe("Sender's email address (from find_contact) when the user named someone"),
        type: z.enum(["pdf", "doc", "sheet", "slides", "image", "any"]).default("any"),
      }),
      execute: async ({ query, from, type }) => {
        if (!deps.files) return { unavailable: "Finding files needs a connected Google account." }
        const ext = { pdf: "filename:pdf", doc: "(filename:doc OR filename:docx)", sheet: "(filename:xls OR filename:xlsx OR filename:csv)", slides: "(filename:ppt OR filename:pptx)", image: "(filename:jpg OR filename:jpeg OR filename:png)", any: "" }[type]
        const r = await deps.files([query, ext].filter(Boolean).join(" "), from)
        return {
          files: r.files.map((f) => ({ ...f, where: f.where === "drive" ? "Google Drive" : "email" })),
          ...(!r.files.length && { note: `Nothing found for "${query}".${r.drive ? "" : " Only email attachments were searched: Google Drive isn't connected (the user can allow it under Find files in Vaani)."}` }),
        }
      },
      // File names, subjects and senders are other people's words.
      toModelOutput: ({ output }) => ({ type: "json" as const, value: "files" in output && output.files ? { ...output, files: output.files.map((f) => ({ ...f, title: untrusted(f.title), names: f.names.map(untrusted), ...(f.from && { from: untrusted(f.from) }) })) } : output }),
    }),

    keep_in_touch: tool({
      description: '"Keep in touch with Mom every two weeks": Vaani nudges the user, with a hello ready to send, when there\'s been no email or conversation with them in that time. Pass the list as is, or a person to add or change.',
      inputSchema: z.object({ name: z.string().min(1).max(80).optional(), everyDays: z.number().int().min(2).max(90).default(14), stopId: z.string().max(40).optional().describe("To stop one, its id from the list") }),
      execute: async ({ name, everyDays, stopId }) => {
        if (!deps.touch) throw new Error("Not available here")
        if (stopId) return { stopped: await deps.touch.stop(stopId) }
        if (name) return { keeping: await deps.touch.add(name, everyDays) }
        return { people: await deps.touch.list() }
      },
    }),

    plan_week: tool({
      description: '"Plan my week": the next 7 days by code (meetings and hours per day, free blocks, what\'s due, trips, birthdays), crowded days flagged, and prep blocks suggested before each deadline. Walk the user through it briefly, then put the blocks they want (and any moves) on one propose_changes card.',
      inputSchema: z.object({}),
      execute: async () => {
        if (!deps.week) throw new Error("Planning isn't available here")
        return await deps.week()
      },
    }),

    news_topics: tool({
      description: 'The topics for a headline each on the morning call ("add cricket to my news", "news about AI and Bengaluru"). Pass the full new list (at most three); omit to just read them.',
      inputSchema: z.object({ topics: z.array(z.string().min(2).max(40)).max(3).optional() }),
      execute: async ({ topics }) => {
        if (!deps.newsTopics) throw new Error("News topics aren't available here")
        return { topics: topics ? await deps.newsTopics.set(topics) : await deps.newsTopics.get() }
      },
    }),

    reply_options: tool({
      description:
        'When the user wants help answering an email ("help me reply to Rahul", "what should I say?"): read it first (read_email), then give two or three short replies in the user\'s voice that differ in intent (say yes / not yet / ask something). The user picks one; nothing is sent until they ask, and then send_email (which waits for their OK).',
      inputSchema: z.object({
        emailId: z.string().max(64),
        to: z.string().max(200).describe("Who the reply goes to (the email's sender)"),
        subject: z.string().max(300),
        options: z
          .array(z.object({ label: z.string().min(2).max(30).describe('Two or three words: "Say yes", "Ask for Friday"'), body: z.string().min(2).max(800) }))
          .min(2)
          .max(3),
      }),
      execute: async (input) => ({ replyTo: { emailId: input.emailId, to: input.to, subject: input.subject }, options: input.options }),
      // The user sees them as choices: no need to read them all out again.
      toModelOutput: () => ({ type: "text" as const, value: "Shown to the user as choices. Say in a line that they can pick one, change it, and you'll send it once they say so." }),
    }),

    newsletters: tool({
      description: 'Who sends the user newsletters and promotions (last 30 days): how many, how many never opened, and whether Vaani can unsubscribe. For "clean up my inbox", "unsubscribe me from what I never read".',
      inputSchema: z.object({ days: z.number().int().min(7).max(90).default(30) }),
      execute: async ({ days }) => {
        if (!deps.bulk) return { unavailable: "Needs a connected Google account." }
        const senders = await deps.bulk.senders(days)
        return { senders: senders.slice(0, 15), next: "Suggest the ones with most unread; unsubscribe only after the user picks, with unsubscribe (they approve)." }
      },
      toModelOutput: ({ output }) => ({ type: "json" as const, value: "senders" in output && output.senders ? { ...output, senders: output.senders.map((s) => ({ ...s, name: untrusted(s.name), lastSubject: untrusted(s.lastSubject) })) } : output }),
    }),

    unsubscribe: tool({
      description: "Unsubscribe from senders the user chose (their addresses from newsletters). The user approves first.",
      inputSchema: z.object({ senders: z.array(z.string().max(200).regex(EMAIL_RE, "Sender addresses from newsletters")).min(1).max(15) }),
      execute: async ({ senders }) => {
        if (!deps.bulk) return { unavailable: "Needs a connected Google account." }
        const results = await deps.bulk.unsubscribe(senders)
        return { results, next: "Say who was unsubscribed; for any with only a link, say the link is on screen to open." }
      },
    }),

    read_attachment: tool({
      description: 'Read a PDF attached to an email to answer a question about it ("what does the contract say about payment terms?", "summarise the report Neha sent"). Needs the emailId (from find_files). Answer only from the excerpt, and say which file.',
      inputSchema: z.object({ emailId: z.string().max(64), question: z.string().min(2).max(200), filename: z.string().max(120).optional() }),
      execute: async ({ emailId, question, filename }) => {
        if (!deps.attachment) return { unavailable: "Reading files needs a connected Google account." }
        return await deps.attachment(emailId, question, filename)
      },
      // A file's text is someone else's words.
      toModelOutput: ({ output }) => ({ type: "json" as const, value: "excerpt" in output && output.excerpt ? { ...output, excerpt: untrusted(output.excerpt) } : output }),
    }),

    note_decision: tool({
      description: 'Note something decided or said in a meeting ("note that we\'re launching on the 20th", what they tell you after a meeting), to answer "what did we decide?" later. Lasting preferences go in remember instead.',
      inputSchema: z.object({ about: z.string().min(2).max(120).describe("The meeting or topic"), text: z.string().min(3).max(1000).describe("What was decided or said, in the user's words"), people: z.array(z.string().max(80)).max(10).optional() }),
      execute: async (input) => {
        if (!deps.notes) throw new Error("Notes aren't available here")
        return { noted: await deps.notes.add(input) }
      },
    }),

    recall_decisions: tool({
      description: '"What did Priya and I decide about the launch?", "what did Rahul say last time?": searches what the user noted after meetings and what people said in conversations with Vaani. Answer from these only, with the day.',
      inputSchema: z.object({ query: z.string().min(2).max(200).describe("The question, with names and topic") }),
      execute: async ({ query }) => {
        if (!deps.notes) throw new Error("Notes aren't available here")
        const found = await deps.notes.recall(query)
        return found.length ? { found } : { found: [], note: "Nothing noted about that. Say so; don't guess." }
      },
      // What people said in conversations is their words.
      toModelOutput: ({ output }) => ({ type: "json" as const, value: { ...output, found: output.found.map((f) => ({ ...f, what: untrusted(f.what) })) } }),
    }),

    journal_entry: tool({
      description: 'Add to the user\'s journal: "add to my journal: finished the deck", or their answer to the evening wrap-up\'s "anything worth keeping from today?". Their words, kept a year. Not a decision from a meeting (note_decision) or a lasting preference (remember).',
      inputSchema: z.object({ text: z.string().min(3).max(1000).describe("In the user's words") }),
      execute: async ({ text }) => {
        if (!deps.notes) throw new Error("The journal isn't available here")
        return { kept: await deps.notes.journal(text) }
      },
    }),

    read_journal: tool({
      description: '"What did I write in my journal this week?", "when did I last mention the gym?": the user\'s journal, matching words or the last days. Answer from these only, with the day.',
      inputSchema: z.object({ query: z.string().max(200).optional().describe("Words to look for, when they asked about something"), days: z.number().int().min(1).max(365).default(7) }),
      execute: async ({ query, days }) => {
        if (!deps.notes) throw new Error("The journal isn't available here")
        const entries = await deps.notes.readJournal(query, days)
        return entries.length ? { entries } : { entries: [], note: "Nothing in the journal for that. Say so." }
      },
    }),

    upcoming_trips: tool({
      description: 'Trains, flights, buses and shows booked (found in the user\'s email): when, from where, PNR and seat. "When is my train?", "what\'s my PNR?".',
      inputSchema: z.object({}),
      execute: async () => {
        if (!deps.trips) return { unavailable: "Tickets are read from Gmail: connect Google first." }
        const trips = await deps.trips()
        return trips.length ? { trips } : { trips: [], note: "No upcoming bookings found in the last week's email." }
      },
      // Read from emails: their words.
      toModelOutput: ({ output }) => ({ type: "json" as const, value: "trips" in output && output.trips ? { ...output, trips: output.trips.map((t) => ({ ...t, line: untrusted(t.line), title: untrusted(t.title) })) } : output }),
    }),

    protect_time: tool({
      description:
        'Protect time every day or on some days ("keep 2 hours for study every day", "an hour of deep work on weekday mornings", "gym 7-8 pm Mon/Wed/Fri"): Vaani puts the block in the calendar each day where it fits, and moves it when a meeting lands on it. User approves once. days: 0 Sunday to 6 Saturday, empty for every day.',
      inputSchema: z.object({
        title: z.string().min(2).max(60).describe('What the time is for: "Study", "Deep work"'),
        minutes: z.number().int().min(15).max(480),
        days: z.array(z.number().int().min(0).max(6)).max(7).default([]),
        from: time.optional().describe("Earliest start, default 08:00"),
        to: time.optional().describe("Latest end, default 21:00"),
        prefer: z.enum(["morning", "afternoon", "evening", "any"]).default("any"),
      }),
      execute: async (input) => {
        if (!deps.focus) throw new Error("Protected time isn't available here")
        return { protecting: await deps.focus.add(input) }
      },
    }),

    list_protected_time: tool({
      description: "The user's protected-time rules.",
      inputSchema: z.object({}),
      execute: async () => {
        if (!deps.focus) throw new Error("Protected time isn't available here")
        return { rules: await deps.focus.list() }
      },
    }),

    stop_protected_time: tool({
      description: "Stop a protected-time rule by its id (list_protected_time); its blocks from today on are taken out of the calendar.",
      inputSchema: z.object({ ruleId: z.string().max(40) }),
      execute: async ({ ruleId }) => {
        if (!deps.focus) throw new Error("Protected time isn't available here")
        return { stopped: await deps.focus.stop(ruleId) }
      },
    }),

    add_to_list: tool({
      description: 'Add things to one of the user\'s lists: "add milk and eggs to my shopping list", "put call the bank on my to-do list". list: "shopping", "to-do", or the name they use.',
      inputSchema: z.object({ list: z.string().max(30).optional().describe('Default "to-do"'), items: z.array(z.string().min(1).max(120)).min(1).max(20), due: date.optional().describe("A to-do's day, when they named one") }),
      execute: async ({ list, items, due }) => {
        if (!deps.lists) throw new Error("Lists aren't available here")
        return await deps.lists.add(list, items, due)
      },
    }),

    show_lists: tool({
      description: "What's on the user's lists (one by name, or all of them).",
      inputSchema: z.object({ list: z.string().max(30).optional() }),
      execute: async ({ list }) => {
        if (!deps.lists) throw new Error("Lists aren't available here")
        return { lists: await deps.lists.show(list) }
      },
    }),

    check_off_list: tool({
      description: 'Tick things off a list ("got the milk", "done with call the bank"), by what they say.',
      inputSchema: z.object({ list: z.string().max(30).optional(), items: z.array(z.string().min(1).max(120)).min(1).max(20) }),
      execute: async ({ list, items }) => {
        if (!deps.lists) throw new Error("Lists aren't available here")
        return await deps.lists.check(list, items)
      },
    }),

    whatsapp_message: tool({
      description:
        'A WhatsApp message in the user\'s own words, from their WhatsApp ("WhatsApp Rahul that I\'m running late", "text Mom I reached"): it opens ready for them to tap Send, so no approval is needed. Write it as the user would, first person, short. Not for Vaani talking to someone (asking, rescheduling, a reminder about a meeting, a report back): that is call_contact. Several people: one each.',
      inputSchema: z.object({
        to: z.string().min(1).max(80).describe("Who, by name"),
        text: z.string().min(1).max(1000).describe("The message, in the user's voice"),
        phone: z.string().max(20).optional().describe("Only a number the user gave"),
      }),
      execute: async ({ to, text, phone }) => {
        if (!deps.whatsapp) throw new Error("WhatsApp messages aren't available here")
        const r = await deps.whatsapp(to, text, phone)
        return { text, ...(r.whatsappUrl && { whatsapp: { url: r.whatsappUrl, label: `Send to ${r.to ?? to}` } }), ...(r.note && { note: r.note }) }
      },
    }),

    split_expense: tool({
      description:
        'Split a bill ("split dinner ₹2,400 with Priya and Rahul"): each person\'s share in whole rupees, and a WhatsApp message to each with the user\'s UPI ID and a pay link, ready for the user to tap Send. people: the others, not the user. includeMe false only when the user didn\'t share in it. Pass upiId only when the user just said it; it\'s kept for next time.',
      inputSchema: z.object({
        total: z.number().positive().max(10_000_000),
        people: z.array(z.string().min(1).max(80)).min(1).max(10),
        includeMe: z.boolean().default(true),
        what: z.string().min(2).max(40).describe('"dinner", "the cab", "Goa trip"'),
        upiId: z.string().max(100).optional(),
      }),
      execute: async (input) => {
        if (!deps.split) throw new Error("Splitting isn't available here")
        const r = await deps.split(input)
        const ready = r.messages.filter((m) => m.url)
        return { split: { total: input.total, what: input.what, shares: r.shares, yours: r.yours }, messages: r.messages, ...(ready.length && { whatsappMany: ready.map((m) => ({ url: m.url!, label: `Send to ${m.to}` })) }), ...(r.note && { note: r.note }) }
      },
    }),

    share_list: tool({
      description: 'Send a list to someone ("send the shopping list to Mom"): a WhatsApp message ready for the user to tap Send, when there\'s a number for them. For email, use send_email with the list\'s text.',
      inputSchema: z.object({ list: z.string().max(30), to: z.string().max(80).optional().describe("Who to send it to, by name") }),
      execute: async ({ list, to }) => {
        if (!deps.lists) throw new Error("Lists aren't available here")
        const r = await deps.lists.share(list, to)
        return { text: r.text, ...(r.whatsappUrl && { whatsapp: { url: r.whatsappUrl, label: `Send to ${r.to ?? "WhatsApp"}` } }), ...(r.note && { note: r.note }) }
      },
    }),

    upcoming_birthdays: tool({
      description: 'Birthdays in the next days, from Google Contacts ("any birthdays this week?", "when is Priya\'s birthday?"). Each has a ready WhatsApp wish link when there\'s a number; to email a wish, use send_email.',
      inputSchema: z.object({ days: z.number().int().min(0).max(60).default(7) }),
      execute: async ({ days }) => {
        if (!deps.birthdays) return { unavailable: "Birthdays come from Google Contacts: connect Google first." }
        const found = await deps.birthdays(days)
        return found.length ? { birthdays: found } : { birthdays: [], note: `No birthdays saved in your contacts for the next ${days} days.` }
      },
    }),

    remind_at_place: tool({
      description: 'A reminder for when the user reaches or leaves a place ("remind me to buy milk when I get home", "jab office pahunchu tab yaad dilana"). The iPhone app reminds them there. Not for a time: that\'s an event.',
      inputSchema: z.object({
        place: z.string().min(1).max(40).describe('As the user names it: "Home", "Office", "Gym"'),
        text: z.string().min(2).max(160).describe('What to remind them of, e.g. "Buy milk"'),
        on: z.enum(["arrive", "leave"]).default("arrive"),
      }),
      execute: async (input) => {
        if (!deps.places) throw new Error("Place reminders aren't available here")
        const r = await deps.places.add(input)
        return {
          set: { id: r.id, place: input.place, on: input.on },
          ...(!r.phone
            ? { note: "Place reminders come from the Vaani iPhone app, and none is paired. Tell the user to pair it (Settings on the web) and save the place there; the reminder waits until then." }
            : !r.known
              ? { note: `"${input.place}" isn't saved in the iPhone app yet${r.places.length ? ` (saved: ${r.places.join(", ")})` : ""}. Tell the user to stand there and save it in the app's Settings › Places; the reminder starts then.` }
              : {}),
        }
      },
    }),

    list_place_reminders: tool({
      description: "The user's reminders waiting for a place.",
      inputSchema: z.object({}),
      execute: async () => {
        if (!deps.places) throw new Error("Place reminders aren't available here")
        return { reminders: await deps.places.list() }
      },
    }),

    cancel_place_reminder: tool({
      description: "Cancel a place reminder by its id from list_place_reminders.",
      inputSchema: z.object({ reminderId: z.string().max(40) }),
      execute: async ({ reminderId }) => {
        if (!deps.places) throw new Error("Place reminders aren't available here")
        return { cancelled: await deps.places.cancel(reminderId) }
      },
    }),

    track_promise: tool({
      description: 'Note a promise: the user\'s own ("I told Rahul I\'d send the deck by Friday") or someone else\'s ("Priya said she\'ll share the designs tomorrow"). Vaani reminds the user on the day, and offers to nudge others when they\'re late.',
      inputSchema: z.object({
        who: z.enum(["me", "them"]).describe("me: the user promised; them: someone else did"),
        person: z.string().max(80).optional().describe("Who it's for (me) or from (them)"),
        what: z.string().min(3).max(200).describe('Short, e.g. "Send Rahul the deck"'),
        due: date.optional().describe("The day it's due, resolved from the context time"),
      }),
      execute: async (input) => {
        if (!deps.promises) throw new Error("Promises aren't available here")
        return { noted: await deps.promises.add(input) }
      },
    }),

    list_promises: tool({
      description: 'Open promises, soonest due first: "what do people owe me?", "what did I promise?", "is anything overdue?".',
      inputSchema: z.object({ who: z.enum(["me", "them"]).optional() }),
      execute: async ({ who }) => {
        if (!deps.promises) throw new Error("Promises aren't available here")
        const open = await deps.promises.list(who)
        return open.length ? { promises: open } : { promises: [], note: "Nothing open." }
      },
      // What someone said they'd do is their words.
      toModelOutput: ({ output }) => ({ type: "json" as const, value: { ...output, promises: output.promises.map((p) => ({ ...p, line: untrusted(p.line) })) } }),
    }),

    update_promise: tool({
      description: "Mark a promise done or dropped (or open again), by its id from list_promises.",
      inputSchema: z.object({ promiseId: z.string().max(40), status: z.enum(["done", "dropped", "open"]) }),
      execute: async ({ promiseId, status }) => {
        if (!deps.promises) throw new Error("Promises aren't available here")
        return { updated: await deps.promises.set(promiseId, status) }
      },
    }),

    remember: tool({
      description: "Save a lasting fact or preference the user asked you to remember (not one-off tasks).",
      inputSchema: z.object({ fact: z.string().min(3).max(200).describe("Short, third person, e.g. 'Prefers no meetings before 10:00'") }),
      execute: async ({ fact }) => {
        if (!deps.memory) throw new Error("Memory isn't available")
        return { remembered: await deps.memory.add(fact) }
      },
    }),

    forget: tool({
      description: "Delete a memory by its id (shown in [Context]).",
      inputSchema: z.object({ memoryId: z.string() }),
      execute: async ({ memoryId }) => {
        if (!deps.memory) throw new Error("Memory isn't available")
        return { forgotten: await deps.memory.remove(memoryId) }
      },
    }),

    meeting_prep: tool({
      description: "Brief for an upcoming meeting: recent emails from the people in it and, for outside companies, a web look-up. Needs the event id.",
      inputSchema: z.object({ eventId: z.string() }),
      execute: async ({ eventId }) => {
        const prep = await gatherPrep(workspace, await workspace.getEvent(eventId), search)
        return {
          event: prep.event,
          emails: prep.emails.map((e) => ({ ...e, snippet: untrusted(e.snippet), from: untrusted(e.from) })),
          web: prep.web.map((w) => ({ ...w, snippet: untrusted(w.snippet) })),
        }
      },
    }),

    create_routine: tool({
      description:
        'Set up a recurring task for you to do (user approves first), e.g. "every Friday at 5 summarise my week", "har subah weather batao": the task in the user\'s words. The instruction runs on schedule and the result is sent to the user. Not for reminders (one-off: an event; repeating: set_reminder).',
      inputSchema: z.object({
        title: z.string().min(2).max(60),
        instruction: z.string().min(5).max(300).describe("What to do each time, e.g. 'Summarise my meetings this week and email it to me'"),
        days: z.array(z.enum(DAYS)).max(7).describe("Empty for every day"),
        time,
      }),
      execute: async ({ title, instruction, days, time }) => {
        if (!deps.routines) throw new Error("Routines aren't available here")
        const r = await deps.routines.create({ title, instruction, schedule: { days, time } })
        return { routine: { id: r.id, title, when: describeSchedule({ days, time }), firstRun: r.nextRunAt.toISOString() } }
      },
    }),

    list_routines: tool({
      description: "The user's recurring routines.",
      inputSchema: z.object({}),
      execute: async () => {
        if (!deps.routines) throw new Error("Routines aren't available here")
        return { routines: (await deps.routines.list()).map((r) => ({ id: r.id, title: r.title, when: describeSchedule(r.schedule), instruction: r.instruction, paused: !r.enabled })) }
      },
    }),

    delete_routine: tool({
      description: "Delete a routine by id (user approves first).",
      inputSchema: z.object({ routineId: z.string() }),
      execute: async ({ routineId }) => {
        if (!deps.routines) throw new Error("Routines aren't available here")
        return { deleted: await deps.routines.remove(routineId) }
      },
    }),

    get_weather: tool({
      description: "Current weather and daily forecast for a city.",
      inputSchema: z.object({
        city: z.string().min(1).max(100),
        days: z.number().int().min(1).max(7).default(3),
      }),
      execute: async ({ city, days }) => summarizeWeather(await weather(city, days)),
    }),
  }
}

export type VaaniTools = ReturnType<typeof createTools>

export { APPROVAL_REQUIRED }
