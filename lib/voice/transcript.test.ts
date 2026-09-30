import { describe, expect, it } from "vitest"
import { cleanTranscript, interpretApprovalReply } from "./transcript"

describe("cleanTranscript", () => {
  it("keeps real speech", () => {
    expect(cleanTranscript("  Kal shaam 6 baje  Priya ke saath call rakh do ")).toBe("Kal shaam 6 baje Priya ke saath call rakh do")
    expect(cleanTranscript("Thank you, can you move it to 7?")).toBe("Thank you, can you move it to 7?")
  })

  it("drops Whisper's silence hallucinations", () => {
    for (const noise of ["Thank you.", "Thanks for watching!", "you", "[BLANK_AUDIO]", "...", "Subtitles by the Amara.org community"]) {
      expect(cleanTranscript(noise), noise).toBe("")
    }
  })
})

describe("interpretApprovalReply", () => {
  it("understands yes in English and Hinglish", () => {
    for (const s of ["Yes", "yeah go ahead", "Haan kar do", "haan ji", "bhej do", "Okay.", "theek hai", "Ha, kadu.", "हाँ, कर दो।", "जी हाँ"]) {
      expect(interpretApprovalReply(s), s).toBe("approve")
    }
  })

  it("understands no in English and Hinglish", () => {
    for (const s of ["No", "nahi", "Nahi, rehne do", "mat karo", "cancel it", "don't send it", "नहीं, रहने दो", "मत करो"]) {
      expect(interpretApprovalReply(s), s).toBe("reject")
    }
  })

  it("leaves edits and long sentences to the model", () => {
    for (const s of ["change it to 7pm", "make it 45 minutes instead", "yes but move it to Friday evening after my gym session please", "haanted house", "नाम बदल दो"]) {
      expect(interpretApprovalReply(s), s).toBeNull()
    }
  })
})

import { echoesPrompt, wavRms } from "./transcript"

function wavFloat(samples: number[]): Uint8Array {
  const buf = new ArrayBuffer(44 + samples.length * 4)
  const v = new DataView(buf)
  const put = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)))
  put(0, "RIFF"); v.setUint32(4, 36 + samples.length * 4, true); put(8, "WAVE")
  put(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 3, true); v.setUint16(22, 1, true)
  v.setUint32(24, 16000, true); v.setUint32(28, 64000, true); v.setUint16(32, 4, true); v.setUint16(34, 32, true)
  put(36, "data"); v.setUint32(40, samples.length * 4, true)
  samples.forEach((x, i) => v.setFloat32(44 + i * 4, x, true))
  return new Uint8Array(buf)
}

function wav(samples: number[]): Uint8Array {
  const data = new Int16Array(samples.map((s) => Math.round(s * 32767)))
  const buf = new ArrayBuffer(44 + data.byteLength)
  const v = new DataView(buf)
  const put = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)))
  put(0, "RIFF"); v.setUint32(4, 36 + data.byteLength, true); put(8, "WAVE")
  put(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true)
  put(36, "data"); v.setUint32(40, data.byteLength, true)
  new Int16Array(buf, 44).set(data)
  return new Uint8Array(buf)
}

describe("wavRms", () => {
  it("measures silence and speech-level audio", () => {
    expect(wavRms(wav(new Array(16000).fill(0)))).toBe(0)
    const tone = Array.from({ length: 16000 }, (_, i) => 0.3 * Math.sin(i / 5))
    expect(wavRms(wav(tone))).toBeGreaterThan(0.2)
  })

  it("reads 32-bit float WAV too (what browsers produce by default)", () => {
    expect(wavRms(wavFloat(new Array(1600).fill(0)))).toBe(0)
    expect(wavRms(wavFloat(Array.from({ length: 1600 }, (_, i) => 0.3 * Math.sin(i / 5))))).toBeGreaterThan(0.2)
  })

  it("returns null for anything that isn't a PCM WAV", () => {
    expect(wavRms(new TextEncoder().encode("definitely not a wav file, just some text bytes here"))).toBeNull()
  })
})

describe("echoesPrompt", () => {
  const prompt = "Hinglish, Roman script: kal, aaj, parso, shaam, subah, raat, baje, meeting, calendar, email, rakh do, bhej do, hata do."
  it("catches Whisper repeating its prompt on noise", () => {
    expect(echoesPrompt("Hinglish Roman script kal aaj parso shaam subah raat baje", prompt)).toBe(true)
  })
  it("lets real requests through, even ones that reuse prompt words", () => {
    expect(echoesPrompt("What's on my calendar tomorrow?", prompt)).toBe(false)
    expect(echoesPrompt("meeting", prompt)).toBe(false)
    expect(echoesPrompt("kal shaam meeting rakh do", prompt)).toBe(false)
  })
})

describe("interpretApprovalReply in more Indian languages", () => {
  it("understands yes and no in Tamil, Telugu, Bengali and Marathi, native or romanised", () => {
    for (const s of ["ஆம்", "சரி", "aama", "అవును", "sare", "হ্যাঁ", "ঠিক আছে", "हो", "होय", "hoy"]) expect(interpretApprovalReply(s), s).toBe("approve")
    for (const s of ["இல்லை", "vendam", "వద్దు", "ledu", "না", "করো না", "नाही", "nako"]) expect(interpretApprovalReply(s), s).toBe("reject")
  })
})

describe("interpretApprovalReply with a change attached", () => {
  it("never approves a yes that also changes the request", () => {
    for (const s of ["okay, make it 6 pm", "yes but at 7", "haan, 5 baje", "sure, move it to Friday", "ok send it to Rahul", "yes, actually tomorrow", "nahi, 7 baje karo"]) {
      expect(interpretApprovalReply(s), s).toBeNull()
    }
  })

  it("still approves a yes with polite filler", () => {
    for (const s of ["yes please", "okay thanks", "sure, go ahead", "yes, send it now", "haan ji, bhej do"]) {
      expect(interpretApprovalReply(s), s).toBe("approve")
    }
  })
})
