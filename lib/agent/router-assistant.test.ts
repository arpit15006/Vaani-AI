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
