import { describe, expect, it } from "vitest"
import { cleanForSpeech, describeApproval, isEcho, isHinglish, pickVoice, takeSentences } from "./speech"

describe("takeSentences", () => {
  it("releases finished sentences and keeps the tail while streaming", () => {
    expect(takeSentences("Tomorrow you have two meetings. The first is at 6.30")).toEqual({
      sentences: ["Tomorrow you have two meetings."],
      rest: " The first is at 6.30",
    })
  })

  it("waits for whitespace, so a sentence still arriving isn't cut", () => {
    expect(takeSentences("Kal aapka call hai.")).toEqual({ sentences: [], rest: "Kal aapka call hai." })
    expect(takeSentences("Kal aapka call hai.", true)).toEqual({ sentences: ["Kal aapka call hai."], rest: "" })
  })

  it("handles the Hindi danda and several sentences at once", () => {
    expect(takeSentences("कल मीटिंग है। ठीक है? Done! ").sentences).toEqual(["कल मीटिंग है।", "ठीक है?", "Done!"])
  })
})

describe("cleanForSpeech", () => {
  it("strips markdown, links and emoji", () => {
    expect(cleanForSpeech("**Done!** 🎉 See https://example.com/x · thanks")).toBe("Done! See a link, thanks")
  })
})

describe("isHinglish", () => {
  it("tells Hinglish from English", () => {
    expect(isHinglish("Kal shaam 6 baje Priya ke saath call rakh do")).toBe(true)
    expect(isHinglish("What's on my calendar tomorrow?")).toBe(false)
    expect(isHinglish("कल शाम 6 बजे meeting रख दो")).toBe(true)
    expect(isHinglish("I can do that in the main hall, so do let me know.")).toBe(false)
  })
})

describe("pickVoice", () => {
  const voices = [
    { name: "Samantha", lang: "en-US", localService: true },
    { name: "Daniel", lang: "en-GB", localService: true },
    { name: "Rishi", lang: "en-IN", localService: true },
    { name: "Google हिन्दी", lang: "hi-IN", localService: false },
    { name: "Lekha", lang: "hi-IN", localService: true },
  ]
  it("prefers Indian English for English and Roman Hinglish", () => {
    expect(pickVoice(voices, "Kal shaam 6 baje call hai.")?.name).toBe("Rishi")
  })
  it("uses a Hindi voice for Devanagari, preferring the higher-quality one", () => {
    expect(pickVoice(voices, "कल मीटिंग है")?.name).toBe("Google हिन्दी")
  })
  it("falls back gracefully when no Indian voice exists", () => {
    expect(pickVoice(voices.slice(0, 2), "hello")?.name).toBe("Daniel")
    expect(pickVoice([], "hello")).toBeUndefined()
  })
})

describe("isEcho", () => {
  const spoken = "Tomorrow you have a one on one with Rahul at 11 and dinner with Ananya at 7:30."
  it("recognises Vaani's own voice coming back through the mic", () => {
    expect(isEcho("dinner with Ananya at 7:30", spoken)).toBe(true)
  })
  it("lets a real interruption through", () => {
    expect(isEcho("wait, cancel the dinner please", spoken)).toBe(false)
  })
})

describe("describeApproval", () => {
  it("asks out loud in the user's language", () => {
    const input = { title: "Call with Priya", date: "2026-09-27", startTime: "18:00" }
    expect(describeApproval("create_event", input, false)).toBe('I\'ll add "Call with Priya" on 2026-09-27 at 18:00. Should I go ahead? Say yes or no.')
    expect(describeApproval("create_event", input, true)).toBe('"Call with Priya" 2026-09-27 ko 18:00 calendar mein add karna hai. Karun? Haan ya na boliye.')
    expect(describeApproval("delete_event", { eventId: "evt_gym" }, false, "Gym - leg day")).toContain('delete "Gym - leg day"')
    expect(describeApproval("create_event", input, false, undefined, "Clashes with Dinner with Ananya (19:30-21:00)")).toContain("Heads up: Clashes with Dinner")
  })
})

import { splitForSynthesis } from "./speech"

describe("splitForSynthesis", () => {
  it("leaves short sentences alone", () => {
    expect(splitForSynthesis("Kal aapka call hai.")).toEqual(["Kal aapka call hai."])
  })
  it("breaks long sentences at clause boundaries, keeping every word", () => {
    const s = "Tomorrow you have a one-on-one with Rahul at 11 am, and dinner with Ananya at 7:30 pm in Indiranagar, Bengaluru."
    const chunks = splitForSynthesis(s)
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.every((c) => c.length <= 70)).toBe(true)
    expect(chunks.join(" ")).toBe(s)
    expect(chunks[0]).toBe("Tomorrow you have a one-on-one with Rahul at 11 am,")
  })
})
