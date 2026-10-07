import { describe, expect, it } from "vitest"
import { tripWhen } from "./result-cards"

describe("ticket card", () => {
  it("shows the time as booked, whatever the browser's time zone", () => {
    expect(tripWhen("2026-10-12T06:00")).toBe("Mon, 12 Oct, 6:00 AM")
    expect(tripWhen("2026-10-20T21:35")).toBe("Tue, 20 Oct, 9:35 PM")
    expect(tripWhen("not a date")).toBe("not a date")
  })
})
