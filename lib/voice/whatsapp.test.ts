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
      "It takes a minute. Tap the link and talk to me in your browser, in English or Hindi, no app needed:",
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

describe("the talk link's email and WhatsApp", () => {
  it("emails the same words with a button, and the button is a real link in both parts", async () => {
    const { talkEmail } = await import("./whatsapp")
    const { renderEmail } = await import("@/lib/email/template")
    const mail = talkEmail({ userName: "Arpit Patel", contactName: "Priya Sharma", about: "the Design review tomorrow at 4 pm", url: "https://v.example/talk/abc", hours: 24 })
    expect(mail.subject).toBe("Arpit asked me to get in touch")
    const { html, text } = renderEmail({ subject: mail.subject, body: mail.body, sender: { name: "Arpit Patel", email: "arpit@example.com" }, logoSrc: "cid:x" })
    expect(html).toContain('href="https://v.example/talk/abc"')
    expect(html).toContain(">Talk to Vaani</a>")
    expect(html).not.toContain("[Talk to Vaani]")
    expect(text).toContain("Talk to Vaani: https://v.example/talk/abc")
  })
  it("opens WhatsApp with the message filled in", async () => {
    const { waLink } = await import("./whatsapp")
    const url = waLink("+91 98765 43210", "*Vaani* · hi\nhttps://v.example/talk/abc")
    expect(url.startsWith("https://wa.me/919876543210?text=")).toBe(true)
    expect(decodeURIComponent(url.split("text=")[1])).toBe("*Vaani* · hi\nhttps://v.example/talk/abc")
  })
})
