import { describe, expect, it } from "vitest"
import { misheardNames, soundKey, soundsAlike } from "./names"

describe("misheardNames", () => {
  const known = ["utkarsh", "priya", "rahul", "vaani", "thailand", "context"]

  it("maps the mishearings from a real voice chat back to the person", () => {
    expect(misheardNames("Can you drop the mail for Uttarj?", known)).toEqual([{ heard: "Uttarj", meant: "Utkarsh" }])
    expect(misheardNames("Send to Udkars, Udkars.", known)).toEqual([{ heard: "Udkars", meant: "Utkarsh" }])
    expect(misheardNames("Call Rahool tomorrow", known)).toEqual([{ heard: "Rahool", meant: "Rahul" }])
  })

  it("leaves real words and exact names alone", () => {
    expect(misheardNames("Send it to Utkarsh and Priya", known)).toEqual([])
    expect(misheardNames("Use the restroom. How much money is left?", known)).toEqual([])
    expect(misheardNames("Schedule Monday with Markus", known)).toEqual([])
  })

  it("sounds: voiced/aspirated pairs and vowels merge", () => {
    expect(soundKey("Utkarsh")).toBe(soundKey("Udkars"))
    expect(soundsAlike("Bhavesh", "Pavesh")).toBe(1)
    expect(soundsAlike("Priya", "Rahul")).toBeLessThan(0.5)
  })
})
