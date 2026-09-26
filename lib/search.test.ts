import { describe, expect, it, vi } from "vitest"
import { webSearch } from "./search"

const tavilyBody = {
  results: [
    { title: "India-China trade hits record", url: "https://news.example/trade", content: "Bilateral trade ".repeat(100), published_date: "2026-09-20" },
  ],
}
const wikiSearch = { pages: [{ key: "China–India_relations", title: "China–India relations", excerpt: "relations between <span>China</span>" }] }
const wikiSummary = { extract: "China and India maintained peaceful relations for thousands of years." }

function fakeFetch(opts: { tavilyStatus?: number } = {}) {
  return vi.fn(async (url: string | URL | Request) => {
    const u = String(url)
    if (u.includes("tavily")) return new Response(JSON.stringify(tavilyBody), { status: opts.tavilyStatus ?? 200 })
    if (u.includes("/search/page")) return new Response(JSON.stringify(wikiSearch))
    if (u.includes("/page/summary/")) return new Response(JSON.stringify(wikiSummary))
    return new Response("not found", { status: 404 })
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>
}

describe("webSearch", () => {
  it("uses Tavily when a key and budget are available, with short snippets", async () => {
    const f = fakeFetch()
    const r = await webSearch("india china trade", { news: true, recency: "month" }, { tavilyKey: "tvly-x", fetchImpl: f })
    expect(r.provider).toBe("tavily")
    expect(r.results[0]).toMatchObject({ url: "https://news.example/trade", published: "2026-09-20" })
    expect(r.results[0].snippet.length).toBeLessThanOrEqual(450)
    const body = JSON.parse((f.mock.calls[0][1] as RequestInit).body as string)
    expect(body).toMatchObject({ topic: "news", time_range: "month", search_depth: "basic" })
  })

  it("falls back to Wikipedia when Tavily fails (e.g. monthly credits used up)", async () => {
    const r = await webSearch("india china trade", {}, { tavilyKey: "tvly-x", fetchImpl: fakeFetch({ tavilyStatus: 432 }) })
    expect(r.provider).toBe("wikipedia")
    expect(r.results[0]).toEqual({
      title: "China–India relations",
      url: "https://en.wikipedia.org/wiki/China%E2%80%93India_relations",
      snippet: "China and India maintained peaceful relations for thousands of years.",
    })
  })

  it("skips Tavily entirely without a key or when the budget says no", async () => {
    const f = fakeFetch()
    expect((await webSearch("q", {}, { fetchImpl: f })).provider).toBe("wikipedia")
    expect((await webSearch("q", {}, { tavilyKey: "tvly-x", allowTavily: async () => false, fetchImpl: f })).provider).toBe("wikipedia")
    expect(f.mock.calls.some(([u]) => String(u).includes("tavily"))).toBe(false)
  })
})
