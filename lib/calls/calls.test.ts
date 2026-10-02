import { describe, expect, it } from "vitest"
import { MockLanguageModelV4 } from "ai/test"
import { seedDemoState } from "@/lib/workspace/demo"
import type { CalendarEvent } from "@/lib/workspace/types"
import { buildCallFacts, relatedTo, ruleCategory, type FactsInput } from "./facts"
import { callNear, nextCall, spokenTime, timeOn, validOverrides, validPerDay } from "./schedule"
import { addDepth, checkScript, templateScript, writeScript } from "./script"

const TZ = "Asia/Kolkata"
const NOW = new Date("2026-09-25T00:00:00Z") // Friday 05:30 in India
const demo = seedDemoState(TZ, NOW)
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6]

const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 5, text: 5, reasoning: undefined } }
function modelReturning(texts: (string | Error)[]) {
  let calls = 0
  const model = new MockLanguageModelV4({
    doGenerate: async () => {
      const t = texts[Math.min(calls++, texts.length - 1)]
      if (t instanceof Error) throw t
      return { content: [{ type: "text" as const, text: t }], finishReason: { unified: "stop" as const, raw: undefined }, usage, warnings: [] }
    },
  })
  return { model, calls: () => calls }
}

function facts(over: Partial<FactsInput> = {}) {
  const unread = demo.inbox.filter((m) => m.unread)
  return buildCallFacts({
    ownerName: demo.owner.name,
    callAt: "2026-09-25T06:00",
    events: demo.events.filter((e) => e.start.startsWith("2026-09-25")),
    unread,
    triage: new Map([
      ["eml_priya", { category: "needs_reply" as const, summary: "Moved the onboarding screens to a new Figma page and wants a look before the review.", hasDraft: true }],
      ["eml_rahul", { category: "needs_reply" as const, summary: "Wants the latest resume before your 1:1 tomorrow.", hasDraft: false }],
      ["eml_injection", { category: "phishing" as const, summary: "Looks like phishing.", hasDraft: false }],
    ]),
    waiting: 1,
    weather: { location: "Bengaluru, Karnataka, India", current: { temperatureC: 24, feelsLikeC: 26, humidity: 80, windKmh: 9, conditions: "light rain" }, daily: [{ date: "2026-09-25", minC: 20, maxC: 28, rainChance: 80, conditions: "light rain" }] },
    ...over,
  })
}

const ev = (id: string, title: string, start: string, end: string, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({ id, title, start: `2026-09-25T${start}`, end: `2026-09-25T${end}`, ...extra })

describe("schedule", () => {
  it("prepares from 15 minutes before and stops caring 30 minutes after", () => {
    const t = { time: "06:00", days: EVERY_DAY }
    expect(callNear(t, "2026-09-25T05:44")).toBeNull()
    expect(callNear(t, "2026-09-25T05:45")).toEqual({ date: "2026-09-25", callAt: "2026-09-25T06:00", minutesToCall: 15 })
    expect(callNear(t, "2026-09-25T06:03")?.minutesToCall).toBe(-3)
    expect(callNear(t, "2026-09-25T06:30")).toBeNull()
  })

  it("prepares a call just after midnight the evening before", () => {
    expect(callNear({ time: "00:05", days: EVERY_DAY }, "2026-09-24T23:52")).toEqual({ date: "2026-09-25", callAt: "2026-09-25T00:05", minutesToCall: 13 })
  })

  it("only on the chosen days", () => {
    const weekdays = { time: "06:00", days: [1, 2, 3, 4, 5] }
    expect(callNear(weekdays, "2026-09-26T05:55")).toBeNull() // Saturday
    expect(nextCall(weekdays, "2026-09-26T07:00")).toBe("2026-09-28T06:00") // Monday
  })

  it("says times the way people do", () => {
    expect(["06:00", "10:30", "12:00", "00:15", "16:05"].map(spokenTime)).toEqual(["6 AM", "10:30 AM", "12 PM", "12:15 AM", "4:05 PM"])
  })
})

describe("facts", () => {
  it("links an email to the meeting it's for and puts it first", () => {
    const f = facts()
    expect(relatedTo(demo.inbox.find((m) => m.id === "eml_priya")!, demo.events.find((e) => e.id === "evt_design")!)).toBe(true)
    expect(f.attention[0]).toMatchObject({ kind: "meeting_email" })
    expect(f.attention[0].detail).toContain("Design review with Priya at 4 PM")
    expect(f.attention.map((a) => a.kind)).toContain("phishing")
    expect(f.counts).toMatchObject({ unread: 3, needsReply: 2, phishing: 1 })
  })

  it("finds free blocks of an hour or more from 9 to 7", () => {
    expect(facts().freeBlocks).toEqual([
      { from: "9 AM", to: "10 AM" },
      { from: "10:15 AM", to: "4 PM" },
      { from: "5 PM", to: "7 PM" },
    ])
  })

  it("flags overlapping meetings and back-to-back runs", () => {
    const clash = facts({ events: [ev("a", "Budget review", "10:00", "11:00"), ev("b", "Hiring sync", "10:30", "11:30")], unread: [], waiting: 0 })
    expect(clash.attention[0]).toMatchObject({ kind: "clash", detail: "Budget review and Hiring sync overlap at 10:30 AM." })
    const run = facts({ events: [ev("a", "One", "14:00", "15:00"), ev("b", "Two", "15:05", "16:00"), ev("c", "Three", "16:00", "17:00")], unread: [], waiting: 0 })
    expect(run.attention.find((a) => a.kind === "back_to_back")?.detail).toBe("From 2 PM to 5 PM you're back to back with no break.")
  })
})

describe("script", () => {
  it.each([
    ["a full day", () => facts()],
    ["an empty day", () => facts({ events: [], unread: [], waiting: 0, weather: null })],
    ["a clash", () => facts({ events: [ev("a", "Budget review", "10:00", "11:00"), ev("b", "Hiring sync", "10:30", "11:30")] })],
  ])("the template passes its own checker: %s", (_, make) => {
    const f = make()
    const sections = templateScript(f)
    expect(checkScript(sections, f)).toEqual([])
    expect(sections[0].text).toMatch(/^Good morning, Aarav\. It's Friday 25 September/)
  })

  it("puts what needs attention before the day", () => {
    const text = templateScript(facts())
      .map((s) => s.id)
      .join()
    expect(text).toBe("hello,attention,today,inbox,weather,close")
  })

  it("catches invented times, names, numbers, lists and claims", () => {
    const f = facts()
    const base = templateScript(f)
    const withText = (id: string, text: string) => base.map((s) => (s.id === id ? { ...s, text } : s))
    expect(checkScript(withText("today", "You have a call with Rohan at 5:30 PM today and plenty of time."), f).join(" ")).toMatch(/5:30 PM.*Rohan|Rohan.*5:30 PM/)
    expect(checkScript(withText("inbox", "You have 7 unread emails waiting for you this morning."), f).join(" ")).toContain("The number 7")
    expect(checkScript(withText("inbox", "- Priya Sharma: the Figma link\n- Rahul Verma: resume"), f).join(" ")).toContain("Plain spoken sentences")
    expect(checkScript(withText("close", "I've sent Priya a reply already. Have a great day, Aarav."), f).join(" ")).toContain("Don't claim")
    expect(checkScript(base.filter((s) => s.id !== "attention"), f).join(" ")).toContain("Sections must be")
  })
})

describe("writeScript", () => {
  const f = facts()
  const good = JSON.stringify({ sections: templateScript(f).map(({ id, text }) => ({ id, text })) })
  const invented = JSON.stringify({ sections: templateScript(f).map(({ id, text }) => ({ id, text: id === "today" ? `${text} Also dinner with Rohan at 9 PM.` : text })) })

  it("uses the model's script when it checks out", async () => {
    const { model, calls } = modelReturning([good])
    expect(await writeScript(model, f)).toMatchObject({ by: "model", problems: [] })
    expect(calls()).toBe(1)
  })

  it("retries once with the problems, then falls back to the template", async () => {
    const { model, calls } = modelReturning([invented, invented])
    const r = await writeScript(model, f)
    expect(r.by).toBe("template")
    expect(r.problems.join(" ")).toContain("Rohan")
    expect(calls()).toBe(2)
    expect(r.sections).toEqual(templateScript(f))
  })

  it("recovers on the retry", async () => {
    expect((await writeScript(modelReturning([invented, good]).model, f)).by).toBe("model")
  })

  it("never throws when the model does", async () => {
    expect((await writeScript(modelReturning([new Error("503 overloaded")]).model, f)).by).toBe("template")
    expect((await writeScript(null, f)).by).toBe("template")
  })
})

describe("per-day times and one-off dates", () => {
  const t = { time: "06:00", days: [1, 2, 3, 4, 5, 6], perDay: { "6": "08:30" }, overrides: { "2026-09-27": "07:15", "2026-09-29": "05:30" } }

  it("uses the day's own time, a one-off date, or nothing", () => {
    expect(timeOn(t, "2026-09-25")).toBe("06:00") // Friday
    expect(timeOn(t, "2026-09-26")).toBe("08:30") // Saturday
    expect(timeOn(t, "2026-09-27")).toBe("07:15") // Sunday is off, but the one-off rings
    expect(timeOn(t, "2026-10-04")).toBeNull() // an ordinary Sunday
    expect(timeOn(t, "2026-09-29")).toBe("05:30")
  })

  it("prepares and rings at the per-day time", () => {
    expect(callNear(t, "2026-09-26T06:00")).toBeNull()
    expect(callNear(t, "2026-09-26T08:20")).toMatchObject({ callAt: "2026-09-26T08:30", minutesToCall: 10 })
    expect(nextCall(t, "2026-09-26T07:00")).toBe("2026-09-26T08:30")
    expect(nextCall(t, "2026-09-26T09:00")).toBe("2026-09-27T07:15")
  })

  it("validates what the phone sends", () => {
    expect(validPerDay({ "6": "08:30", "1": "06:00" }, "06:00")).toEqual({ "6": "08:30" })
    expect(validPerDay({ "7": "08:30" }, "06:00")).toBeNull()
    expect(validPerDay({ "1": "8:30" }, "06:00")).toBeNull()
    expect(validOverrides({ "2026-09-24": "05:00", "2026-09-26": "05:30" }, "2026-09-25T10:00")).toEqual({ "2026-09-26": "05:30" })
    expect(validOverrides({ tomorrow: "05:30" }, "2026-09-25T10:00")).toBeNull()
    expect(validOverrides({ "2026-02-30": "05:30" }, "2026-01-25T10:00")).toBeNull()
    // Today, but already gone: it would silently replace today's later call.
    expect(validOverrides({ "2026-09-25": "07:00", "2026-09-25x": "x" }, "2026-09-25T10:00")).toBeNull()
    expect(validOverrides({ "2026-09-25": "07:00" }, "2026-09-25T10:00")).toEqual({})
    expect(validOverrides({ "2026-09-25": "11:00" }, "2026-09-25T10:00")).toEqual({ "2026-09-25": "11:00" })
  })
})

describe("quick and detailed versions", () => {
  it("builds a short line and a fuller account from the facts alone", () => {
    const f = facts()
    const sections = addDepth(templateScript(f), f)
    const byId = Object.fromEntries(sections.map((s) => [s.id, s]))
    expect(byId.today.quick).toMatch(/^(One meeting|\d+ meetings) today, the first at /)
    expect(byId.today.more).toContain("Here's the full day.")
    expect(byId.inbox.quick).toMatch(/unread email/)
    expect(byId.inbox.more).toContain("Priya")
    expect(byId.inbox.more).not.toMatch(/phishing|verify your account/i)
    expect(byId.weather.quick).toBe("Light rain, 20 to 28 degrees, so take an umbrella.")
    expect(byId.hello.quick).toBeUndefined()
    // Everything the quick and detailed versions add passes the same checker as the script.
    const withMore = sections.map((s) => ({ ...s, text: [s.text, s.more].filter(Boolean).join(" ") }))
    expect(checkScript(withMore, f).filter((p) => !/words in total|too long/.test(p))).toEqual([])
  })
})

describe("facts from messy real data", () => {
  const base = (over: Partial<FactsInput>) => buildCallFacts({ ownerName: "Arpit Patel", callAt: "2026-09-25T06:00", events: [], unread: [], triage: new Map(), waiting: 0, ...over })
  const ev = (id: string, title: string, start: string, end: string, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({ id, title, start, end, ...extra })
  const mail = (id: string, from: string, subject: string) => ({ id, from, to: "me@x.com", subject, body: "", receivedAt: "2026-09-25T05:00", unread: true })

  it("mail the model hasn't sorted yet is sorted by the code's rules, never read out as plain news", () => {
    const withBody = (id: string, from: string, subject: string, body: string) => ({ ...mail(id, from, subject), body })
    const phish = withBody("p", "Security <alerts@secure-bank-verify.co>", "Action required: verify your account", "Your password expires today. Verify your account here.")
    const promo = withBody("n", "Myntra <newsletter@myntra.com>", "Big Fashion Days are here", "Up to 70% off. Unsubscribe from these emails.")
    const real = withBody("r", "Priya Sharma <priya@acme.example>", "Notes from today", "Here are the notes. Let me know what you think.")
    const reset = withBody("a", "Apple <no_reply@email.apple.com>", "Reset your Apple ID password", "Action required: reset your password.")
    expect(ruleCategory(phish)).toBe("phishing")
    expect(ruleCategory(promo)).toBe("newsletter")
    expect(ruleCategory(real)).toBe("fyi")
    expect(ruleCategory(reset)).toBe("fyi")
    // A person who happens to write "unsubscribe" isn't a newsletter.
    expect(ruleCategory(withBody("x", "Rahul <rahul@acme.example>", "Mailing list", "How do I unsubscribe from the team list?"))).toBe("fyi")
    const f = base({ unread: [phish, promo, real] })
    expect(f.emails.map((e) => [e.id, e.category])).toEqual([["r", "fyi"], ["p", "phishing"]])
    // The model's own sorting still wins when it exists.
    const sorted = base({ unread: [promo], triage: new Map([["n", { category: "needs_reply" as const, summary: "Asks for a size.", hasDraft: false }]]) })
    expect(sorted.emails.map((e) => e.category)).toEqual(["needs_reply"])
  })

  it("never calls the day clear when the calendar or inbox couldn't be read", () => {
    const f = base({ calendarOk: false, inboxOk: false })
    const script = templateScript(f)
    const text = script.map((s) => s.text).join(" ")
    expect(text).toMatch(/couldn't reach your calendar/)
    expect(text).toMatch(/couldn't reach your inbox/)
    expect(text).not.toMatch(/clear/)
    const saysClear = script.map((s) => (s.id === "today" ? { ...s, text: "Your calendar is clear today." } : s))
    expect(checkScript(saysClear, f)).toContain("The calendar couldn't be read: say so, don't call the day clear.")
  })

  it("says meeting links as the service, and never reads a URL", () => {
    const f = base({ events: [ev("a", "Standup", "2026-09-25T10:00", "2026-09-25T10:15", { location: "https://zoom.us/j/881234" }), ev("b", "1:1", "2026-09-25T11:00", "2026-09-25T11:30", { location: "https://example.com/room" })] })
    expect(f.events.map((e) => e.location)).toEqual(["Zoom", undefined])
    expect(templateScript(f).map((s) => s.text).join(" ")).not.toMatch(/https?:|\.com/)
  })

  it("treats events spanning days as all-day, not as today's meetings", () => {
    const f = base({ events: [ev("d", "Deploy", "2026-09-24T23:00", "2026-09-25T01:00"), ev("c", "Conference", "2026-09-24T09:00", "2026-09-26T17:00"), ev("s", "Standup", "2026-09-25T10:00", "2026-09-25T10:15")] })
    expect(f.events.map((e) => e.title)).toEqual(["Standup"])
    expect(f.allDay).toEqual(["Deploy", "Conference"])
    expect(f.attention.some((a) => a.kind === "clash")).toBe(false)
  })

  it("doesn't tie every email from a non-Latin or generic sender to a meeting", () => {
    const f = base({
      events: [ev("r", "Review the budget", "2026-09-25T10:00", "2026-09-25T11:00", { attendees: ["sriram@co.com"] })],
      unread: [mail("1", "प्रिया <priya@co.com>", "Hello"), mail("2", "The Hindu <news@thehindu.com>", "Morning digest"), mail("3", "Ram <ram@co.com>", "Lunch?")],
    })
    expect(f.emails.every((m) => !m.relatedEvent)).toBe(true)
  })

  it("says 'at least' when there's more unread mail than was fetched", () => {
    const unread = Array.from({ length: 10 }, (_, i) => mail(`m${i}`, `Person ${i} <p${i}@x.com>`, `Subject ${i}`))
    const f = base({ unread, unreadCapped: true })
    expect(templateScript(f).find((s) => s.id === "inbox")!.text).toMatch(/^You have at least 10 unread emails/)
  })

  it("says 'and 2 more', and accepts below-zero temperatures", () => {
    const events = Array.from({ length: 8 }, (_, i) => ev(`e${i}`, `Meeting ${i}`, `2026-09-25T${String(8 + i).padStart(2, "0")}:00`, `2026-09-25T${String(8 + i).padStart(2, "0")}:30`))
    const f = base({ events, weather: { location: "Oslo, Norway", current: { temperatureC: -3, feelsLikeC: -6, humidity: 70, windKmh: 10, conditions: "snow" }, daily: [{ date: "2026-09-25", minC: -3, maxC: 2, rainChance: 10, conditions: "snow" }] } })
    const script = templateScript(f)
    expect(script.find((s) => s.id === "today")!.text).toMatch(/And 2 more after that/)
    const withWeather = script.map((s) => (s.id === "weather" ? { ...s, text: "In Oslo, snow today, -3 to 2 degrees Celsius." } : s))
    expect(checkScript(withWeather, f).filter((p) => !/words in total/.test(p))).toEqual([])
  })

  it("never mentions newsletters, not even as a count", () => {
    const f = base({
      unread: [mail("n1", "Morning Brew <crew@morningbrew.com>", "Today's digest"), mail("p1", "Priya <priya@co.com>", "Onboarding screens")],
      triage: new Map([
        ["n1", { category: "newsletter" as const, summary: "The daily digest.", hasDraft: false }],
        ["p1", { category: "needs_reply" as const, summary: "Wants a look before the review.", hasDraft: false }],
      ]),
    })
    expect(f.emails.map((m) => m.id)).toEqual(["p1"])
    expect(f.counts.unread).toBe(1)
    const said = addDepth(templateScript(f), f).map((s) => [s.text, s.quick, s.more].filter(Boolean).join(" ")).join(" ")
    expect(said).not.toMatch(/newsletter|Morning Brew|digest/i)
  })

  it("with nothing unread, recaps the latest mail instead of just 'clear'", () => {
    const f = base({ recent: [{ ...mail("r1", "Priya Sharma <priya@co.com>", "Onboarding screens"), receivedAt: "2026-09-24T17:00" }, { ...mail("r2", "Rahul <rahul@co.com>", "Your resume"), receivedAt: "2026-09-22T09:00" }] })
    expect(f.recap.map((r) => r.when)).toEqual(["yesterday", "on Tuesday"])
    const inbox = templateScript(f).find((s) => s.id === "inbox")!.text
    expect(inbox).toMatch(/^Nothing new in your inbox\. The latest were Priya Sharma about Onboarding screens, yesterday and Rahul about Your resume, on Tuesday\./)
    expect(checkScript(templateScript(f), f).filter((p) => !/words in total/.test(p))).toEqual([])
  })

  it("uses no forecast rather than another day's", () => {
    const f = base({ weather: { location: "Pune", current: { temperatureC: 24, feelsLikeC: 24, humidity: 60, windKmh: 5, conditions: "clear" }, daily: [{ date: "2026-09-24", minC: 20, maxC: 30, rainChance: 0, conditions: "clear" }] } })
    expect(f.weather).toBeUndefined()
  })

  it("calls it the next meeting once some are over", () => {
    const f = base({ callAt: "2026-09-25T12:00", events: [ev("a", "Standup", "2026-09-25T10:00", "2026-09-25T10:15"), ev("b", "Lunch with Kabir", "2026-09-25T12:30", "2026-09-25T13:30")] })
    expect(f.earlier).toBe(1)
    expect(f.attention.find((a) => a.kind === "soon")!.detail).toBe("Your next meeting, Lunch with Kabir, starts at 12:30 PM.")
    expect(templateScript(f).find((s) => s.id === "today")!.text).toMatch(/^You have one more meeting today/)
  })
})
