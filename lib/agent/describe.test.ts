import { describe, expect, it } from "vitest"
import { spokenSummary } from "./describe"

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
  })
})
