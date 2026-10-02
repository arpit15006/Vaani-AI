import { describe, expect, it } from "vitest"
import { bodyToHtml, renderEmail } from "./template"

describe("bodyToHtml", () => {
  it("escapes whatever the model wrote", () => {
    const html = bodyToHtml('Hi <script>alert(1)</script> & "you"')
    expect(html).not.toContain("<script>")
    expect(html).toContain("&lt;script&gt;")
  })

  it("turns an itinerary into headings, labelled lists and dividers", () => {
    const html = bodyToHtml(
      "Hi,\n\nHere's the plan.\n\n---\n\nDay-by-Day Plan\n\nDay 1 – Arrival in Bangkok\n- Check-in at the hotel\n- Evening: Night market\n\n1. Pack\n2. Go\n\nBest,\nArpit",
    )
    expect(html).toContain("Day-by-Day Plan") // a section title on its own line
    expect(html).toMatch(/text-transform:uppercase">Day-by-Day Plan</)
    expect(html).toMatch(/font:600 16px[^>]*>Day 1 – Arrival in Bangkok</)
    expect(html).toContain("<strong")
    expect(html).toMatch(/Evening:<\/strong> Night market/)
    expect(html).toMatch(/>1\.<\/td>[\s\S]*>2\.<\/td>/)
    expect(html).toContain("height:1px;background:#ededed")
    // Greeting and sign-off stay paragraphs.
    expect(html).toMatch(/<p[^>]*>Hi,<\/p>/)
    expect(html).toMatch(/<p[^>]*>Best,<br>Arpit<\/p>/)
  })

  it("turns nested bullets under a titled bullet into a heading and its list", () => {
    const html = bodyToHtml("Hi Priya,\n\n• Day 1 – Arrival & Riverside:\n  – Check in at the hotel.\n  – Afternoon at Chatuchak Market\n    or MBK Center.\n\nBest,\nAarav")
    expect(html).toMatch(/font:600 16px[^>]*>Day 1 – Arrival &amp; Riverside</)
    expect(html).toMatch(/>Check in at the hotel\.<\/td>/)
    expect(html).toContain("Afternoon at Chatuchak Market or MBK Center.")
    expect(html.match(/<tr>/g)).toHaveLength(2)
  })

  it("keeps a long lead-in sentence as a sentence", () => {
    const html = bodyToHtml("I'm excited to share the itinerary for our trip, please find the details below:\n- Day 1\n- Day 2")
    expect(html).toMatch(/<p[^>]*font:15px[^>]*>I&#39;m excited/)
  })

  it("links URLs and addresses, and keeps **bold**", () => {
    const html = bodyToHtml("See https://example.com/a?b=1. Mail priya@acme.example or read **this**.")
    expect(html).toContain('href="https://example.com/a?b=1"')
    expect(html).toContain('href="mailto:priya@acme.example"')
    expect(html).toMatch(/<strong[^>]*>this<\/strong>/)
  })
})

describe("renderEmail", () => {
  it("puts the user's name under the logo, a signature, and an honest footer", () => {
    const { html, text } = renderEmail({ subject: "Hello", body: "Hi!", sender: { name: "Arpit Patel", email: "arpit@x.example" }, logoSrc: "/email/vaani-logo.png" })
    expect(html).toContain('src="/email/vaani-logo.png"')
    expect(html).toMatch(/On behalf of<\/p>\s*<p[^>]*>Arpit Patel</)
    expect(html).toContain(">AP</div>")
    expect(html).toContain("sent with Arpit&#8217;s approval")
    expect(text).toContain("Written by Vaani, Arpit's AI assistant")
  })
})

describe("on a narrow phone", () => {
  it("the signature card fits: fluid widths and long addresses wrap", async () => {
    const { renderEmail } = await import("./template")
    const { html } = renderEmail({ subject: "Hi", body: "Hello", sender: { name: "Arpit Kumar Patel", email: "a.very.long.address.that.goes.on.and.on@some-long-company-domain.example" }, logoSrc: "cid:x" })
    const sig = html.slice(html.indexOf('class="v-sig"') - 200, html.indexOf("</table>", html.indexOf('class="v-sig"')))
    expect(sig).toContain("max-width:100%")
    expect(sig).toContain("table-layout:fixed")
    expect(sig).toContain("word-break:break-all")
  })
})
