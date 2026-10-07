// Splitting a bill: each person's share in whole rupees (the user takes the odd rupees), and a UPI
// link to pay the user. Pure, so the sums have tests.

export const isUpiId = (s: string) => /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$/.test(s.trim())

/** Shares of `total` among `people` (and the user, unless they're not in it). Whole rupees; any left over is the user's, or the last person's. */
export function splitShares(total: number, people: string[], includeMe = true): { shares: { name: string; amount: number }[]; yours: number } {
  const n = people.length + (includeMe ? 1 : 0)
  if (!people.length || !(total > 0) || n < 1) return { shares: [], yours: 0 }
  const each = Math.floor(total / n)
  const shares = people.map((name) => ({ name, amount: each }))
  const rest = Math.round((total - each * n) * 100) / 100
  if (includeMe) return { shares, yours: Math.round((each + rest) * 100) / 100 }
  shares[shares.length - 1].amount = Math.round((each + rest) * 100) / 100
  return { shares, yours: 0 }
}

/** upi://pay link to the user's UPI ID, for the amount, with a note. */
export function upiLink(upiId: string, payee: string, amount: number, note: string): string {
  const q = new URLSearchParams({ pa: upiId.trim(), pn: payee.slice(0, 40), am: amount.toFixed(2), cu: "INR", tn: note.slice(0, 40) })
  return `upi://pay?${q.toString().replace(/\+/g, "%20")}`
}

const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`

/** "Hi Priya, your share of dinner is ₹800. UPI: arpit@okhdfc (or tap: upi://…)". */
export function shareMessage(p: { to: string; amount: number; what: string; upiId: string; payee: string }): string {
  const first = p.to.trim().split(/\s+/)[0]
  return `Hi ${first}, your share of ${p.what} is ${rupees(p.amount)}. UPI: ${p.upiId}\n${upiLink(p.upiId, p.payee, p.amount, p.what)}`
}
