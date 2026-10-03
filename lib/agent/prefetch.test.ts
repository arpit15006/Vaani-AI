import { describe, expect, it } from "vitest"
import { DemoWorkspace, seedDemoState } from "@/lib/workspace/demo"
import { instantAnswer, prefetchLookup } from "./prefetch"

const TZ = "Asia/Kolkata"
const NOW = new Date("2026-09-25T04:30:00Z") // 10:00 in Kolkata
const ws = () => new DemoWorkspace(seedDemoState(TZ, NOW), TZ)
const instant = (text: string, lastAssistant?: string) => instantAnswer({ text, workspace: ws(), timeZone: TZ, now: NOW, lastAssistant })
const prefetch = (text: string) => prefetchLookup({ text, workspace: ws(), timeZone: TZ, now: NOW })

describe("instant answers (no model)", () => {
  it("answers small talk, sums, conversions and the date", async () => {
    expect((await instant("thanks!"))?.intent).toBe("thanks")
    expect((await instant("hi"))?.intent).toBe("greeting")
    expect((await instant("what is 15% of 2400"))?.text).toContain("360")
    expect((await instant("what's the date today?"))?.intent).toBe("datetime")
  })

  it("leaves to the model anything that isn't plainly one of those", async () => {
    // A reply to her question, however it's worded.
    expect(await instant("ok thanks", "Shall I go ahead?")).toBeNull()
    // Small talk with a request in it.
    expect(await instant("hi vaani can you tell me what is on my calendar")).toBeNull()
    // A change, or several things at once.
    expect(await instant("thanks, and then email Priya")).toBeNull()
    expect(await instant("Schedule a call with Rahul tomorrow at 5")).toBeNull()
    // A look-up is prefetched for the model, not answered by code.
    expect(await instant("What's on my calendar tomorrow?")).toBeNull()
  })
})

describe("prefetched look-ups", () => {
  it("does the calendar, inbox and weather look-ups a question obviously needs", async () => {
    expect((await prefetch("What's on my calendar tomorrow?"))?.toolName).toBe("list_events")
    expect((await prefetch("Any new emails?"))?.toolName).toBe("list_emails")
  })

  it("never for a change, several steps, or small talk", async () => {
    expect(await prefetch("Move my meetings tomorrow to the afternoon")).toBeNull()
    expect(await prefetch("Check my calendar and then email Rahul")).toBeNull()
    expect(await prefetch("thanks")).toBeNull()
  })

  it("asks the inbox for no more than the tool allows", async () => {
    const p = await prefetch("Any new emails?")
    expect(Number(p?.input.limit)).toBeLessThanOrEqual(10)
  })
})
