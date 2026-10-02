import { describe, expect, it } from "vitest"
import { clientIp, ipBucket } from "./http"

describe("rate-limit keys by address", () => {
  it("keeps IPv4 as is, and puts every IPv6 address of one /64 in one bucket", () => {
    expect(ipBucket("203.0.113.7")).toBe("203.0.113.7")
    expect(ipBucket("2001:db8:abcd:12:1:2:3:4")).toBe("2001:db8:abcd:12::/64")
    expect(ipBucket("2001:db8:abcd:12::99")).toBe("2001:db8:abcd:12::/64")
    expect(ipBucket("2001:0db8:abcd:0012:ffff:0:0:1")).toBe("2001:db8:abcd:12::/64")
    expect(ipBucket("2001:db8::1")).toBe("2001:db8:0:0::/64")
    expect(ipBucket("::ffff:198.51.100.4")).toBe("198.51.100.4")
    expect(ipBucket("[2001:db8:1:2::5]")).toBe("2001:db8:1:2::/64")
    expect(ipBucket("unknown")).toBe("unknown")
  })

  it("reads the first forwarded address", () => {
    const req = new Request("https://x.example/", { headers: { "x-forwarded-for": "2001:db8:1:2:aaaa::1, 10.0.0.1" } })
    expect(clientIp(req)).toBe("2001:db8:1:2::/64")
    expect(clientIp(new Request("https://x.example/"))).toBe("unknown")
  })
})
