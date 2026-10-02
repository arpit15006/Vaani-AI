import { describe, expect, it } from "vitest"
import { sipAllowedAddresses, TWILIO_SIP_SIGNALLING } from "./eleven-agents"

describe("the hand-over trunk", () => {
  it("accepts calls only from Twilio's signalling ranges, or the operator's own list", () => {
    expect(sipAllowedAddresses({})).toEqual(TWILIO_SIP_SIGNALLING)
    expect(sipAllowedAddresses({})).not.toContain("0.0.0.0/0")
    expect(sipAllowedAddresses({ SIP_ALLOWED_ADDRESSES: "203.0.113.0/24, nonsense" })).toEqual(["203.0.113.0/24"])
  })
})
