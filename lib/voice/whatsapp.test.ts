import { describe, expect, it } from "vitest"
import { confirmationMessage, isTalkToken, talkMessage, talkToken } from "./whatsapp"

describe("the WhatsApp message", () => {
  it("reads like Vaani: who she is, why, and the one thing to do", () => {
    const m = talkMessage({ userName: "Arpit Patel", contactName: "Priya Sharma", about: "the Design review tomorrow at 4 pm", url: "https://v.example/talk/abc", hours: 24 })
    expect(m.split("\n")).toEqual([
      "*Vaani* · Arpit's assistant",
      "",
      "Hi Priya, Arpit asked me to get in touch about the Design review tomorrow at 4 pm.",
      "",
      "It takes a minute. Tap the link and talk to me in your browser, no app needed:",
      "https://v.example/talk/abc",
      "",
      "_This link works for 24 hours. Vaani is an AI assistant; Arpit sees a summary of what we talk about._",
    ])
  })
  it("confirms in the same voice", () => {
    expect(confirmationMessage({ userName: "Arpit Patel", contactName: "Priya", text: "It's moved." })).toBe("*Vaani* · Arpit's assistant\n\nIt's moved.")
  })
  it("makes unguessable, URL-safe tokens and only accepts those", () => {
    const t = talkToken()
    expect(isTalkToken(t)).toBe(true)
    expect(talkToken()).not.toBe(t)
    expect(isTalkToken("short")).toBe(false)
    expect(isTalkToken("a".repeat(21) + "/")).toBe(false)
    expect(isTalkToken(42)).toBe(false)
  })
})
