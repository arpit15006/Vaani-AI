import { describe, expect, it } from "vitest"
import { describeProposal, guestNotice, spokenSummary, wantsMeet } from "./describe"

const base = { title: "Design review", date: "2026-10-06", startTime: "16:00", durationMinutes: 45 }

describe("describeProposal: invitations and Meet links", () => {
  it("says Google sends invites with a Meet link when the event has guests", () => {
    expect(describeProposal("create_event", { ...base, attendees: ["priya@x.com", "rahul@y.com"] })).toBe(
      'Create "Design review" on 2026-10-06 at 16:00 (45 min); Google sends invites to priya@x.com, rahul@y.com with a Meet link',
    )
  })

  it("leaves out the Meet link for an in-person meeting, but still names who is invited", () => {
    expect(describeProposal("create_event", { ...base, location: "Cafe Coffee Day", attendees: ["priya@x.com"], meet: false })).toBe(
      'Create "Design review" on 2026-10-06 at 16:00 (45 min) at Cafe Coffee Day; Google sends invites to priya@x.com',
    )
  })

  it("mentions a Meet link without guests only when asked for, and invites no one", () => {
    expect(describeProposal("create_event", { ...base, meet: true })).toBe('Create "Design review" on 2026-10-06 at 16:00 (45 min) with a Google Meet link')
    expect(describeProposal("create_event", base)).toBe('Create "Design review" on 2026-10-06 at 16:00 (45 min)')
  })

  it("follows the same Meet rule as the tool", () => {
    expect(wantsMeet({ attendees: ["a@x.com"] })).toBe(true)
    expect(wantsMeet({ attendees: [] })).toBe(false)
    expect(wantsMeet({})).toBe(false)
    expect(wantsMeet({ attendees: ["a@x.com"], meet: false })).toBe(false)
    expect(wantsMeet({ meet: true })).toBe(true)
  })

  it("says a change or deletion is emailed to guests Google invited, and nothing otherwise", () => {
    const invited = { attendees: ["priya@x.com"], invited: true }
    expect(describeProposal("update_event", { eventId: "e1", newStartTime: "17:00" }, "Design review", "2026-10-06T16:00", invited)).toBe(
      'Change "Design review" (2026-10-06 16:00): move to 17:00; Google emails the change to priya@x.com',
    )
    expect(describeProposal("delete_event", { eventId: "e1" }, "Design review", "2026-10-06T16:00", invited)).toBe(
      'Delete "Design review" (2026-10-06 16:00); Google emails a cancellation to priya@x.com',
    )
    expect(describeProposal("delete_event", { eventId: "e1" }, "Design review", "2026-10-06T16:00", { attendees: ["priya@x.com"] })).toBe('Delete "Design review" (2026-10-06 16:00)')
    expect(guestNotice("delete_event", { invited: true, attendees: [] })).toBe("")
    expect(guestNotice("create_event", invited)).toBe("")
  })

  it("says an email about a meeting carries its invite, and its Meet link when it has one", () => {
    const input = { to: "priya@x.com", subject: "Agenda", body: "Hi", eventId: "e1" }
    expect(describeProposal("send_email", input, "Design review", "2026-10-06T16:00", { joinUrl: "https://meet.google.com/abc-defg-hij" })).toBe(
      'Email priya@x.com: "Agenda" with a calendar invite (.ics) for "Design review" (2026-10-06 16:00) and its Meet link',
    )
    // The chat's card, without the event at hand: the server's note names it.
    expect(describeProposal("send_email", input)).toBe('Email priya@x.com: "Agenda" with a calendar invite (.ics) for the meeting')
    expect(describeProposal("send_email", { to: "priya@x.com", subject: "Agenda", body: "Hi" })).toBe('Email priya@x.com: "Agenda"')
  })
})

describe("an approval card's line, said aloud", () => {
  it("says dates, times and lengths the way people do", () => {
    expect(spokenSummary('Create "Standup" on 2026-10-05 at 09:30 (30 min)', { voice: true })).toBe('Create "Standup" on Monday 5 October at 9:30 AM for 30 minutes')
    expect(spokenSummary('Change "Standup" (2026-10-05 09:30): move to 2026-10-06 11:00', { voice: true })).toBe('Change "Standup" on Monday 5 October at 9:30 AM: move to Tuesday 6 October at 11 AM')
  })
  it("leaves addresses and numbers to the card when spoken, keeps them in the chat", () => {
    const line = 'Reach out to Priya Sharma (priya@acme.example, +919202773152) by email and WhatsApp and say: "Arpit is running late."'
    expect(spokenSummary(line, { voice: true })).toBe('Reach out to Priya Sharma by email and WhatsApp and say: "Arpit is running late."')
    expect(spokenSummary(line, { voice: false })).toContain("priya@acme.example")
    expect(spokenSummary('Email priya@acme.example: "Hi"', { voice: true })).toBe('Email priya: "Hi"')
    // An invite's card: who Google emails, said by name.
    expect(spokenSummary('Create "Sync" on 2026-10-06 at 16:00 (45 min); Google sends invites to priya@x.com with a Meet link', { voice: true })).toBe('Create "Sync" on Tuesday 6 October at 4 PM for 45 minutes; Google sends invites to priya with a Meet link')
  })
})
