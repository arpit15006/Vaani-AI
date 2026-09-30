// Wikipedia and Wiktionary look-ups for offline answers: free, keyless, live
// (so never stale like a stored Q&A set). Only an exact page is accepted, never
// a search hit that merely resembles the question, and disambiguation pages
// are refused: a wrong person is worse than no answer. A name that also has a
// "(disambiguation)" page is answered as `ambiguous`, so the reply can say which one.

// Wikimedia asks API clients for a descriptive User-Agent; generic ones get throttled.
const UA = "Vaani/2.0 (https://vaani-ai-pi.vercel.app; offline answers)"
const HEADERS = { "User-Agent": UA, "Api-User-Agent": UA }
const TIMEOUT_MS = 4000

export interface WikiSummary {
  title: string
  url: string
  text: string
  /** The name has other meanings ("Java": island, language, coffee); this is Wikipedia's main one. */
  ambiguous?: boolean
}

/** "Virat Kohli (born 5 November 1988) is an Indian cricketer. He ..." -> the first two sentences, minus pronunciation clutter. */
export function firstSentences(extract: string, count = 2): string {
  const cleaned = dropPronunciation(extract).replace(/\s+/g, " ").replace(/\s+([,.;)])/g, "$1").replace(/\(\s+/g, "(").trim()
  // Split on sentence ends, not on initials or abbreviations ("J. R. R. Tolkien", "U.S.").
  const sentences = cleaned.match(/[^.!?]+(?:[.!?](?=\s+[A-Z])|[.!?]$|$)/g) ?? [cleaned]
  const out: string[] = []
  for (const s of sentences) {
    const last = out.at(-1)
    if (last && /\b([A-Z]|[A-Z][a-z]{0,2}|St|Mr|Mrs|Dr|Jr|Sr|vs|etc)\.$/.test(last)) out[out.length - 1] = `${last}${s}`
    else out.push(s.trim())
    if (out.length > count) break
  }
  return out.slice(0, count).join(" ").trim()
}

/** Removes top-level brackets holding pronunciations or other scripts ("Taj Mahal (/ˌtɑːdʒ/; Hindi: ताज महल, lit. 'Crown of the Palace') is"). */
function dropPronunciation(text: string): string {
  let out = ""
  let depth = 0
  let group = ""
  for (const ch of text) {
    if (ch === "(") depth++
    if (depth > 0) group += ch
    else out += ch
    if (ch === ")" && depth > 0) {
      depth--
      if (depth === 0) {
        if (!/[^\x00-\x7F]|listen|pronounced|;|IPA|\blit\./i.test(group)) out += group
        group = ""
      }
    }
  }
  return out + group
}

const key = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/s$/, "")

/**
 * The intro of the Wikipedia page for `entity`, or null. A redirect is followed
 * only when it's a spelling of the same name ("black holes" -> "Black hole"),
 * not a different topic ("electricity bill" -> "Electricity pricing"). With
 * `definite` ("the amusement park"), a common-noun page is refused: the user
 * probably means a particular one.
 */
export async function wikipediaSummary(entity: string, fetchImpl: typeof fetch = fetch, opts: { definite?: boolean } = {}): Promise<WikiSummary | null> {
  // Titles are case-sensitive after the first letter: try it as said and in title case.
  const asSaid = entity.charAt(0).toUpperCase() + entity.slice(1)
  const titled = entity.replace(/\b[a-z]/g, (c) => c.toUpperCase())
  const titles = [...new Set([asSaid, titled, `${asSaid} (disambiguation)`])].join("|")
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    redirects: "1",
    titles,
    prop: "extracts|pageprops|info",
    exintro: "1",
    explaintext: "1",
    exsentences: "4",
    inprop: "url",
    origin: "*",
  })
  const res = await fetchImpl(`https://en.wikipedia.org/w/api.php?${params}`, { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!res.ok) return null
  const data = (await res.json()) as {
    query?: { pages?: { title: string; missing?: boolean; invalid?: boolean; extract?: string; fullurl?: string; pageprops?: Record<string, string> }[] }
  }
  const pages = (data.query?.pages ?? []).filter((p) => !p.missing && !p.invalid)
  const isDisambiguation = (p: (typeof pages)[number]) => (p.pageprops !== undefined && "disambiguation" in p.pageprops) || /\(disambiguation\)$/i.test(p.title)
  // The name itself is a disambiguation page ("Mercury"): no single answer.
  if (pages.some((p) => isDisambiguation(p) && key(p.title) === key(entity))) return null
  const ambiguous = pages.some((p) => isDisambiguation(p) && key(p.title.replace(/\s*\(disambiguation\)$/i, "")) === key(entity))
  for (const page of pages) {
    // Another spelling that redirected to a different topic, or the disambiguation page itself: try the rest.
    if (!page.extract || isDisambiguation(page) || key(page.title) !== key(entity)) continue
    if (opts.definite && /\s[a-z]/.test(page.title)) return null
    const text = firstSentences(page.extract)
    // Stubs and list pages ("X may refer to", "This is a list of") aren't answers.
    if (text.length < 40 || /\bmay (also )?refer to\b|^this (is a|article)\b/i.test(text)) return null
    // Pages about a name ("Rahul is a popular male name") answer the wrong question.
    if (/\bis an? (\w+ ){0,3}(given name|name|surname|family name)\b/i.test(text.slice(0, 120))) return null
    return { title: page.title, url: page.fullurl ?? `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}`, text, ...(ambiguous && { ambiguous }) }
  }
  return null
}

export interface Definition {
  word: string
  partOfSpeech: string
  text: string
  url: string
}

/** The first English definition of `word` from Wiktionary, or null. */
export async function wiktionaryDefinition(word: string, fetchImpl: typeof fetch = fetch): Promise<Definition | null> {
  const res = await fetchImpl(`https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word.toLowerCase())}`, {
    headers: HEADERS,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) return null
  const data = (await res.json()) as Record<string, { partOfSpeech: string; language: string; definitions: { definition: string }[] }[]>
  for (const entry of data.en ?? []) {
    for (const d of entry.definitions ?? []) {
      const text = d.definition
        .replace(/<[^>]+>/g, "")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, " ")
        .trim()
      // Skip empty senses and pure cross-references ("plural of cat", "Alternative form of").
      if (text.length < 8 || /^(plural|alternative|obsolete|archaic|misspelling|abbreviation|initialism|synonym)\b.*\bof\b/i.test(text)) continue
      if (/\b(singular|plural|present|past|participle|indicative|comparative|superlative|spelling|form) of \w+\W*$/i.test(text)) continue
      return { word, partOfSpeech: entry.partOfSpeech.toLowerCase(), text, url: `https://en.wiktionary.org/wiki/${encodeURIComponent(word)}` }
    }
  }
  return null
}
