import { describe, expect, it } from "vitest"
import { localToInstant, nowLocal } from "./time"

describe("localToInstant", () => {
  it("converts wall-clock time in a timezone to UTC", () => {
    expect(localToInstant("2026-09-27T18:00", "Asia/Kolkata").toISOString()).toBe("2026-09-27T12:30:00.000Z")
    expect(localToInstant("2026-09-27T18:00", "UTC").toISOString()).toBe("2026-09-27T18:00:00.000Z")
  })

  it("handles daylight saving on both sides of the switch", () => {
    // New York: EDT (-4) until 1 Nov 2026, EST (-5) after.
    expect(localToInstant("2026-10-30T09:00", "America/New_York").toISOString()).toBe("2026-10-30T13:00:00.000Z")
    expect(localToInstant("2026-11-02T09:00", "America/New_York").toISOString()).toBe("2026-11-02T14:00:00.000Z")
  })

  it("round-trips with nowLocal", () => {
    const t = localToInstant("2026-03-15T07:45", "Europe/London")
    expect(nowLocal("Europe/London", t)).toBe("2026-03-15T07:45")
  })
})
