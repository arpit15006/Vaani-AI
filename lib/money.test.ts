import { describe, expect, it } from "vitest"
import { categoryOf, dedupe, readSpend, summarise } from "./money"

const AT = "2026-10-05T12:00"

describe("an alert as a spend", () => {
  it.each([
    ["Transaction alert", "Rs.450.00 debited from a/c **1234 on 05-10-26 to VPA swiggy@icici (UPI Ref 123456).", 450, "swiggy@icici", "food"],
    ["You have done a transaction", "INR 2,399.00 spent on your HDFC Bank Credit Card XX1234 at AMAZON on 2026-10-05.", 2399, "AMAZON", "shopping"],
    ["Payment successful", "You have paid ₹250 to Zomato via UPI.", 250, "Zomato", "food"],
    ["Money sent", "₹1,000 sent to rahul.verma@okaxis on 05 Oct.", 1000, "rahul.verma@okaxis", "transfers"],
  ])("%s: %s", (subject, body, amount, merchant, category) => expect(readSpend(subject, body, AT)).toEqual({ amount, merchant, category, at: AT }))

  it.each([
    ["Credit alert", "Rs.25,000 credited to a/c **1234 by NEFT."],
    ["Refund", "Your refund of ₹450 from Swiggy has been processed."],
    ["OTP", "Your OTP for a transaction of Rs 4,000 is 123456."],
    ["Statement", "Your statement is ready. Minimum amount due Rs. 1,200."],
    ["Payment failed", "Your payment of ₹99 to Netflix failed."],
    ["Hello", "No money here."],
  ])("%s is not spending", (subject, body) => expect(readSpend(subject, body, AT)).toBeNull())

  it("categories by who was paid", () => {
    expect(categoryOf("BLINKIT")).toBe("groceries")
    expect(categoryOf("Uber India")).toBe("travel")
    expect(categoryOf("BESCOM")).toBe("bills")
    expect(categoryOf("Random Store")).toBe("other")
  })
})

describe("the week's summary", () => {
  it("the same payment told by the bank and the UPI app counts once; totals and the biggest", () => {
    const s = [
      { amount: 450, merchant: "Swiggy", category: "food" as const, at: "2026-10-05T12:00" },
      { amount: 450, merchant: "swiggy@icici", category: "food" as const, at: "2026-10-05T12:05" },
      { amount: 2400, merchant: "Amazon", category: "shopping" as const, at: "2026-10-04T10:00" },
      { amount: 700, merchant: "Zomato", category: "food" as const, at: "2026-10-06T21:00" },
    ]
    expect(dedupe(s)).toHaveLength(3)
    expect(summarise(s).text).toBe("You spent ₹3,550 this week across 3 payments, mostly shopping (₹2,400). The biggest was Amazon, ₹2,400.")
    expect(summarise([]).text).toBe("I didn't find any spending alerts this week.")
  })
})
