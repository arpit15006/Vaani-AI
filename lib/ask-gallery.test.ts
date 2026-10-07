import { describe, expect, it } from "vitest"
import { selectToolsForText } from "@/lib/agent/router"
import { TOOL_LABELS } from "@/lib/agent/tool-labels"
import { ASK_GALLERY, galleryFor } from "./ask-gallery"

describe("things you can ask", () => {
  it("the demo leaves out what needs a real account, and every group still has something", () => {
    const demo = galleryFor(false)
    expect(demo.flatMap((g) => g.asks).some((a) => a.google)).toBe(false)
    expect(demo.every((g) => g.asks.length > 0)).toBe(true)
    expect(galleryFor(true).flatMap((g) => g.asks).length).toBe(ASK_GALLERY.flatMap((g) => g.asks).length)
  })

  it("each one reaches a tool that can answer it", () => {
    const expect_: Record<string, string> = {
      "Plan my week": "plan_week",
      "Find a time with Priya next week": "call_contact",
      "Unsubscribe me from newsletters I never open": "newsletters",
      "What does the contract Rahul sent say about payment terms?": "read_attachment",
      "Remind me to take my tablet at 9 PM every day": "set_reminder",
      "Add milk and eggs to my shopping list": "add_to_list",
      "Keep in touch with Mom every two weeks": "keep_in_touch",
      "How much did I spend this week?": "spending_summary",
      "What did we decide in the design review?": "recall_decisions",
      "What's the PNR for my next train?": "upcoming_trips",
      "Whose birthday is this week?": "upcoming_birthdays",
      "Protect two hours for deep work tomorrow": "protect_time",
      "Clear my afternoon and move everything to tomorrow": "change_day",
      "Remind me to buy milk when I get home": "remind_at_place",
      "What bills are due this week?": "list_promises",
      "Reach out to Priya about tomorrow's review": "call_contact",
      "Help me reply to Priya's email": "reply_options",
      "WhatsApp Rahul that I'm running late": "whatsapp_message",
      "Split dinner ₹2,400 with Priya and Rahul": "split_expense",
      "Add to my journal: finished the deck today": "journal_entry",
    }
    for (const [text, tool] of Object.entries(expect_)) expect(selectToolsForText(text, Object.keys(TOOL_LABELS)), text).toContain(tool)
  })
})
