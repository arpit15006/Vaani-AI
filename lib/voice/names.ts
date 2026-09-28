// Recognisers mangle names they don't know ("Utkarsh" comes back as "Uttarj"
// or "Udkars"), and models take the mangled name literally. This finds words
// in a transcript that sound like a name Vaani already knows, so the model can
// be told exactly which person was probably meant.

/**
 * A rough sound key for Indian and English names: aspirated and voiced pairs
 * merge (t/d/th, k/g/kh, p/b), s-like sounds merge (s/sh/z/j), every vowel
 * becomes "a", and repeats collapse. "Utkarsh" and "Udkars" share a key.
 */
export function soundKey(word: string): string {
  return word
    .toLowerCase()
    .replace(/[^a-z]/g, "")
    .replace(/ph/g, "f")
    .replace(/([kgtdpbcs])h/g, "$1")
    .replace(/w/g, "v")
    .replace(/[dt]/g, "t")
    .replace(/[kgcq]/g, "k")
    .replace(/[pb]/g, "p")
    .replace(/[szjx]/g, "s")
    .replace(/[aeiouy]+/g, "a")
    .replace(/(.)\1+/g, "$1")
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j]
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = cur
    }
  }
  return row[b.length]
}

/** How alike two words sound, 0..1. */
export function soundsAlike(a: string, b: string): number {
  const ka = soundKey(a)
  const kb = soundKey(b)
  if (!ka || !kb) return 0
  return 1 - editDistance(ka, kb) / Math.max(ka.length, kb.length)
}

// Capitalised, name-like, and never a person: "Monday" sounds a letter away from "Mehta".
const NOT_NAMES = new Set(
  (
    "monday tuesday wednesday thursday friday saturday sunday january february march april june july august september october november december " +
    "today tomorrow tonight morning evening afternoon weekend diwali holi christmas email mail call meeting review report calendar invite " +
    "please thanks hello okay yeah sure send tell remind check book play meet schedule"
  ).split(" "),
)

/**
 * Names in the transcript that are probably mishearings of known ones. Only
 * capitalised words are checked (recognisers capitalise what they take for a
 * name), and short names need an exact sound match, so "money" isn't "Vaani".
 */
export function misheardNames(transcript: string, known: string[], learned: Record<string, string> = {}): { heard: string; meant: string }[] {
  // Lowercase for comparing, the known spelling for the answer.
  const display = new Map(known.filter((k) => k.length >= 4).map((k) => [k.toLowerCase(), /[A-Z]/.test(k) ? k : k.replace(/\b[a-z]/g, (c) => c.toUpperCase())]))
  const names = [...display.keys()]
  const found: { heard: string; meant: string }[] = []
  for (const m of transcript.matchAll(/\b[A-Za-z]{3,}\b/g)) {
    const heard = m[0]
    if (found.some((f) => f.heard === heard)) continue
    // A spelling the user already confirmed wins outright, capitalised or not.
    const alias = learned[heard.toLowerCase()]
    if (alias) {
      found.push({ heard, meant: alias })
      continue
    }
    if (!/^[A-Z][a-z]{3,}$/.test(heard) || names.includes(heard.toLowerCase()) || NOT_NAMES.has(heard.toLowerCase())) continue
    let best = { name: "", score: 0 }
    for (const name of names) {
      const score = soundsAlike(heard, name)
      if (score > best.score) best = { name, score }
    }
    const needed = soundKey(best.name).length <= 4 ? 1 : 0.8
    if (best.name && best.score >= needed) found.push({ heard, meant: display.get(best.name)! })
  }
  return found
}
