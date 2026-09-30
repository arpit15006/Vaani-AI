import { describe, expect, it } from "vitest"
import { findConflicts, findFreeSlots, startsInPast } from "./scheduling"
import type { CalendarEvent } from "@/lib/workspace/types"

const ev = (id: string, start: string, end: string, title = id): CalendarEvent => ({ id, title, start, end })

const week: CalendarEvent[] = [
  ev("standup", "2026-09-28T10:00", "2026-09-28T10:15"),
  ev("review", "2026-09-28T11:00", "2026-09-28T13:00"),
  ev("lunch", "2026-09-28T13:00", "2026-09-28T14:00"),
  ev("offsite", "2026-09-29T00:00", "2026-09-30T00:00", "Company offsite (all day)"),
  ev("dinner", "2026-09-29T19:30", "2026-09-29T21:00", "Dinner with Ananya"),
]

describe("findFreeSlots", () => {
  it("finds gaps between meetings inside working hours", () => {
    const slots = findFreeSlots(week, { fromDate: "2026-09-28", toDate: "2026-09-28", durationMinutes: 30, now: "2026-09-27T20:00", perDay: 5 })
    expect(slots).toEqual([
      { start: "2026-09-28T09:00", end: "2026-09-28T09:30" },
      { start: "2026-09-28T10:15", end: "2026-09-28T10:45" },
      { start: "2026-09-28T14:00", end: "2026-09-28T14:30" },
    ])
  })

  it("skips gaps that are too short and never suggests the past", () => {
    const slots = findFreeSlots(week, { fromDate: "2026-09-28", toDate: "2026-09-28", durationMinutes: 60, now: "2026-09-28T10:05", perDay: 5 })
    // 10:05 rounds up to 10:15 (after standup); 10:15-11:00 is only 45 min, so the first fit is 14:00.
    expect(slots[0]).toEqual({ start: "2026-09-28T14:00", end: "2026-09-28T15:00" })
  })

  it("ignores all-day blocks, respects custom hours, and caps results", () => {
    const slots = findFreeSlots(week, { fromDate: "2026-09-29", toDate: "2026-10-05", durationMinutes: 45, dayStart: "10:00", dayEnd: "18:00", now: "2026-09-27T00:00", max: 3, perDay: 1 })
    expect(slots).toHaveLength(3)
    expect(slots[0]).toEqual({ start: "2026-09-29T10:00", end: "2026-09-29T10:45" })
    expect(slots.map((s) => s.start.slice(0, 10))).toEqual(["2026-09-29", "2026-09-30", "2026-10-01"])
  })
})

describe("findConflicts", () => {
  it("reports overlaps but not touching edges, all-day blocks, or the event being moved", () => {
    expect(findConflicts(week, "2026-09-29T19:00", "2026-09-29T20:00").map((e) => e.title)).toEqual(["Dinner with Ananya"])
    expect(findConflicts(week, "2026-09-28T14:00", "2026-09-28T15:00")).toEqual([]) // starts exactly when lunch ends
    expect(findConflicts(week, "2026-09-29T15:00", "2026-09-29T16:00")).toEqual([]) // only the all-day offsite
    expect(findConflicts(week, "2026-09-28T12:30", "2026-09-28T13:30", "review").map((e) => e.id)).toEqual(["lunch"])
  })
})

describe("startsInPast", () => {
  it("allows a start that just began, not one hours ago", () => {
    expect(startsInPast("2026-09-28T07:00", "2026-09-28T20:30")).toBe(true)
    expect(startsInPast("2026-09-28T20:20", "2026-09-28T20:30")).toBe(false) // within the grace
    expect(startsInPast("2026-09-29T07:00", "2026-09-28T20:30")).toBe(false)
  })
})
