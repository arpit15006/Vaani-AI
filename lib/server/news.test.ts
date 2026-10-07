import { describe, expect, it } from "vitest"
import { buildCallFacts } from "@/lib/calls/facts"
import { checkScript, templateScript } from "@/lib/calls/script"
import { selectToolsForText } from "@/lib/agent/router"
import { cleanTopics } from "./news"

describe("news on the morning call", () => {
  it("topics: at most three, tidy, no repeats", () => {
    expect(cleanTopics(["AI", " cricket ", "AI", "x", 5, "Bengaluru", "F1"])).toEqual(["AI", "cricket", "Bengaluru"])
  })

  it("a headline per topic, after the inbox, naming the source; the script check accepts it", () => {
    const facts = buildCallFacts({ ownerName: "Arpit Patel", callAt: "2026-10-07T08:00", events: [], unread: [], triage: new Map(), waiting: 0, news: [{ topic: "cricket", headline: "India win the 3rd Test by 7 wickets.", source: "espncricinfo.com" }] })
    const sections = templateScript(facts)
    expect(sections.map((s) => s.id)).toEqual(["hello", "today", "inbox", "news", "close"])
    expect(sections.find((s) => s.id === "news")!.text).toBe("In the news. On cricket: India win the 3rd Test by 7 wickets, from espncricinfo.com.")
    expect(checkScript(sections, facts)).toEqual([])
    // A script that leaves the news out is sent back.
    expect(checkScript(sections.filter((s) => s.id !== "news"), facts).join(" ")).toMatch(/Sections must be exactly/)
  })

  it("is routed", () => {
    expect(selectToolsForText("Add cricket to my news", ["list_events", "news_topics"])).toContain("news_topics")
  })
})
