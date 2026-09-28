import { describe, expect, it } from "vitest"
import { createEndpointer, pickAlternative, RECOGNIZER_LANG, takeSpeakable, vocabularyFrom } from "./streaming"

/** A manual clock for the endpointer. */
function clock() {
  let pending: { fn: () => void; at: number } | null = null
  let now = 0
  return {
    schedule: (fn: () => void, ms: number) => {
      pending = { fn, at: now + ms }
      return () => void (pending = null)
    },
    advance(ms: number) {
      now += ms
      if (pending && pending.at <= now) {
        const p = pending
        pending = null
        p.fn()
      }
    },
  }
}

describe("endpointer", () => {
  it("joins phrases split by short pauses into one utterance", () => {
    const c = clock()
    const out: string[] = []
    const ep = createEndpointer({ silenceMs: 700, onUtterance: (t) => out.push(t), schedule: c.schedule })
    ep.final("Kal shaam 6 baje")
    c.advance(400)
    ep.interim() // still talking
    c.advance(400)
    ep.final("Priya ke saath call rakh do")
    c.advance(699)
    expect(out).toEqual([])
    c.advance(1)
    expect(out).toEqual(["Kal shaam 6 baje Priya ke saath call rakh do"])
  })

  it("waits longer when the phrase stops mid-sentence", () => {
    const c = clock()
    const out: string[] = []
    const ep = createEndpointer({ silenceMs: 600, holdMs: 700, onUtterance: (t) => out.push(t), schedule: c.schedule })
    ep.final("send the itinerary to")
    c.advance(1000)
    expect(out).toEqual([]) // "to ..." isn't finished
    ep.final("Utkarsh and Priya")
    c.advance(600)
    expect(out).toEqual(["send the itinerary to Utkarsh and Priya"])
    ep.final("Kal ke liye plan banao aur")
    c.advance(1299)
    expect(out).toHaveLength(1)
    c.advance(1)
    expect(out.at(-1)).toBe("Kal ke liye plan banao aur")
  })

  it("ignores empty phrases and can be reset", () => {
    const c = clock()
    const out: string[] = []
    const ep = createEndpointer({ silenceMs: 500, onUtterance: (t) => out.push(t), schedule: c.schedule })
    ep.final("   ")
    c.advance(600)
    ep.final("hello")
    ep.reset()
    c.advance(600)
    expect(out).toEqual([])
  })
})

describe("takeSpeakable", () => {
  it("starts speaking at the first clause of a long first sentence", () => {
    const r = takeSpeakable("Tomorrow you have a 1:1 with Rahul at 11, and dinner with Ananya at 7:30. ", false, true)
    expect(r.chunks).toEqual(["Tomorrow you have a 1:1 with Rahul at 11,", "and dinner with Ananya at 7:30."])
  })
  it("waits for whole sentences after the first chunk", () => {
    expect(takeSpeakable("Also, it may rain", false, false)).toEqual({ chunks: [], rest: "Also, it may rain" })
    expect(takeSpeakable("Also, it may rain", true, false).chunks).toEqual(["Also, it may rain"])
  })
  it("doesn't cut tiny clauses", () => {
    expect(takeSpeakable("Haan, bataiye! ", false, true).chunks).toEqual(["Haan, bataiye!"])
  })
})

describe("recogniser language", () => {
  it("uses Indian English for Hinglish (Roman script) and native locales for Indic languages", () => {
    expect(RECOGNIZER_LANG.hi).toBe("en-IN")
    expect(RECOGNIZER_LANG.ta).toBe("ta-IN")
  })
})

describe("recogniser alternatives", () => {
  it("prefers the guess with names Vaani already knows", () => {
    const vocab = vocabularyFrom(["Remember Utkarsh's email is utkarsh.k@example.com", "Sent the Thailand itinerary to Priya."])
    expect(vocab).toEqual(expect.arrayContaining(["vaani", "utkarsh", "thailand", "priya"]))
    expect(vocab).not.toContain("sent")
    expect(pickAlternative(["send it to Uttarj", "send it to Utkarsh", "send it to cut Karsh"], vocab)).toBe("send it to Utkarsh")
    expect(pickAlternative(["hey Ronnie", "hey Vaani"], vocab)).toBe("hey Vaani")
  })

  it("keeps the recogniser's first guess when nothing is known", () => {
    expect(pickAlternative(["book a table", "book a cable"], ["vaani"])).toBe("book a table")
    expect(pickAlternative([], ["vaani"])).toBe("")
  })
})
