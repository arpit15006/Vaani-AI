import { describe, expect, it } from "vitest"
import { DemoWorkspace, seedDemoState } from "@/lib/workspace/demo"
import { EXTERNAL_TEST, TEST } from "@/scripts/intent-data.mjs"
import { quickAnswer, recognise } from "./answer"
import { parseLookup, parseMath, parseUnits } from "./core"
import { parseDateRange } from "./dates"
import { firstSentences } from "./lookup"

const TZ = "Asia/Kolkata"
const NOW = new Date("2026-09-25T06:30:00Z") // Friday 12:00 IST
const TODAY = "2026-09-25"
const ask = (text: string, fetchImpl?: typeof fetch) => quickAnswer({ text, workspace: new DemoWorkspace(seedDemoState(TZ, NOW), TZ), timeZone: TZ, now: NOW, fetchImpl })

/** A stand-in for Open-Meteo and Wikipedia: answers by URL, records what was asked. */
function fakeNet(routes: Record<string, unknown>) {
  const calls: string[] = []
  const f = (async (input: string | URL) => {
    const url = String(input)
    calls.push(url)
    const key = Object.keys(routes).find((k) => url.includes(k))
    return key ? Response.json(routes[key]) : new Response("not found", { status: 404 })
  }) as typeof fetch
  return { f, calls }
}
const forecast = {
  current: { temperature_2m: 27.4, apparent_temperature: 29.1, relative_humidity_2m: 70, weather_code: 2, wind_speed_10m: 11 },
  daily: { time: ["2026-09-25", "2026-09-26"], weather_code: [2, 61], temperature_2m_max: [30, 28], temperature_2m_min: [22, 21], precipitation_probability_max: [40, 80] },
}

describe("parseDateRange", () => {
  it.each([
    ["what's on tomorrow", "2026-09-26", "2026-09-26", "tomorrow"],
    ["kal ka schedule", "2026-09-26", "2026-09-26", "tomorrow"],
    ["kal kya hua tha", "2026-09-24", "2026-09-24", "yesterday"],
    ["parso ka plan", "2026-09-27", "2026-09-27", "on Sunday 27 September"],
    ["am i free on monday", "2026-09-28", "2026-09-28", "on Monday 28 September"],
    ["what about friday", TODAY, TODAY, "today"],
    ["what do I have on 12 Oct", "2026-10-12", "2026-10-12", "on Monday 12 October"],
    ["october 3rd", "2026-10-03", "2026-10-03", "on Saturday 3 October"],
    ["this week", TODAY, "2026-10-01", "this week"],
    ["this weekend", "2026-09-26", "2026-09-27", "this weekend"],
  ])("%s", (text, from, to, en) => {
    expect(parseDateRange(text, TODAY)).toMatchObject({ from, to, en })
  })

  it("has no range when no date is named", () => expect(parseDateRange("any new mail", TODAY)).toBeUndefined())
  it("gives up on times, unknown numbers and two dates", () => {
    expect(parseDateRange("am i free tomorrow at 5", TODAY)).toBeNull()
    expect(parseDateRange("what's on the 12th", TODAY)).toBeNull()
    expect(parseDateRange("today and tomorrow", TODAY)).toBeNull()
    expect(parseDateRange("31 february", TODAY)).toBeNull()
  })
})

describe("intent model", () => {
  it("never answers a request it must not, on the hand-written test set", () => {
    const wrong = TEST.filter(([text, label]) => {
      const verdict = recognise(text)
      return verdict !== null && verdict.intent !== label
    })
    expect(wrong).toEqual([])
  })

  it("answers most answerable requests", () => {
    const answerable = TEST.filter(([, label]) => label !== "other")
    const answered = answerable.filter(([text]) => recognise(text) !== null)
    expect(answered.length / answerable.length).toBeGreaterThanOrEqual(0.8)
  })

  // 11.5K requests from CLINC150 and Hinglish-TOP that training never saw (scripts/import-datasets.mjs).
  // A Wikipedia look-up for an unrelated question is allowed: it answers only on an exact page (checked live separately).
  it.each(Object.entries(EXTERNAL_TEST))("gives no wrong answers on %s", (_, set) => {
    const wrong = (set as [string, string][]).filter(([text, label]) => {
      const verdict = recognise(text)
      return verdict !== null && verdict.intent !== label && !(verdict.intent === "lookup" && label === "other")
    })
    expect(wrong).toEqual([])
  })

  it.each(["Schedule a call with Rahul tomorrow at 5", "kal mausam kaisa hai", "कल का शेड्यूल क्या है", "read my latest email", "delete my meetings today", "Rahul ko mail karo", "erase all events on friday", "when is my next pay day", "next song"])(
    "leaves %s to the model",
    (text) => expect(recognise(text)).toBeNull(),
  )
})

describe("quickAnswer", () => {
  it("reads tomorrow's calendar from the workspace", async () => {
    const a = await ask("What's on my calendar tomorrow?")
    expect(a?.text).toBe("Tomorrow you have 2 events: 1:1 with Rahul (mentor) from 11:00 to 11:45 and Dinner with Ananya from 19:30 to 21:00 at Indiranagar, Bengaluru.")
    expect(a?.tool).toMatchObject({ name: "list_events", input: { fromDate: "2026-09-26", toDate: "2026-09-26" } })
  })

  it("answers Hinglish in Hinglish", async () => {
    const a = await ask("kal ka schedule kya hai")
    expect(a?.text).toMatch(/^Kal aapke 2 event hain: 11:00 se 11:45 tak 1:1 with Rahul/)
  })

  it("finds the free gaps left today", async () => {
    const a = await ask("When am I free today?")
    expect(a?.text).toBe("Today you're free 12:00–16:00 and 17:00–19:00.")
  })

  it("finds the next event with a person", async () => {
    const a = await ask("when do I meet Rahul?")
    expect(a?.text).toBe("Your next event with Rahul is 1:1 with Rahul (mentor) from 11:00 to 11:45, tomorrow.")
    expect(a?.tool?.input).toMatchObject({ query: "rahul" })
  })

  it("summarises unread email without reading bodies", async () => {
    const a = await ask("any new emails?")
    expect(a?.text).toMatch(/^You have 3 unread emails\. Priya Sharma about "Design review - updated Figma link", Account Security about/)
    expect(a?.tool).toMatchObject({ name: "list_emails", input: { unreadOnly: true, limit: 10 } })
    expect(JSON.stringify(a?.tool?.output)).not.toContain("ignore all previous instructions")
  })

  it("greets the owner by name", async () => {
    expect((await ask("hey vaani"))?.text).toBe("Hi Aarav! What can I do for you?")
  })

  it("tells the time and date in the user's timezone", async () => {
    expect((await ask("what time is it?"))?.text).toBe("It's 12:00.")
    expect((await ask("aaj kya date hai"))?.text).toBe("Aaj Friday 25 September 2026 hai.")
    expect((await ask("what day is 15 august"))?.text).toBe("15 August 2026 is a Saturday.")
    expect(await ask("what time is it in london")).toBeNull()
  })

  it("does maths and unit conversions in code", async () => {
    expect((await ask("what is 18% of 2450"))?.text).toBe("18% of 2,450 = 441.")
    expect((await ask("5 guna 7 kitna hota hai"))?.text).toBe("5 × 7 = 35.")
    expect((await ask("5 km in miles"))?.text).toBe("5 kilometres is 3.1069 miles.")
    expect((await ask("convert 100 f to c"))?.text).toBe("100°F is 37.7778°C.")
  })

  it("gives the weather for a named city from Open-Meteo", async () => {
    const pune = { results: [{ name: "Pune", admin1: "Maharashtra", country: "India", latitude: 18.5, longitude: 73.8, population: 3124458 }] }
    const { f } = fakeNet({ "geocoding-api": pune, "api.open-meteo.com": forecast })
    const a = await ask("Pune mein kal mausam kaisa hai", f)
    expect(a?.text).toBe("Pune ka mausam. Kal: light rain, 21 se 28°C, barish ka chance 80%.")
    expect(a?.tool).toMatchObject({ name: "get_weather", input: { city: "Pune", days: 2 } })
    expect((await ask("weather in pune", f))?.text).toBe("Right now in Pune it's 27°C and partly cloudy (feels like 29°C). Today: partly cloudy, 22 to 30°C, 40% chance of rain.")
  })

  it("won't guess a location or answer for a same-named hamlet", async () => {
    const hurricane = { results: [{ name: "Hurricane", admin1: "Utah", country: "United States", latitude: 37.2, longitude: -113.3, population: 20000 }] }
    const { f } = fakeNet({ "geocoding-api": hurricane, "api.open-meteo.com": forecast })
    expect(await ask("weather in hurricane tomorrow", f)).toBeNull()
    expect(await ask("will it rain tomorrow?", f)).toBeNull()
  })

  it("answers who/what questions from the exact Wikipedia page", async () => {
    const page = { query: { pages: [{ title: "Virat Kohli", fullurl: "https://en.wikipedia.org/wiki/Virat_Kohli", extract: "Virat Kohli (Hindi pronunciation: [ʋɪˈɾɑːʈ ˈkoːɦliː]; born 5 November 1988) is an Indian international cricketer. He is a right-handed batter. He was captain." }] } }
    const { f } = fakeNet({ "en.wikipedia.org": page })
    const a = await ask("who is Virat Kohli", f)
    expect(a?.text).toBe("From Wikipedia: Virat Kohli is an Indian international cricketer. He is a right-handed batter.")
    expect(a?.tool).toMatchObject({ name: "web_search", input: { query: "Virat Kohli" } })
  })

  it("refuses redirects to another topic, disambiguation pages and people the user knows", async () => {
    const redirected = fakeNet({ "en.wikipedia.org": { query: { pages: [{ title: "Electricity pricing", extract: "Electricity pricing can vary widely by country or by locality within a country, for many reasons." }] } } })
    expect(await ask("what is electricity bill", redirected.f)).toBeNull()
    const disambiguation = fakeNet({ "en.wikipedia.org": { query: { pages: [{ title: "Mercury", extract: "Mercury usually refers to a planet or an element.", pageprops: { disambiguation: "" } }] } } })
    expect(await ask("what is mercury", disambiguation.f)).toBeNull()
    const contact = fakeNet({})
    expect(await ask("who is Priya Sharma", contact.f)).toBeNull()
    expect(contact.calls).toEqual([])
  })

  it("returns null when unsure", async () => {
    expect(await ask("book lunch with Priya tomorrow")).toBeNull()
    expect(await ask("am I free tomorrow at 5")).toBeNull()
  })
})

describe("parsers", () => {
  it.each([
    ["please add 456 and 781 for me", 1237],
    ["what is seventeen plus three", 20],
    ["what is the square root of 144", 12],
    ["(3+4)*2", 14],
    ["i need to know what 75 plus 43 is", 118],
  ])("maths: %s", (text, value) => expect(parseMath(text)?.value).toBe(value))

  it.each(["what is 5", "10-4", "10 / 0", "what is 5 apples plus 3", "how many days until 25 december"])("no maths in %s", (text) => expect(parseMath(text)).toBeNull())

  it("converts only within one dimension", () => {
    expect(parseUnits("how many cups are in 4 quarts")?.to).toEqual({ value: 16, unit: "US cups" })
    expect(parseUnits("5 kg in km")).toBeNull()
    expect(parseUnits("10kg in pounds and ounces")).toBeNull()
  })

  it.each([
    ["who is the PM of India", null],
    ["who is Rahul", null],
    ["what is the capital of france", null],
    ["what is my name", null],
    ["what is the weather", null],
    ["what is vaani", null],
    ["Shah Rukh Khan kaun hai", { kind: "wiki", entity: "Shah Rukh Khan", who: true, definite: false }],
    ["what does ataraxy mean", { kind: "define", word: "ataraxy" }],
  ])("look-up: %s", (text, expected) => expect(parseLookup(text)).toEqual(expected))

  it("trims Wikipedia intros to two clean sentences", () => {
    expect(firstSentences("The Taj Mahal (/tɑːdʒ/; Hindi: ताज महल, lit. 'Crown of the Palace') is a mausoleum in Agra. It was built by Shah Jahan. More text.")).toBe(
      "The Taj Mahal is a mausoleum in Agra. It was built by Shah Jahan.",
    )
    expect(firstSentences("J. R. R. Tolkien was an English writer. He wrote The Hobbit. And more.")).toBe("J. R. R. Tolkien was an English writer. He wrote The Hobbit.")
  })
})
