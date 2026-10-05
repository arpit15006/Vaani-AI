import { describe, expect, it } from "vitest"
import { buildIcs, escapeText, foldLine } from "./ics"

const organizer = { name: "Arpit Patel", email: "arpit@gmail.example" }
const event = {
  id: "ev1",
  title: "Design review; v2, final",
  start: "2026-10-06T16:00",
  end: "2026-10-06T16:45",
  attendees: ["priya@acme.example"],
  joinUrl: "https://meet.google.com/abc-defg-hij",
  ical: { uid: "ev1@google.com", sequence: 2 },
}

/** Unfolds the lines (RFC 5545 3.1) and reads them as name -> value (the first of each name). */
function parse(ics: string) {
  const lines = ics.replace(/\r\n /g, "").split("\r\n")
  const prop = (name: string) => lines.find((l) => l.startsWith(`${name}:`) || l.startsWith(`${name};`))
  return { lines, prop, value: (name: string) => prop(name)?.slice(prop(name)!.indexOf(":") + 1) }
}

describe("buildIcs", () => {
  it("is one VEVENT inside a VCALENDAR with METHOD:REQUEST, every line ending in CRLF", () => {
    const ics = buildIcs(event, { timeZone: "Asia/Kolkata", organizer, now: new Date("2026-10-05T08:00:00Z") })
    expect(ics.endsWith("\r\n")).toBe(true)
    expect(ics.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/) // no bare CR or LF anywhere
    const { lines, value } = parse(ics)
    expect(lines[0]).toBe("BEGIN:VCALENDAR")
    expect(lines.at(-2)).toBe("END:VCALENDAR")
    expect(lines.filter((l) => l === "BEGIN:VEVENT")).toHaveLength(1)
    expect(lines.indexOf("BEGIN:VEVENT")).toBeLessThan(lines.indexOf("END:VEVENT"))
    expect(value("VERSION")).toBe("2.0")
    expect(value("PRODID")).toBeTruthy()
    expect(value("METHOD")).toBe("REQUEST")
    expect(value("STATUS")).toBe("CONFIRMED")
  })

  it("uses Google's UID and sequence, and writes the times in UTC", () => {
    const { value } = parse(buildIcs(event, { timeZone: "Asia/Kolkata", organizer, now: new Date("2026-10-05T08:00:00Z") }))
    expect(value("UID")).toBe("ev1@google.com")
    expect(value("SEQUENCE")).toBe("2")
    expect(value("DTSTAMP")).toBe("20261005T080000Z")
    // 16:00 in India is 10:30 UTC.
    expect(value("DTSTART")).toBe("20261006T103000Z")
    expect(value("DTEND")).toBe("20261006T111500Z")
  })

  it("falls back to a UID of its own, with the event id in it", () => {
    const { value } = parse(buildIcs({ ...event, ical: undefined }, { timeZone: "UTC", organizer }))
    expect(value("UID")).toBe("ev1@vaani")
    expect(value("SEQUENCE")).toBe("0")
  })

  it("escapes commas, semicolons, backslashes and newlines in text", () => {
    const { value } = parse(buildIcs({ ...event, location: "Room 4, Floor 2\\B" }, { timeZone: "UTC", organizer }))
    expect(value("SUMMARY")).toBe("Design review\\; v2\\, final")
    expect(value("LOCATION")).toBe("Room 4\\, Floor 2\\\\B")
    expect(escapeText("a\nb\r\nc")).toBe("a\\nb\\nc")
  })

  it("puts the Meet link in the description and URL, and as the place when there is none", () => {
    const { value } = parse(buildIcs(event, { timeZone: "UTC", organizer }))
    expect(value("DESCRIPTION")).toBe("Join with Google Meet: https://meet.google.com/abc-defg-hij")
    expect(value("URL")).toBe("https://meet.google.com/abc-defg-hij")
    expect(value("LOCATION")).toBe("https://meet.google.com/abc-defg-hij")
    const noLink = parse(buildIcs({ ...event, joinUrl: undefined }, { timeZone: "UTC", organizer }))
    expect(noLink.prop("DESCRIPTION")).toBeUndefined()
    expect(noLink.prop("URL")).toBeUndefined()
    expect(noLink.prop("LOCATION")).toBeUndefined()
  })

  it("never writes a link that could break out of its line", () => {
    const ics = buildIcs({ ...event, joinUrl: "https://meet.google.com/x\r\nATTENDEE:mailto:evil@x.example" }, { timeZone: "UTC", organizer })
    expect(ics).not.toContain("evil@x.example")
    expect(parse(ics).prop("URL")).toBeUndefined()
  })

  it("names the user as organizer and the guests and recipients as attendees, once each", () => {
    const { lines, value } = parse(
      buildIcs(event, { timeZone: "UTC", organizer, recipients: ["Priya@acme.example", "rahul@mentors.example", "arpit@gmail.example", "not an email"] }),
    )
    expect(value("ORGANIZER")).toBe("mailto:arpit@gmail.example")
    expect(lines.find((l) => l.startsWith("ORGANIZER"))).toContain('CN="Arpit Patel"')
    const attendees = lines.filter((l) => l.startsWith("ATTENDEE")).map((l) => l.slice(l.indexOf("mailto:") + 7))
    expect(attendees).toEqual(["priya@acme.example", "rahul@mentors.example"])
    expect(lines.find((l) => l.startsWith("ATTENDEE"))).toContain("RSVP=TRUE")
  })

  it("keeps a hostile organizer name inside its quotes", () => {
    const { lines } = parse(buildIcs(event, { timeZone: "UTC", organizer: { name: 'Eve"\r\nATTENDEE:mailto:x@y.example', email: "eve@x.example" } }))
    expect(lines.filter((l) => l.startsWith("ATTENDEE:"))).toEqual([])
    expect(lines.find((l) => l.startsWith("ORGANIZER"))).toMatch(/^ORGANIZER;CN="Eve ATTENDEE:mailto:x@y\.example":mailto:eve@x\.example$/)
  })

  it("folds long lines at 75 octets without splitting a character", () => {
    const ics = buildIcs({ ...event, title: `${"Quarterly planning ".repeat(6)}नमस्ते 🙏 टीम` }, { timeZone: "UTC", organizer })
    const encoder = new TextEncoder()
    for (const line of ics.split("\r\n")) expect(encoder.encode(line).length).toBeLessThanOrEqual(75)
    // Unfolded, the title comes back whole.
    expect(parse(ics).value("SUMMARY")).toBe(`${"Quarterly planning ".repeat(6)}नमस्ते 🙏 टीम`)
    expect(foldLine("short")).toBe("short")
    const folded = foldLine("x".repeat(160))
    // 75, then a space and 74 more, then a space and the last 11.
    expect(folded.split("\r\n").map((l) => l.length)).toEqual([75, 75, 12])
    expect(folded.split("\r\n").slice(1).every((l) => l.startsWith(" "))).toBe(true)
  })
})
