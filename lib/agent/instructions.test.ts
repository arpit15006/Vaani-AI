import { describe, expect, it } from "vitest"
import { contextNote, upcomingDays } from "./instructions"

describe("upcomingDays", () => {
  it("lists the next seven dates with weekday names, in the user's timezone", () => {
    // Saturday 26 Sept 2026, 19:00 IST
    const now = new Date("2026-09-26T13:30:00Z")
    expect(upcomingDays("Asia/Kolkata", now)).toBe("Sun 2026-09-27, Mon 2026-09-28, Tue 2026-09-29, Wed 2026-09-30, Thu 2026-10-01, Fri 2026-10-02, Sat 2026-10-03")
    // 16:00Z is already Sunday 01:00 in Tokyo, but still Saturday in India.
    const late = new Date("2026-09-26T16:00:00Z")
    expect(upcomingDays("Asia/Tokyo", late).startsWith("Mon 2026-09-28")).toBe(true)
    expect(upcomingDays("Asia/Kolkata", late).startsWith("Sun 2026-09-27")).toBe(true)
  })

  it("is part of the context note", () => {
    expect(contextNote({ timeZone: "Asia/Kolkata", ownerName: "A", ownerEmail: "a@x", demo: true }, new Date("2026-09-26T13:30:00Z"))).toContain("Next 7 days: Sun 2026-09-27, Mon 2026-09-28")
  })
})

describe("contextNote after midnight", () => {
  it('warns that "tomorrow" may mean later today', () => {
    const opts = { timeZone: "Asia/Kolkata", ownerName: "A", ownerEmail: "a@x", demo: true }
    // 00:30 IST on 27 Sept
    expect(contextNote(opts, new Date("2026-09-26T19:00:00Z"))).toContain('"tomorrow"/"kal" may mean later today (2026-09-27)')
    // 19:00 IST: no note
    expect(contextNote(opts, new Date("2026-09-26T13:30:00Z"))).not.toContain("after midnight")
  })
})
