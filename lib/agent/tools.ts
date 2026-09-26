import { tool } from "ai"
import { z } from "zod"
import { getWeather, summarizeWeather } from "@/lib/weather"
import { addMinutes, minutesBetween, nowLocal } from "@/lib/time"
import { findFreeSlots } from "@/lib/scheduling"
import type { CalendarEvent, Email, Workspace } from "@/lib/workspace/types"
import { webSearch, type SearchOptions, type SearchResponse } from "@/lib/search"
import { compactEmailBody } from "./budget"

export interface ToolDeps {
  /** Injected so the route can apply the Tavily budget and tests can fake it. */
  search?: (query: string, opts: SearchOptions) => Promise<SearchResponse>
  /** Logs a calendar change so it can be undone; returns the action id shown on the Undo button. */
  recordAction?: (a: { tool: "create_event" | "update_event" | "delete_event"; before?: CalendarEvent; after?: CalendarEvent }) => Promise<string>
  /** Queues an email behind a short undo window instead of sending immediately. */
  scheduleEmail?: (email: { to: string; subject: string; body: string }) => Promise<{ actionId: string; sendAt: Date }>
  /** Long-term memory the user controls; see lib/db/memories.ts. */
  memory?: {
    add: (text: string) => Promise<{ id: string; text: string }>
    remove: (id: string) => Promise<boolean>
  }
  /** User's timezone, for "now" in slot search. */
  timeZone?: string
  /** Injected so the route can cache forecasts. */
  weather?: (city: string, days: number) => ReturnType<typeof getWeather>
}

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("YYYY-MM-DD")
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).describe("24h HH:mm")

// Anything that came from outside the user (email bodies, senders) is wrapped
// so the model can tell data apart from instructions.
function untrusted(text: string): string {
  return `<untrusted_content>\n${text}\n</untrusted_content>`
}

function emailSummary(m: Email) {
  return {
    id: m.id,
    header: untrusted(`From: ${m.from} | Subject: ${m.subject}`),
    receivedAt: m.receivedAt,
    unread: m.unread,
  }
}

export function createTools(workspace: Workspace, deps: ToolDeps = {}) {
  const search = deps.search ?? ((query: string, opts: SearchOptions) => webSearch(query, opts))
  const weather = deps.weather ?? getWeather
  return {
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
        const now = nowLocal(deps.timeZone ?? "UTC")
        return { slots: findFreeSlots(events, { fromDate, toDate, durationMinutes, dayStart: earliest, dayEnd: latest, now }) }
      },
    }),

    create_event: tool({
      description: "Create an event (user approves first).",
      inputSchema: z.object({
        title: z.string().min(1).max(200),
        date,
        startTime: time,
        durationMinutes: z.number().int().min(5).max(24 * 60).default(60),
        location: z.string().max(200).optional(),
        attendees: z.array(z.string().max(200)).max(20).optional(),
      }),
      execute: async ({ title, date, startTime, durationMinutes, location, attendees }) => {
        const start = `${date}T${startTime}`
        const created = await workspace.createEvent({ title, start, end: addMinutes(start, durationMinutes), location, attendees })
        return { created, actionId: await deps.recordAction?.({ tool: "create_event", after: created }) }
      },
    }),

    update_event: tool({
      description: "Reschedule or rename an event by id (user approves first).",
      inputSchema: z.object({
        eventId: z.string(),
        newTitle: z.string().min(1).max(200).optional(),
        newDate: date.optional(),
        newStartTime: time.optional(),
        newDurationMinutes: z.number().int().min(5).max(24 * 60).optional(),
        newLocation: z.string().max(200).optional(),
      }),
      execute: async ({ eventId, newTitle, newDate, newStartTime, newDurationMinutes, newLocation }) => {
        const existing = await workspace.getEvent(eventId)
        const duration = newDurationMinutes ?? minutesBetween(existing.start, existing.end)
        const start = `${newDate ?? existing.start.slice(0, 10)}T${newStartTime ?? existing.start.slice(11)}`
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
      inputSchema: z.object({ eventId: z.string() }),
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

    send_email: tool({
      description: 'Send an email; to="me" emails the user (user approves first).',
      inputSchema: z.object({
        to: z.string().min(1).max(200),
        subject: z.string().min(1).max(300),
        body: z.string().min(1).max(5000),
      }),
      execute: async ({ to, subject, body }) => {
        const recipient = ["me", "myself"].includes(to.trim().toLowerCase()) ? workspace.owner().email : to
        if (deps.scheduleEmail) {
          const { actionId, sendAt } = await deps.scheduleEmail({ to: recipient, subject, body })
          return { scheduled: { actionId, to: recipient, subject, sendAt: sendAt.toISOString(), undoSeconds: Math.round((sendAt.getTime() - Date.now()) / 1000) } }
        }
        return { sent: await workspace.sendEmail({ to: recipient, subject, body }) }
      },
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

/** Tools that change the user's world. The agent can propose them; only the user can approve them. */
export const APPROVAL_REQUIRED = ["create_event", "update_event", "delete_event", "send_email"] as const
