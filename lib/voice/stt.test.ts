import { describe, expect, it } from "vitest"
import { transcribeSpeech, type WhisperCall } from "./stt"

const audio = new Uint8Array(10)

/** A fake Whisper: answers by language hint, records every call. */
function fake(answers: Record<string, { text: string; language: string; lp: number }>) {
  const calls: (string | undefined)[] = []
  const whisper: WhisperCall = async (_a, language) => {
    calls.push(language)
    const a = answers[language ?? "auto"]
    return { text: a.text, language: a.language, segments: [{ avg_logprob: a.lp }] }
  }
  return { whisper, calls }
}

describe("transcribeSpeech", () => {
  it("keeps a confident transcript in a supported language, with one call", async () => {
    const { whisper, calls } = fake({ auto: { text: "What's on my calendar tomorrow?", language: "English", lp: -0.13 } })
    expect(await transcribeSpeech(whisper, audio)).toEqual({ text: "What's on my calendar tomorrow?", language: "en", retried: false })
    expect(calls).toEqual([undefined]) // no prompt, no hint
  })

  it("retries with a Hindi hint when a short Hinglish reply is detected as another language", async () => {
    // Measured: "haan theek hai" -> Chinese "哈地开", "haan, kar do" -> Indonesian "Ha, kadu."
    const { whisper, calls } = fake({ auto: { text: "哈地开", language: "Chinese", lp: -0.63 }, hi: { text: "हाँ ठीक है", language: "Hindi", lp: -0.2 } })
    expect(await transcribeSpeech(whisper, audio)).toEqual({ text: "हाँ ठीक है", language: "hi", retried: true })
    expect(calls).toEqual([undefined, "hi"])
  })

  it("drops low-confidence guesses instead of sending them as requests", async () => {
    const { whisper } = fake({ auto: { text: "Hva?", language: "English", lp: -1.76 } })
    expect(await transcribeSpeech(whisper, audio)).toMatchObject({ text: "", dropped: "low-confidence" })
  })

  it("drops known noise hallucinations without a retry", async () => {
    const { whisper, calls } = fake({ auto: { text: "Thank you.", language: "English", lp: -0.67 } })
    expect(await transcribeSpeech(whisper, audio)).toMatchObject({ text: "", dropped: "hallucination" })
    expect(calls).toHaveLength(1)
  })

  it("uses the user's chosen language directly", async () => {
    const { whisper, calls } = fake({ ta: { text: "நாளை என் காலெண்டரில் என்ன இருக்கிறது?", language: "Tamil", lp: -0.3 } })
    expect((await transcribeSpeech(whisper, audio, { hint: "ta" })).text).toContain("காலெண்டரில்")
    expect(calls).toEqual(["ta"])
  })
})
