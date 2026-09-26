import { describe, expect, it } from "vitest"
import { buildBriefing, dueForReminder } from "./briefing"
import { addMinutes } from "./time"
import { seedDemoState } from "./workspace/demo"

const NOW = new Date("2026-09-25T03:00:00Z") // 08:30 IST
const demo = seedDemoState("Asia/Kolkata", NOW)
const today = demo.events.filter((e) => e.start.startsWith("2026-09-25"))
const unread = demo.inbox.filter((m) => m.unread)
const weather = { location: "Bengaluru, Karnataka, India", days: ["Fri 25 Sept: light showers, 20-27°C, 85% chance of rain", "Sat 26 Sept: clear sky, 19-29°C, 5% chance of rain"] }

describe("buildBriefing", () => {
  it("summarises the day from real data, flags phishing, suggests an umbrella", () => {
    const b = buildBriefing({ name: "Aarav Sharma", now: "2026-09-25T08:30", events: today, weather, unread, lang: "en" })
    expect(b.title).toBe("Good morning, Aarav!")
    expect(b.lines).toEqual([
      "You have 2 events left today. Next: Daily standup at 10:00.",
      "Bengaluru: light showers, 20-27°C, 85% chance of rain, so take an umbrella.",
      "3 unread emails, including Priya Sharma and Rahul Verma. One looks like phishing, so be careful.",
    ])
    expect(b.speech.startsWith("Good morning, Aarav! You have 2 events")).toBe(true)
  })

  it("speaks Hinglish, and handles an empty day and inbox", () => {
    const b = buildBriefing({ name: "Aarav", now: "2026-09-25T18:00", events: today, weather: null, unread: [], lang: "hi" })
    expect(b.title).toBe("Good evening, Aarav!")
    expect(b.lines).toEqual(["Aaj ka calendar baaki din ke liye khaali hai.", "Inbox mein koi naya email nahi hai."])
  })
})

describe("dueForReminder", () => {
  it("picks events starting within the window, once they're upcoming", () => {
    expect(dueForReminder(today, "2026-09-25T09:50", 15, addMinutes).map((e) => e.title)).toEqual(["Daily standup"])
    expect(dueForReminder(today, "2026-09-25T10:00", 15, addMinutes)).toEqual([]) // already started
    expect(dueForReminder(today, "2026-09-25T09:00", 15, addMinutes)).toEqual([]) // too early
  })
})
