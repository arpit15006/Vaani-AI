import { describe, expect, it } from "vitest"
import { ADDRESS_BOOK, EXACT, LEAVE_ALONE, MISHEARD } from "../../evals/voice-names.mjs"
import { misheardNames } from "@/lib/voice/names"
import { buildDirectory, directoryNames } from "./directory"

// The offline voice eval: how often a misheard name is traced back to the right
// person, and how often an ordinary word is wrongly "corrected".
const dir = buildDirectory({
  contacts: (ADDRESS_BOOK as string[]).map((name) => ({ name, email: `${name.split(" ")[0].toLowerCase()}@x.example`, source: "contacts" as const })),
})
const names = directoryNames(dir)
const firstName = (full: string) => full.split(" ")[0]

describe("voice eval: misheard names", () => {
  const cases = MISHEARD as [string, string][]
  const resolved = cases.filter(([said, meant]) => misheardNames(said, names).some((h) => firstName(h.meant) === meant || h.meant === meant))
  const baseline = cases.filter(([said, meant]) => said.includes(meant)) // exact text matching, as before
  const wronglyCorrected = [...(EXACT as string[]), ...(LEAVE_ALONE as string[])].filter((s) => misheardNames(s, names).length > 0)

  it("reports the score", () => {
    console.log(
      `[voice eval] misheard names resolved: ${resolved.length}/${cases.length} (exact matching: ${baseline.length}/${cases.length}) · false corrections: ${wronglyCorrected.length}/${(EXACT as string[]).length + (LEAVE_ALONE as string[]).length}`,
    )
    const missed = cases.filter((c) => !resolved.includes(c))
    if (missed.length) console.log("[voice eval] missed:", missed.map(([s, m]) => `${s} -> ${m}`).join(" | "))
    if (wronglyCorrected.length) console.log("[voice eval] wrongly corrected:", wronglyCorrected.join(" | "))
  })

  it("resolves at least 90% of mishearings and never 'corrects' a real word", () => {
    expect(resolved.length / cases.length).toBeGreaterThanOrEqual(0.9)
    expect(wronglyCorrected).toEqual([])
  })
})
