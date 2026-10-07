import { describe, expect, it } from "vitest"
import { DemoWorkspace, seedDemoState } from "@/lib/workspace/demo"
import { isPhysicalPlace, placesToGo } from "./commute"

describe("places to go", () => {
  it("a real address, not a link or a video call", () => {
    for (const l of ["Indiranagar, Bengaluru", "Cafe Coffee Day, MG Road", "WeWork Galaxy, Residency Rd"]) expect(isPhysicalPlace(l), l).toBe(true)
    for (const l of ["Google Meet", "https://zoom.us/j/123", "meet.google.com/abc-defg-hij", "Zoom", "Online", "Phone call", "", "  ", "TBD", undefined]) expect(isPhysicalPlace(l), String(l)).toBe(false)
  })

  it("the next meetings at an address, up to noon tomorrow; Meet calls left out", async () => {
    const TZ = "Asia/Kolkata"
    const base = new Date("2026-10-01T09:00:00+05:30")
    const ws = new DemoWorkspace(seedDemoState(TZ, base), TZ)
    // Today: the standup and the design review are on Google Meet; dinner is tomorrow evening.
    expect(await placesToGo(ws, TZ, base)).toEqual([])
    expect(await placesToGo(ws, TZ, new Date("2026-10-02T09:00:00+05:30"))).toEqual([{ id: "evt_dinner", title: "Dinner with Ananya", start: "2026-10-02T19:30", location: "Indiranagar, Bengaluru" }])
    expect(await placesToGo(ws, TZ, new Date("2026-10-02T19:31:00+05:30"))).toEqual([])
  })
})
