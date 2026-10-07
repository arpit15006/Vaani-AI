import { describe, expect, it } from "vitest"
import { billAmount, billDue, billWhat, deliveryToday, isPaidNotice, isRenewal, looksLikeBill, renewalWhat, senderName } from "./bills"

// Emails arrive on Thursday 1 October 2026.
const ON = "2026-10-01"

describe("is it a bill?", () => {
  it.each([
    ["Your HDFC Bank credit card statement", "Total amount due Rs. 4,200.00. Payment due date: 12/10/2026.", true],
    ["Electricity bill for September", "Amount payable ₹1,240. Pay by 15 Oct 2026 to avoid late fee.", true],
    ["Assignment 3 submission", "Submit by October 9, 2026 on the portal.", true],
    ["Payment received", "Thank you for your payment of ₹4,200.", false],
    ["Flat 40% off on bills!", "Big sale on bill payments, unsubscribe here.", false],
    ["Lunch?", "Are you free tomorrow?", false],
  ])("%s", (subject, body, yes) => expect(looksLikeBill(subject, body)).toBe(yes))

  it("a payment confirmation settles one", () => {
    expect(isPaidNotice("Payment successful", "Your payment of Rs 4,200 to HDFC Bank is successful.")).toBe(true)
    expect(isPaidNotice("Statement", "Payment due date 12/10/2026")).toBe(false)
  })
})

describe("how much, and by when", () => {
  it.each([
    ["Total amount due Rs. 4,200.00", "₹4,200"],
    ["Minimum due: INR 1500 of total ₹ 12,345.50", "₹1,500"],
    ["Pay ₹999 now", "₹999"],
    ["No amount here", undefined],
  ])("%s", (text, amount) => expect(billAmount(text)).toBe(amount))

  it.each([
    ["Payment due date: 12/10/2026", "2026-10-12"],
    ["Pay by 15 Oct 2026 to avoid a late fee", "2026-10-15"],
    ["Due on October 20, 2026", "2026-10-20"],
    ["Last date for payment is 2026-10-25", "2026-10-25"],
    ["Deadline: 9 Oct", "2026-10-09"],
    ["Submit by Friday", "2026-10-02"],
    ["Premium due 05-11-2026", "2026-11-05"],
    ["Sent by Rahul on 12 Oct", undefined],
    ["Nothing to see", undefined],
  ])("%s", (text, due) => expect(billDue(text, ON)).toBe(due))
})

describe("what to do", () => {
  it("names the sender and amount, or the deadline itself", () => {
    expect(billWhat('"HDFC Bank" <alerts@hdfcbank.example>', "Your credit card statement", "Total amount due Rs. 4,200.00")).toBe("Pay the HDFC Bank bill (₹4,200)")
    expect(billWhat("noreply@lic.example", "Premium reminder", "Premium due ₹8,000")).toBe("Pay the Lic premium (₹8,000)")
    expect(billWhat("prof@college.example", "Re: Assignment 3 submission deadline", "Submit by 9 Oct")).toBe("Assignment 3 submission deadline")
    expect(senderName("billing@bescom.example")).toBe("Bescom")
  })
})

describe("deliveries and subscriptions", () => {
  it.each([
    ["Your package is out for delivery", "Amazon order #123 will arrive by 9 pm.", true],
    ["Arriving today: Boat earbuds", "Track your parcel.", true],
    ["Your package has been delivered", "Out for delivery earlier today.", false],
    ["Shipped!", "Your order will arrive Friday.", false],
  ])("%s", (subject, body, yes) => expect(deliveryToday(subject, body)).toBe(yes))

  it("a renewal is told as one, with what it costs", () => {
    expect(isRenewal("Your Netflix membership", "Your plan renews on 12 Oct 2026 for ₹649.")).toBe(true)
    expect(isRenewal("Statement", "Payment due date 12/10/2026")).toBe(false)
    expect(renewalWhat('"Netflix" <info@netflix.example>', "Your membership", "Your plan renews on 12 Oct 2026 for ₹649.")).toBe("Netflix renews (₹649): cancel before then if you don't want it")
    expect(billDue("Your plan renews on 12 Oct 2026 for ₹649.", "2026-10-01")).toBe("2026-10-12")
  })
})
