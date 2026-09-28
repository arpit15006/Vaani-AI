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
  it("doesn't mistake a new Hinglish request for echo just because it shares common words", () => {
    // Found by the live-voice test: 6 of 10 words overlapped, so the request was dropped.
    const reply = "Kal aapke paas do events hain: subah 11:00 baje Rahul ke saath 1:1, aur shaam ko 7:30 baje Ananya ke saath dinner."
    expect(isEcho("Kal shaam 6 baje Priya ke saath 30 min call rakh do", reply)).toBe(false)
    expect(isEcho("aur shaam ko 7:30 baje Ananya ke saath dinner", reply)).toBe(true)
  })
  it("never drops a short answer to Vaani's question", () => {
    expect(isEcho("no", "Should I go ahead? Say yes or no.")).toBe(false)
    expect(isEcho("haan", "Karun? Haan ya na boliye.")).toBe(false)
  })
})

describe("describeApproval", () => {
  it("asks out loud in the user's language", () => {
    const input = { title: "Call with Priya", date: "2026-09-27", startTime: "18:00" }
    expect(describeApproval("create_event", input, "en")).toBe('I\'ll add "Call with Priya" on 2026-09-27 at 18:00. Should I go ahead? Say yes or no.')
    expect(describeApproval("create_event", input, "hi")).toBe('"Call with Priya" 2026-09-27 ko 18:00 calendar mein add karna hai. Karun? Haan ya na boliye.')
    expect(describeApproval("delete_event", { eventId: "evt_gym" }, "en", "Gym - leg day")).toContain('delete "Gym - leg day"')
    expect(describeApproval("create_event", input, "en", undefined, "Clashes with Dinner with Ananya (19:30-21:00)")).toContain("Heads up: Clashes with Dinner")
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

import { replyLang } from "./speech"
import { detectLang } from "./languages"

describe("Indian languages", () => {
  const voices = [
    { name: "Rishi", lang: "en-IN" },
    { name: "Lekha", lang: "hi-IN" },
    { name: "Vani", lang: "ta-IN" },
    { name: "Geeta", lang: "te-IN" },
    { name: "Piya", lang: "bn-IN" },
  ]

  it("recognises the language of a reply from its script", () => {
    expect(detectLang("நாளை உங்களுக்கு இரண்டு சந்திப்புகள் உள்ளன.")).toBe("ta")
    expect(detectLang("రేపు మీకు రెండు మీటింగ్‌లు ఉన్నాయి.")).toBe("te")
    expect(detectLang("কাল আপনার দুটি মিটিং আছে।")).toBe("bn")
    expect(detectLang("उद्या तुमच्या दोन मीटिंग आहेत.", "mr")).toBe("mr")
    expect(detectLang("कल आपकी दो मीटिंग हैं।")).toBe("hi")
  })

  it("speaks each script with a matching voice, and stays silent rather than mangle it", () => {
    expect(pickVoice(voices, "நாளை இரண்டு சந்திப்புகள்")?.name).toBe("Vani")
    expect(pickVoice(voices, "రేపు రెండు మీటింగ్‌లు")?.name).toBe("Geeta")
    expect(pickVoice(voices, "কাল দুটি মিটিং")?.name).toBe("Piya")
    expect(pickVoice(voices, "उद्या दोन मीटिंग", "mr")?.name).toBe("Lekha") // no Marathi voice: Hindi reads Devanagari fine
    expect(pickVoice([{ name: "Rishi", lang: "en-IN" }], "நாளை இரண்டு சந்திப்புகள்")).toBeUndefined()
  })

  it("asks approval questions in the user's language", () => {
    const input = { title: "Call with Priya", date: "2026-09-27", startTime: "18:00" }
    expect(describeApproval("create_event", input, "ta")).toContain("ஆம் அல்லது இல்லை")
    expect(describeApproval("create_event", input, "te")).toContain("అవును లేదా వద్దు")
    expect(describeApproval("create_event", input, "bn")).toContain("হ্যাঁ বা না")
    expect(describeApproval("create_event", input, "mr")).toContain("हो किंवा नाही")
    expect(replyLang("நாளை என் காலெண்டரில் என்ன இருக்கிறது?")).toBe("ta")
    expect(replyLang("Kal mera schedule kya hai?")).toBe("hi")
    expect(replyLang("What's on tomorrow?", "te")).toBe("te")
  })
})

describe("describeApproval for a plan", () => {
  it("names every change and asks once", () => {
    const text = describeApproval(
      "propose_changes",
      { changes: [{ tool: "create_event", input: { title: "Resume work", date: "2026-09-28", startTime: "07:00" } }, { tool: "send_email", input: { to: "rahul@mentors.example", subject: "Resume tonight" } }] },
      "en",
    )
    expect(text).toBe('2 changes: I\'ll add "Resume work" on 2026-09-28 at 07:00. I\'ll email rahul@mentors.example with the subject "Resume tonight". Should I go ahead? Say yes or no.')
  })
})
