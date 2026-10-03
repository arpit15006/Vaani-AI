import { beforeEach, describe, expect, it } from "vitest"
import { available, byHeadroom, noteHeaders, noteRefused, resetHeadroom } from "./headroom"

beforeEach(resetHeadroom)
const T = 1_000_000

describe("per-minute headroom", () => {
  it("knows nothing until a model answers, then refills from what was left", () => {
    expect(available("big", T)).toBe(Infinity)
    noteHeaders("big", { "x-ratelimit-limit-tokens": "8000", "x-ratelimit-remaining-tokens": "1000" }, T)
    expect(available("big", T)).toBe(1000)
    expect(available("big", T + 30_000)).toBe(5000)
    expect(available("big", T + 120_000)).toBe(8000)
  })

  it("puts a model that can't take a call behind one that can, and otherwise keeps the order", () => {
    const order = (now: number) => byHeadroom(["big", "small"], (x) => x, 3500, now)
    expect(order(T)).toEqual(["big", "small"])
    noteHeaders("big", { "x-ratelimit-limit-tokens": "8000", "x-ratelimit-remaining-tokens": "500" }, T)
    expect(order(T)).toEqual(["small", "big"])
    // A minute later it has refilled.
    expect(order(T + 60_000)).toEqual(["big", "small"])
    // Nobody has room: the order stands (the chain's own fallback and wait take over).
    noteHeaders("small", { "x-ratelimit-limit-tokens": "8000", "x-ratelimit-remaining-tokens": "100" }, T)
    expect(order(T)).toEqual(["big", "small"])
  })

  it("a refusal counts for as long as it asked to wait (a day's budget, whatever the minute says)", () => {
    noteRefused("big", 5 * 60_000, T)
    expect(available("big", T + 60_000)).toBe(0)
    expect(available("big", T + 6 * 60_000)).toBeGreaterThan(3500)
  })
})
