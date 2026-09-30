import { describe, expect, it } from "vitest"
import { DemoWorkspace, seedDemoState } from "@/lib/workspace/demo"
import { EXTERNAL_TEST, TEST } from "@/scripts/intent-data.mjs"
import { quickAnswer, recognise } from "./answer"
import type { CalendarEvent, Email, Workspace } from "@/lib/workspace/types"
import { fmt, parseLookup, parseMath, parseUnits, placeIn } from "./core"
import { parseDateRange } from "./dates"
import { firstSentences } from "./lookup"

const TZ = "Asia/Kolkata"
const NOW = new Date("2026-09-25T06:30:00Z") // Friday 12:00 IST
const TODAY = "2026-09-25"
const ask = (text: string, fetchImpl?: typeof fetch) => quickAnswer({ text, workspace: new DemoWorkspace(seedDemoState(TZ, NOW), TZ), timeZone: TZ, now: NOW, fetchImpl })
/** `ask` at another moment, or with changes to the demo workspace. */
function askWith(text: string, opts: { now?: Date; fetchImpl?: typeof fetch; events?: CalendarEvent[]; inbox?: Email[]; tweak?: (w: Workspace) => void } = {}) {
  const now = opts.now ?? NOW
  const state = seedDemoState(TZ, now)
  if (opts.events) state.events.push(...opts.events)
  if (opts.inbox) state.inbox = opts.inbox
  const workspace = new DemoWorkspace(state, TZ)
  opts.tweak?.(workspace)
  return quickAnswer({ text, workspace, timeZone: TZ, now, fetchImpl: opts.fetchImpl })
}
const unread = (n: number): Email[] =>
  Array.from({ length: n }, (_, i) => ({ id: `eml_${i}`, from: `Sender ${i} <s${i}@x.example>`, to: "aarav@vaani.example", subject: `Note ${i}`, body: "Hi", receivedAt: "2026-09-25T08:00", unread: true }))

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
    ["next friday", "2026-10-02", "2026-10-02", "on Friday 2 October"],
    ["agle shukravar ka plan", "2026-10-02", "2026-10-02", "on Friday 2 October"],
    ["next monday", "2026-09-28", "2026-09-28", "on Monday 28 September"],
    ["what day was 5 january", "2026-01-05", "2026-01-05", "on Monday 5 January"],
    ["meetings on 5 january", "2027-01-05", "2027-01-05", "on Tuesday 5 January 2027"],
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

  it.each(["what did I have last friday", "last week", "the previous weekend", "my meetings over the past week", "pichle hafte ki meetings", "rest of the week", "next weekend", "next month", "agle mahine", "am i free on weekends", "the next few days", "the coming week"])(
    "gives up on periods it doesn't count: %s",
    (text) => expect(parseDateRange(text, TODAY)).toBeNull(),
  )
  it("keeps \"day of the week\" a date question", () => expect(parseDateRange("what day of the week is it", TODAY)).toBeUndefined())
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
    expect(a?.tool).toMatchObject({ name: "list_emails", input: { unreadOnly: true, limit: 11 } })
    expect(JSON.stringify(a?.tool?.output)).not.toContain("ignore all previous instructions")
  })

  it("greets the owner by name", async () => {
    expect((await ask("hey vaani"))?.text).toBe("Hi Aarav! What can I do for you?")
  })

  it("tells the time and date in the user's timezone", async () => {
    expect((await ask("what time is it?"))?.text).toBe("It's 12:00.")
    expect((await ask("aaj kya date hai"))?.text).toBe("Aaj Friday 25 September 2026 hai.")
    expect((await ask("what day is 15 august"))?.text).toBe("15 August 2026 was a Saturday.")
    expect((await ask("what day is 2 october"))?.text).toBe("2 October 2026 is a Friday.")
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
    expect(a?.text).toBe("Pune, Maharashtra, India ka mausam. Kal: light rain, 21 se 28°C, barish ka chance 80%.")
    expect(a?.tool).toMatchObject({ name: "get_weather", input: { city: "Pune", days: 3 } })
    expect((await ask("weather in pune", f))?.text).toBe("Right now in Pune, Maharashtra, India it's 27°C and partly cloudy (feels like 29°C). Today: partly cloudy, 22 to 30°C, 40% chance of rain.")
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

describe("edge cases", () => {
  const pune = { results: [{ name: "Pune", admin1: "Maharashtra", country: "India", latitude: 18.5, longitude: 73.8, population: 3124458 }] }

  it("doesn't take a preposition for a person, or answer for a name nobody matches", async () => {
    const a = await ask("do i have a meeting on friday")
    expect(a?.text).toMatch(/^Today you have 2 events/)
    expect(a?.tool?.input).not.toHaveProperty("query")
    expect(await ask("when do I meet Zoya")).toBeNull()
    expect(await ask("any emails from zoya")).toBeNull()
    expect((await ask("what's on my calendar with priya tomorrow"))?.text).toBe("You have nothing with Priya on your calendar tomorrow.")
  })

  it("won't answer for last week or the weekend after this one as if it were today", async () => {
    expect(await ask("what's on my calendar last friday")).toBeNull()
    expect(await ask("am I free next weekend")).toBeNull()
  })

  it("picks forecast days by date when the city's date differs from the user's", async () => {
    // The city is still on yesterday: its forecast starts a day earlier.
    const behind = { ...forecast, daily: { time: ["2026-09-24", "2026-09-25", "2026-09-26"], weather_code: [0, 2, 61], temperature_2m_max: [31, 30, 28], temperature_2m_min: [23, 22, 21], precipitation_probability_max: [0, 40, 80] } }
    const { f, calls } = fakeNet({ "geocoding-api": pune, "api.open-meteo.com": behind })
    expect((await ask("weather in pune tomorrow", f))?.text).toBe("Weather in Pune, Maharashtra, India. Tomorrow: light rain, 21 to 28°C, 80% chance of rain.")
    expect(calls.find((c) => c.includes("/v1/forecast"))).toContain("forecast_days=3")
    // A day the forecast doesn't have is no answer.
    const short = fakeNet({ "geocoding-api": pune, "api.open-meteo.com": { ...forecast, daily: { ...forecast.daily, time: ["2026-09-24", "2026-09-25"] } } })
    expect(await ask("weather in pune tomorrow", short.f)).toBeNull()
  })

  it("keeps a region with the city and checks the geocoder found that one", async () => {
    expect(placeIn("weather in paris, texas")).toBe("paris, texas")
    expect(placeIn("weather in pune, will it rain")).toBe("pune")
    const oregon = { results: [{ name: "Portland", admin1: "Oregon", country: "United States", latitude: 45.5, longitude: -122.7, population: 652503 }] }
    const { f, calls } = fakeNet({ "geocoding-api": oregon, "api.open-meteo.com": forecast })
    expect((await ask("weather in portland, oregon", f))?.text).toMatch(/^Right now in Portland, Oregon, United States it's 27°C/)
    expect(calls[0]).toContain("name=portland&")
    const france = { results: [{ name: "Paris", admin1: "Île-de-France", country: "France", latitude: 48.9, longitude: 2.4, population: 2138551 }] }
    expect(await ask("weather in paris, texas", fakeNet({ "geocoding-api": france, "api.open-meteo.com": forecast }).f)).toBeNull()
  })

  it("won't find free time in the past or call half an hour left fully booked", async () => {
    expect(await ask("am i free yesterday")).toBeNull()
    expect((await askWith("when am I free today", { now: new Date("2026-09-25T13:15:00Z") }))?.text).toBe("Today's working hours (9:00 to 19:00) are almost over. Want tomorrow instead?")
  })

  it("mentions all-day events alongside free time", async () => {
    const vacation = { id: "evt_ooo", title: "Vacation", start: "2026-09-28T00:00", end: "2026-09-29T00:00" }
    expect((await askWith("when am i free on monday", { events: [vacation] }))?.text).toBe("On Monday 28 September you're free 09:00–19:00. All day: Vacation.")
  })

  it("looks for the next event on the day named", async () => {
    expect((await ask("what's my next meeting on sunday"))?.text).toBe("Your next event is Gym - leg day from 07:00 to 08:00, on Sunday 27 September.")
    expect((await ask("what's my next meeting on monday"))?.text).toBe("Nothing on your calendar on Monday 28 September.")
  })

  it("uses the past tense for days gone", async () => {
    expect((await ask("what day was yesterday"))?.text).toBe("Yesterday was Thursday 24 September 2026.")
    expect((await ask("kal kya date thi"))?.text).toBe("Kal Thursday 24 September 2026 tha.")
  })

  it("won't guess what tomorrow means just after midnight", async () => {
    const late = new Date("2026-09-24T19:00:00Z") // 00:30 IST
    expect(await askWith("what's on my calendar tomorrow", { now: late })).toBeNull()
    expect(await askWith("what time is it", { now: late })).not.toBeNull()
  })

  it("won't list every email for a dated question, and counts ten exactly", async () => {
    expect(await ask("any emails from yesterday")).toBeNull()
    expect((await askWith("any new emails?", { inbox: unread(10) }))?.text).toMatch(/^You have 10 unread emails\./)
    expect((await askWith("any new emails?", { inbox: unread(11) }))?.text).toMatch(/^You have 10\+ unread emails\./)
  })

  it("labels a Wikipedia answer when the name has other meanings, and skips non-matching pages", async () => {
    const java = fakeNet({
      "en.wikipedia.org": {
        query: {
          pages: [
            { title: "Java (disambiguation)", extract: "Java is an island.", pageprops: { disambiguation: "" } },
            { title: "Java", extract: "Java is one of the Greater Sunda Islands in Indonesia. It is bordered by the Indian Ocean." },
          ],
        },
      },
    })
    expect((await ask("what is java", java.f))?.text).toBe('From Wikipedia\'s "Java" page (the name has other meanings too): Java is one of the Greater Sunda Islands in Indonesia. It is bordered by the Indian Ocean.')
    expect(new URL(java.calls[0]).searchParams.get("titles")).toBe("Java|Java (disambiguation)")
    const two = fakeNet({
      "en.wikipedia.org": {
        query: {
          pages: [
            { title: "Taj Mahal Palace Hotel", extract: "The Taj Mahal Palace is a heritage hotel in Mumbai. It opened in 1903." },
            { title: "Taj Mahal", extract: "The Taj Mahal is an ivory-white marble mausoleum in Agra. It was built by Shah Jahan." },
          ],
        },
      },
    })
    expect((await ask("what is the taj mahal", two.f))?.text).toBe("From Wikipedia: The Taj Mahal is an ivory-white marble mausoleum in Agra. It was built by Shah Jahan.")
  })

  it("won't look up the owner or anyone when contacts can't be checked", async () => {
    const net = fakeNet({})
    expect(await ask("who is Aarav Mehta", net.f)).toBeNull()
    const broken = (w: Workspace) => (w.listContacts = () => Promise.reject(new Error("down")))
    expect(await askWith("who is Virat Kohli", { fetchImpl: net.f, tweak: broken })).toBeNull()
    expect(net.calls).toEqual([])
  })

  it.each(["what's cooking", "what's good", "what's popping", "what is sup"])("treats %s as small talk, not a look-up", (text) => expect(parseLookup(text)).toBeNull())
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

  it.each(["what is 24/7", "what is 9/11", "what is 50-50", "what is 0x10", "25/12/2026", "2,5 times 4", "twenty twenty", "what is one two three plus 4"])("no maths in %s either", (text) =>
    expect(parseMath(text)).toBeNull(),
  )

  it("keeps real maths around those guards", () => {
    expect(parseMath("what is 10 / 2")?.value).toBe(5)
    expect(parseMath("12,450 plus 1,20,000")?.value).toBe(132450)
    expect(parseMath("twenty five plus five")?.value).toBe(30)
    expect(parseMath("-2 squared")).toEqual({ expression: "-2 ^ 2", value: -4 })
    expect(parseMath("(-2) squared")?.value).toBe(4)
    expect(parseMath("2 ^ -1")).toEqual({ expression: "2 ^ -1", value: 0.5 })
    expect(parseMath("10 - -3")).toEqual({ expression: "10 - -3", value: 13 })
    expect(parseUnits("2,5 km in miles")).toBeNull()
  })

  it("shows tiny results instead of 0", () => {
    expect(fmt(0.00001234)).toBe("0.00001234")
    expect(fmt(1.5e-12)).toBe("1.5e-12")
    expect(fmt(0.5)).toBe("0.5")
    expect(fmt(2450.123456)).toBe("2,450.1235")
    expect(parseMath("1 divided by 100000000")?.value).toBe(1e-8)
  })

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
