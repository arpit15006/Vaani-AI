import { describe, expect, it } from "vitest"
import { isSnowSeason } from "./snowfall"

describe("isSnowSeason", () => {
  it("snows from December 1 to January 6, every year", () => {
    expect(isSnowSeason(new Date(2026, 11, 1))).toBe(true)
    expect(isSnowSeason(new Date(2026, 11, 25))).toBe(true)
    expect(isSnowSeason(new Date(2026, 11, 31, 23, 59))).toBe(true)
    expect(isSnowSeason(new Date(2027, 0, 1))).toBe(true)
    expect(isSnowSeason(new Date(2027, 0, 6, 23, 59))).toBe(true)
    expect(isSnowSeason(new Date(2030, 11, 10))).toBe(true)
  })

  it("stops on January 7 and stays off until December", () => {
    expect(isSnowSeason(new Date(2027, 0, 7))).toBe(false)
    expect(isSnowSeason(new Date(2027, 1, 14))).toBe(false)
    expect(isSnowSeason(new Date(2027, 10, 30, 23, 59))).toBe(false)
  })
})
