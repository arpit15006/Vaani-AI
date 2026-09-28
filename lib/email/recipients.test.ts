import { describe, expect, it } from "vitest"
import { recipientProblem, splitRecipients } from "./recipients"

describe("splitRecipients", () => {
  it("reads the ways a model lists several people", () => {
    expect(splitRecipients("a@x.example, b@y.example").valid).toEqual(["a@x.example", "b@y.example"])
    expect(splitRecipients("a@x.example; b@y.example and c@z.example").valid).toEqual(["a@x.example", "b@y.example", "c@z.example"])
    expect(splitRecipients("Priya Sharma <priya@acme.example>, me").valid).toEqual(["priya@acme.example", "me"])
    expect(splitRecipients("A@x.example, a@x.example").valid).toEqual(["A@x.example"])
  })

  it("names what isn't an address", () => {
    expect(splitRecipients("Utkarsh, b@y.example").invalid).toEqual(["Utkarsh"])
    expect(recipientProblem("Utkarsh")).toMatch(/Not an email address: "Utkarsh"/)
    expect(recipientProblem("a@x.example\r\nBcc: evil@y.example")).toMatch(/Bcc: evil/)
    expect(recipientProblem("a@x.example, b@y.example")).toBeNull()
    expect(recipientProblem(Array.from({ length: 11 }, (_, i) => `p${i}@x.example`).join(","))).toMatch(/At most 10/)
  })
})
