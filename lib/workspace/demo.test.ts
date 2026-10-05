import { asSchema, type Tool } from "ai"
import { describe, expect, it, vi } from "vitest"
import { createTools } from "@/lib/agent/tools"
import { DemoWorkspace, seedDemoState } from "./demo"
import { demoStateSchema, type OutgoingEmail } from "./types"

const NOW = new Date("2026-10-05T06:00:00Z") // 11:30 in India
const sandbox = () => new DemoWorkspace(seedDemoState("Asia/Kolkata", NOW), "Asia/Kolkata")
const run = (t: Tool, input: Record<string, unknown>) => t.execute!(input, { toolCallId: "t1", messages: [], context: {} })

describe("the sandbox's invitations", () => {
  it("makes up a Meet link and records the invitation, never calling Google", async () => {
    const fetch = vi.spyOn(globalThis, "fetch")
    const ws = sandbox()
    const e = await ws.createEvent({ title: "Sync", start: "2026-10-06T16:00", end: "2026-10-06T16:30", attendees: ["priya@acme.example"], meet: true, invite: true })
    expect(e.joinUrl).toMatch(/^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/)
    expect(e.invited).toBe(true)
    // Only the event's own fields are kept, and the state still validates.
    expect(e).not.toHaveProperty("meet")
    expect(e).not.toHaveProperty("invite")
    expect(demoStateSchema.safeParse(ws.snapshot()).success).toBe(true)
    // Without guests nobody is invited; without meet there's no link.
    expect(await ws.createEvent({ title: "Gym", start: "2026-10-06T07:00", end: "2026-10-06T08:00", invite: true })).not.toHaveProperty("invited")
    expect(await ws.createEvent({ title: "Lunch", start: "2026-10-06T13:00", end: "2026-10-06T14:00", attendees: ["a@x.example"], invite: true })).not.toHaveProperty("joinUrl")
    expect(fetch).not.toHaveBeenCalled()
    fetch.mockRestore()
  })

  it("keeps the .ics an email about a meeting carried in Sent", async () => {
    const ws = sandbox()
    const event = await ws.createEvent({ title: "Sync, weekly", start: "2026-10-06T16:00", end: "2026-10-06T16:30", attendees: ["priya@acme.example"], meet: true, invite: true })
    const sent = await ws.sendEmail({ to: "priya@acme.example", subject: "Agenda", body: "Hi", event } satisfies OutgoingEmail)
    expect(sent).not.toHaveProperty("event")
    expect(sent.invite?.filename).toBe("invite.ics")
    const ics = sent.invite!.ics.replace(/\r\n /g, "")
    expect(ics).toContain("METHOD:REQUEST")
    expect(ics).toContain(`UID:${event.id}@vaani`)
    expect(ics).toContain("SUMMARY:Sync\\, weekly")
    expect(ics).toContain("DTSTART:20261006T103000Z")
    expect(ics).toContain("ORGANIZER;CN=\"Aarav\":mailto:aarav@vaani.example")
    expect(ics).toContain(`DESCRIPTION:Join with Google Meet: ${event.joinUrl}`)
    expect(demoStateSchema.safeParse(ws.snapshot()).success).toBe(true)
    // A plain email carries nothing.
    expect(await ws.sendEmail({ to: "priya@acme.example", subject: "Hi", body: "Hi" })).not.toHaveProperty("invite")
  })
})

describe("create_event and send_email in the sandbox", () => {
  const tools = (ws: DemoWorkspace, deps = {}) => createTools(ws, { timeZone: "Asia/Kolkata", now: () => NOW, ...deps }) as unknown as Record<string, Tool>

  it("invites the guests with a Meet link by default, and returns the link", async () => {
    const ws = sandbox()
    const out = (await run(tools(ws).create_event, { title: "Sync with Priya", date: "2026-10-06", startTime: "16:00", durationMinutes: 30, attendees: ["priya@acme.example"] })) as {
      created: { invited?: boolean; joinUrl?: string }
      joinUrl?: string
      invitesSent?: string[]
    }
    expect(out.joinUrl).toMatch(/^https:\/\/meet\.google\.com\//)
    expect(out.created.joinUrl).toBe(out.joinUrl)
    expect(out.invitesSent).toEqual(["priya@acme.example"])
  })

  it("skips the link for an in-person meeting, and adds one without guests when asked", async () => {
    const ws = sandbox()
    const inPerson = (await run(tools(ws).create_event, { title: "Coffee", date: "2026-10-06", startTime: "16:00", durationMinutes: 30, attendees: ["priya@acme.example"], meet: false })) as { joinUrl?: string; invitesSent?: string[] }
    expect(inPerson.joinUrl).toBeUndefined()
    expect(inPerson.invitesSent).toEqual(["priya@acme.example"])
    const call = (await run(tools(ws).create_event, { title: "Focus call", date: "2026-10-06", startTime: "18:00", durationMinutes: 30, meet: true })) as { joinUrl?: string; invitesSent?: string[] }
    expect(call.joinUrl).toMatch(/^https:\/\/meet\.google\.com\//)
    expect(call.invitesSent).toBeUndefined()
  })

  it("sends a name back to the model instead of inviting it", async () => {
    const r = await asSchema(tools(sandbox()).create_event.inputSchema).validate!({ title: "Sync", date: "2026-10-06", startTime: "16:00", attendees: ["Priya"] })
    expect(r.success).toBe(false)
  })

  it("attaches the meeting's invite and adds its Meet link to the email, once", async () => {
    const ws = sandbox()
    const event = await ws.createEvent({ title: "Sync", start: "2026-10-06T16:00", end: "2026-10-06T16:30", attendees: ["priya@acme.example"], meet: true, invite: true })
    const scheduled: OutgoingEmail[] = []
    const scheduleEmail = async (email: OutgoingEmail) => (scheduled.push(email), { actionId: "act_1", sendAt: new Date(Date.now() + 10_000) })
    const t = tools(ws, { scheduleEmail })
    const out = (await run(t.send_email, { to: "priya@acme.example", subject: "Agenda", body: "Hi Priya,\n\nAgenda attached.", eventId: event.id })) as { scheduled: { invite?: string; joinUrl?: string } }
    expect(out.scheduled).toMatchObject({ invite: "invite.ics", joinUrl: event.joinUrl })
    expect(scheduled[0].event?.id).toBe(event.id)
    expect(scheduled[0].body).toBe(`Hi Priya,\n\nAgenda attached.\n\nJoin with Google Meet: ${event.joinUrl}`)
    // A body that already has the link isn't given it twice.
    await run(t.send_email, { to: "priya@acme.example", subject: "Agenda", body: `Join here: ${event.joinUrl}`, eventId: event.id })
    expect(scheduled[1].body).toBe(`Join here: ${event.joinUrl}`)
    // Sent straight away (no undo window), the sandbox keeps the .ics; the model only hears that it went.
    const direct = (await run(tools(ws).send_email, { to: "priya@acme.example", subject: "Agenda", body: "Hi", eventId: event.id })) as { sent: object; invite?: string }
    expect(direct.invite).toBe("invite.ics")
    expect(direct.sent).not.toHaveProperty("invite")
    expect(ws.snapshot().sent.at(-1)?.invite?.ics).toContain("BEGIN:VCALENDAR")
  })

  it("fails before sending when the meeting isn't in the calendar", async () => {
    const ws = sandbox()
    await expect(run(tools(ws).send_email, { to: "priya@acme.example", subject: "Agenda", body: "Hi", eventId: "evt_nope" })).rejects.toThrow(/No event/)
    expect(ws.snapshot().sent).toHaveLength(0)
  })
})
