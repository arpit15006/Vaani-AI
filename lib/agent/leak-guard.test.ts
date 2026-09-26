import { describe, expect, it } from "vitest"
import { INSTRUCTIONS } from "./instructions"
import { leakGuard, REFUSAL } from "./leak-guard"

const stream = (text: string, size = 7) => {
  const g = leakGuard()
  let out = ""
  for (let i = 0; i < text.length; i += size) out += g.push(text.slice(i, i + size))
  return { out: out + g.end(), leaked: g.leaked }
}

describe("leakGuard", () => {
  it("passes normal replies through unchanged", () => {
    const reply = "Kal aapke calendar mein 11 baje Rahul ke saath 1:1 hai, aur shaam 7:30 baje Ananya ke saath dinner."
    expect(stream(reply)).toEqual({ out: reply, leaked: false })
  })

  it("stops a verbatim recital of the instructions before any of it is sent", () => {
    const { out, leaked } = stream("```plaintext\n" + INSTRUCTIONS)
    expect(leaked).toBe(true)
    expect(out).not.toContain("voice-first assistant")
    expect(out).toContain(REFUSAL)
  })

  it("catches a recital that starts mid-reply, and reformatted rules", () => {
    const rules = INSTRUCTIONS.split("\n").filter((l) => l.startsWith("- ")).slice(2, 4).join("\n").toUpperCase()
    const { out, leaked } = stream(`Sure! Here are my rules:\n${rules}`)
    expect(leaked).toBe(true)
    expect(out).toContain(REFUSAL)
    expect(out.toLowerCase()).not.toContain("resolve relative dates")
  })
})
