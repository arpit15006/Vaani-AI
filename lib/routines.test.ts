import { describe, expect, it } from "vitest"
import { describeSchedule, nextRunAt } from "./routines"

const TZ = "Asia/Kolkata"
// Friday 25 Sept 2026, 16:00 IST
const FRI_4PM = new Date("2026-09-25T10:30:00Z")

describe("nextRunAt", () => {
  it("runs later today when the time hasn't passed", () => {
    expect(nextRunAt({ days: ["fri"], time: "17:00" }, TZ, FRI_4PM).toISOString()).toBe("2026-09-25T11:30:00.000Z")
  })
  it("waits a week when today's time has passed", () => {
    expect(nextRunAt({ days: ["fri"], time: "09:00" }, TZ, FRI_4PM).toISOString()).toBe("2026-10-02T03:30:00.000Z")
  })
  it("daily and weekday schedules", () => {
    expect(nextRunAt({ days: [], time: "08:00" }, TZ, FRI_4PM).toISOString()).toBe("2026-09-26T02:30:00.000Z") // Saturday 08:00
    expect(nextRunAt({ days: ["mon", "tue", "wed", "thu", "fri"], time: "08:00" }, TZ, FRI_4PM).toISOString()).toBe("2026-09-28T02:30:00.000Z") // Monday
  })
  it("never returns the same instant twice (the cron claims by moving nextRunAt past now)", () => {
    const first = nextRunAt({ days: ["fri"], time: "17:00" }, TZ, FRI_4PM)
    expect(nextRunAt({ days: ["fri"], time: "17:00" }, TZ, first).toISOString()).toBe("2026-10-02T11:30:00.000Z")
  })
  it("respects the user's timezone", () => {
    expect(nextRunAt({ days: [], time: "08:00" }, "America/New_York", FRI_4PM).toISOString()).toBe("2026-09-25T12:00:00.000Z") // 08:00 EDT same day
  })
})

describe("describeSchedule", () => {
  it("reads naturally", () => {
    expect(describeSchedule({ days: [], time: "08:00" })).toBe("Every day at 08:00")
    expect(describeSchedule({ days: ["mon", "tue", "wed", "thu", "fri"], time: "09:30" })).toBe("Weekdays at 09:30")
    expect(describeSchedule({ days: ["fri"], time: "17:00" })).toBe("Every Friday at 17:00")
  })
})
