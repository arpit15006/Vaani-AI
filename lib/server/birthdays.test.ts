import { describe, expect, it } from "vitest"
import { buildCallFacts } from "@/lib/calls/facts"
import { checkScript, templateScript } from "@/lib/calls/script"
import { selectToolsForText } from "@/lib/agent/router"
import { birthdayOf } from "@/lib/workspace/google"
import type { Contact } from "@/lib/workspace/types"
import { upcoming, whenSaid, wishFor } from "./birthdays"

const c = (name: string, birthday?: string, extra: Partial<Contact> = {}): Contact => ({ name, email: "", source: "contacts", ...(birthday && { birthday }), ...extra })
const opts = { days: 7, userName: "Arpit Patel", country: "91" }

describe("birthdays from Google Contacts", () => {
  it("reads Google's field: month and day, with the year when saved", () => {
    expect(birthdayOf({ birthdays: [{ date: { year: 1999, month: 10, day: 9 } }] })).toBe("1999-10-09")
    expect(birthdayOf({ birthdays: [{ date: { month: 2, day: 29 } }] })).toBe("02-29")
    expect(birthdayOf({ birthdays: [{ date: { year: 1999 } }] })).toBeUndefined()
    expect(birthdayOf({})).toBeUndefined()
  })

  it("the coming week, today first, once per person, with the wish ready on WhatsApp", () => {
    const list = upcoming(
      [
        c("Priya Sharma", "1998-10-07", { email: "priya@acme.example", phones: ["98765 43210"] }),
        c("Priya Sharma", "1998-10-07", { email: "priya.s@gmail.example" }),
        c("Rahul Verma", "10-09"),
        c("Neha", "10-20"),
        c("No Birthday"),
      ],
      "2026-10-07",
      opts,
    )
    expect(list.map((b) => [b.name, b.date, b.inDays, b.turns, whenSaid(b)])).toEqual([
      ["Priya Sharma", "2026-10-07", 0, 28, "today"],
      ["Rahul Verma", "2026-10-09", 2, undefined, "Friday"],
    ])
    expect(list[0].whatsappUrl).toBe(`https://wa.me/919876543210?text=${encodeURIComponent("Happy birthday, Priya! Wishing you a wonderful year ahead. Arpit")}`)
    expect(list[0].email).toBe("priya@acme.example")
    expect(list[1].whatsappUrl).toBeUndefined()
  })

  it("across the new year, and 29 February on the 28th in other years", () => {
    expect(upcoming([c("Kabir", "01-02")], "2026-12-30", opts).map((b) => b.date)).toEqual(["2027-01-02"])
    expect(upcoming([c("Leap", "02-29")], "2027-02-27", opts).map((b) => b.date)).toEqual(["2027-02-28"])
    expect(wishFor("Neha Kapoor", "Arpit")).toBe("Happy birthday, Neha! Wishing you a wonderful year ahead. Arpit")
  })

  it("on the morning call, and asked about in chat", () => {
    const facts = buildCallFacts({ ownerName: "Arpit Patel", callAt: "2026-10-07T08:00", events: [], unread: [], triage: new Map(), waiting: 0, birthdays: ["Priya Sharma"] })
    expect(facts.attention).toContainEqual({ kind: "birthday", title: "Birthday today", detail: "It's Priya Sharma's birthday today." })
    expect(checkScript(templateScript(facts), facts)).toEqual([])
    for (const text of ["Any birthdays this week?", "When is Priya's birthday?", "आज किसका जन्मदिन है?"]) expect(selectToolsForText(text, ["list_events", "upcoming_birthdays"]), text).toContain("upcoming_birthdays")
  })
})
