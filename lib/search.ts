// Web search with a free fallback: Tavily (1,000 free searches/month, built for
// agents) when a key and budget are available, otherwise Wikipedia (no key).
// Snippets are kept short because every token goes back into the model on
// Groq's 8K tokens/minute free tier.

export interface SearchResult {
  title: string
  url: string
  snippet: string
  published?: string
}

export interface SearchResponse {
  provider: "tavily" | "wikipedia"
  results: SearchResult[]
}

export interface SearchOptions {
  news?: boolean
  recency?: "day" | "week" | "month" | "year"
  maxResults?: number
}

const SNIPPET_CHARS = 450
const UA = "Vaani/2.0 (https://github.com/arpit15006/Vaani-AI)"

function clip(text: string, max = SNIPPET_CHARS): string {
  const t = text.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()
  return t.length > max ? `${t.slice(0, max - 1).replace(/\s+\S*$/, "")}…` : t
}

export async function tavilySearch(query: string, opts: SearchOptions, apiKey: string, fetchImpl: typeof fetch = fetch): Promise<SearchResponse> {
  const res = await fetchImpl("https://api.tavily.com/search", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      query,
      search_depth: "basic", // 1 credit
      max_results: opts.maxResults ?? 4,
      topic: opts.news ? "news" : "general",
      ...(opts.recency && { time_range: opts.recency }),
      chunks_per_source: 1,
    }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) throw new Error(`Tavily search failed (${res.status})`)
  const data = await res.json()
  return {
    provider: "tavily",
    results: (data.results ?? []).map((r: { title: string; url: string; content: string; published_date?: string }) => ({
      title: clip(r.title, 120),
      url: r.url,
      snippet: clip(r.content ?? ""),
      ...(r.published_date && { published: r.published_date }),
    })),
  }
}

export async function wikipediaSearch(query: string, opts: SearchOptions, fetchImpl: typeof fetch = fetch): Promise<SearchResponse> {
  const headers = { "user-agent": UA, "api-user-agent": UA }
  const res = await fetchImpl(
    `https://en.wikipedia.org/w/rest.php/v1/search/page?q=${encodeURIComponent(query)}&limit=${Math.min(opts.maxResults ?? 3, 3)}`,
    { headers, signal: AbortSignal.timeout(8_000) },
  )
  if (!res.ok) throw new Error(`Wikipedia search failed (${res.status})`)
  const pages: { key: string; title: string; excerpt?: string }[] = (await res.json()).pages ?? []

  // Page summaries are much more useful than search excerpts; fetch them in parallel.
  const results = await Promise.all(
    pages.map(async (p) => {
      const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(p.key)}`
      try {
        const s = await fetchImpl(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(p.key)}`, { headers, signal: AbortSignal.timeout(8_000) })
        const summary = s.ok ? await s.json() : null
        return { title: p.title, url, snippet: clip(summary?.extract ?? p.excerpt ?? "") }
      } catch {
        return { title: p.title, url, snippet: clip(p.excerpt ?? "") }
      }
    }),
  )
  return { provider: "wikipedia", results: results.filter((r) => r.snippet) }
}

/**
 * Tavily first when allowed, Wikipedia otherwise or when Tavily fails.
 * `allowTavily` lets the caller enforce the monthly free budget.
 */
export async function webSearch(
  query: string,
  opts: SearchOptions,
  deps: { tavilyKey?: string; allowTavily?: () => Promise<boolean>; fetchImpl?: typeof fetch } = {},
): Promise<SearchResponse> {
  const f = deps.fetchImpl ?? fetch
  if (deps.tavilyKey && (await (deps.allowTavily?.() ?? Promise.resolve(true)))) {
    try {
      const r = await tavilySearch(query, opts, deps.tavilyKey, f)
      if (r.results.length > 0) return r
    } catch (err) {
      console.warn("[vaani] tavily unavailable, using wikipedia:", err instanceof Error ? err.message : err)
    }
  }
  return wikipediaSearch(query, opts, f)
}
