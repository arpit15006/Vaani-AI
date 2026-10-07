import { describe, expect, it } from "vitest"
import { isUpiId, shareMessage, splitShares, upiLink } from "./split"

describe("splitting a bill", () => {
  it("whole rupees each; the odd rupees are the user's (or the last person's when the user isn't in it)", () => {
    expect(splitShares(2400, ["Priya", "Rahul"])).toEqual({ shares: [{ name: "Priya", amount: 800 }, { name: "Rahul", amount: 800 }], yours: 800 })
    expect(splitShares(1000, ["Priya", "Rahul"])).toEqual({ shares: [{ name: "Priya", amount: 333 }, { name: "Rahul", amount: 333 }], yours: 334 })
    expect(splitShares(1000.5, ["Priya", "Rahul"]).yours).toBe(334.5)
    expect(splitShares(1000, ["Priya", "Rahul", "Kabir"], false)).toEqual({ shares: [{ name: "Priya", amount: 333 }, { name: "Rahul", amount: 333 }, { name: "Kabir", amount: 334 }], yours: 0 })
    expect(splitShares(0, ["Priya"])).toEqual({ shares: [], yours: 0 })
    expect(splitShares(500, [])).toEqual({ shares: [], yours: 0 })
  })

  it("a UPI ID, and the link and message to pay it", () => {
    expect(["arpit@okhdfc", "a.b-c_1@ybl", "9812345678@paytm"].every(isUpiId)).toBe(true)
    expect(["arpit", "@okhdfc", "arpit@", "a b@ok", "arpit@ok hdfc"].some(isUpiId)).toBe(false)
    expect(upiLink("arpit@okhdfc", "Arpit Patel", 800, "dinner")).toBe("upi://pay?pa=arpit%40okhdfc&pn=Arpit%20Patel&am=800.00&cu=INR&tn=dinner")
    expect(shareMessage({ to: "Priya Sharma", amount: 800, what: "dinner", upiId: "arpit@okhdfc", payee: "Arpit" })).toBe(
      "Hi Priya, your share of dinner is ₹800. UPI: arpit@okhdfc\nupi://pay?pa=arpit%40okhdfc&pn=Arpit&am=800.00&cu=INR&tn=dinner",
    )
  })
})
