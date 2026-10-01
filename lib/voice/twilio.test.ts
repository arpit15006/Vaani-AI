import { createHmac } from "node:crypto"
import { describe, expect, it } from "vitest"
import { sipHandoverTwiml, sorryTwiml, validTwilioSignature } from "./twilio"

describe("Twilio's signature", () => {
  const token = "tok"
  const url = "https://vaani.example/api/voice/twiml/oc_abc"
  const form = { CallSid: "CA1", From: "+1", To: "+91" }
  const sign = (u: string, f: Record<string, string>) => createHmac("sha1", token).update(u + Object.keys(f).sort().map((k) => k + f[k]).join("")).digest("base64")
  it("accepts Twilio's own and nothing else", () => {
    expect(validTwilioSignature(token, url, form, sign(url, form))).toBe(true)
    expect(validTwilioSignature(token, url, form, sign(`${url}?x=1`, form))).toBe(false)
    expect(validTwilioSignature(token, url, { ...form, To: "+92" }, sign(url, form))).toBe(false)
    expect(validTwilioSignature("other", url, form, sign(url, form))).toBe(false)
    expect(validTwilioSignature(token, url, form, null)).toBe(false)
  })
})

describe("the call script", () => {
  it("hands the answered call to the agent with the call id as a header", () => {
    const xml = sipHandoverTwiml({ sipNumber: "+17372508034", callId: "oc_abc123def456" })
    expect(xml).toContain("<Dial answerOnBridge=\"true\"")
    expect(xml).toContain("sip:+17372508034@sip.rtc.elevenlabs.io:5061;transport=tls?X-Vaani-Call=oc_abc123def456")
    expect(xml).not.toContain("&X") // the query is escaped for XML
  })
  it("apologises instead of leaving silence", () => {
    expect(sorryTwiml()).toContain("<Say>")
  })
})
