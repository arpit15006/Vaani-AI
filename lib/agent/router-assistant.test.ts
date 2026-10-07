// Routing for the newer assistant tools: each phrasing reaches its tool, and plain asks don't drag them in.

import { describe, expect, it } from "vitest"
import { TOOL_LABELS } from "./tool-labels"
import { selectToolsForText } from "./router"

const ALL = Object.keys(TOOL_LABELS)
const picks = (text: string) => selectToolsForText(text, ALL)

describe("routing the newer tools", () => {
  it("reply options", () => {
    for (const t of ["Help me reply to Rahul's email", "What should I say back to Priya?", "how should I respond to this", "suggest a reply", "Rahul ko kya jawab du?"]) expect(picks(t), t).toContain("reply_options")
    expect(picks("What's on my calendar tomorrow?")).not.toContain("reply_options")
  })
})

describe("WhatsApp messages", () => {
  it("routed when the user says to message, text or WhatsApp someone", () => {
    for (const t of ["WhatsApp Rahul that I'm running late", "text Mom I reached", "message Priya the address", "माँ को मैसेज करो"]) expect(picks(t), t).toContain("whatsapp_message")
    expect(picks("What's the weather tomorrow?")).not.toContain("whatsapp_message")
  })
})

describe("the journal", () => {
  it("routed for adding and reading", () => {
    for (const t of ["Add to my journal: finished the deck", "What did I write in my diary this week?", "Today was a good day", "आज का दिन अच्छा था"]) expect(picks(t), t).toContain("journal_entry")
    expect(picks("Remember that I prefer meetings after 11 AM")).not.toContain("journal_entry")
  })
})

describe("splitting a bill", () => {
  it("routed", () => {
    for (const t of ["Split dinner ₹2400 with Priya and Rahul", "divide the cab fare between us", "Goa trip ka hisaab karo", "बिल बांट दो"]) expect(picks(t), t).toContain("split_expense")
  })
})
