import { describe, expect, it } from "vitest"
import { selectToolsForText } from "@/lib/agent/router"
import type { CalendarEvent } from "@/lib/workspace/types"
import { planWeek } from "./week"

const ev = (start: string, end: string, title = "Meeting"): CalendarEvent => ({ id: `${start}`, title, start, end })
// Thursday 1 October 2026, 9 am.
const base = { from: "2026-10-01", now: "2026-10-01T09:00", trips: [], birthdays: [] }

describe("the week ahead", () => {
  it("each day: meetings, hours, free hours; a crowded day flagged", () => {
    const crowded = Array.from({ length: 6 }, (_, i) => ev(`2026-10-02T${String(9 + i).padStart(2, "0")}:00`, `2026-10-02T${String(10 + i).padStart(2, "0")}:00`))
    const w = planWeek({ ...base, events: [ev("2026-10-01T10:00", "2026-10-01T11:30"), ...crowded], due: [] })
    expect(w.days.map((d) => d.day)).toEqual(["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"])
    expect(w.days[0]).toMatchObject({ meetings: 1, meetingHours: 1.5, crowded: false })
    expect(w.days[1]).toMatchObject({ meetings: 6, meetingHours: 6, crowded: true })
    expect(w.notes[0]).toBe("Fri is crowded (6 meetings, 6 hours): worth moving something?")
  })

  it("prep time before each of the user's deadlines, on a free day before it, never double-booked", () => {
    const w = planWeek({ ...base, events: [], due: [{ what: "Send the deck", due: "2026-10-05", who: "me" }, { what: "Report", due: "2026-10-05", who: "me" }, { what: "Their thing", due: "2026-10-03", who: "them" }] })
    expect(w.suggestions.map((s) => s.block)).toEqual([
      { title: "Prep: Send the deck", date: "2026-10-04", startTime: "09:00", durationMinutes: 60 },
      { title: "Prep: Report", date: "2026-10-04", startTime: "10:00", durationMinutes: 60 },
    ])
    expect(w.suggestions[0].why).toBe('Time to do "Send the deck" before it\'s due Mon')
    expect(w.days.find((d) => d.date === "2026-10-03")!.due).toEqual(["Them: Their thing"])
  })

  it("is routed", () => {
    for (const text of ["Plan my week", "How's my week looking?", "Shall we plan your week? yes"]) expect(selectToolsForText(text, ["list_events", "plan_week", "propose_changes"]), text).toContain("plan_week")
  })
})
