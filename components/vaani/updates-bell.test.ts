import { describe, expect, it } from "vitest"
import { ago, unreadCount, type Update } from "./updates-bell"

const u = (at: string): Update => ({ id: at, kind: "reply", title: "t", body: "b", url: null, at })

describe("the updates bell", () => {
  it("counts what came after the last look (all of them the first time)", () => {
    const list = [u("2026-10-07T10:00:00.000Z"), u("2026-10-07T09:00:00.000Z"), u("2026-10-06T09:00:00.000Z")]
    expect(unreadCount(list, null)).toBe(3)
    expect(unreadCount(list, "2026-10-07T09:00:00.000Z")).toBe(1)
    expect(unreadCount(list, "2026-10-07T10:00:00.000Z")).toBe(0)
    expect(unreadCount([], null)).toBe(0)
  })

  it("says how long ago", () => {
    const now = Date.parse("2026-10-07T12:00:00Z")
    expect(ago("2026-10-07T11:59:40Z", now)).toBe("just now")
    expect(ago("2026-10-07T11:55:00Z", now)).toBe("5 min ago")
    expect(ago("2026-10-07T09:00:00Z", now)).toBe("3 h ago")
    expect(ago("2026-10-06T11:00:00Z", now)).toBe("yesterday")
    expect(ago("2026-10-04T12:00:00Z", now)).toBe("3 days ago")
    // A clock a little ahead never says "in the future".
    expect(ago("2026-10-07T12:01:00Z", now)).toBe("just now")
  })
})
