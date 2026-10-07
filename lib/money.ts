// Spending from bank and UPI alert emails, read by code (no model): how much went out, to whom, and
// roughly on what. Pure, so every bank's wording has a test. Nothing here is ever stored.

export interface Spend {
  amount: number
  merchant: string
  category: Category
  /** Local "YYYY-MM-DDTHH:mm" the alert came. */
  at: string
}

export type Category = "food" | "groceries" | "shopping" | "travel" | "bills" | "entertainment" | "health" | "transfers" | "other"

/** Money coming in, a failed or reversed payment, an OTP or a statement: not spending. */
const NOT_SPEND = /\b(credited|received|refund(ed)?|reversed|reversal|cashback|failed|declined|otp|one time password|statement is ready|minimum amount due|payment due)\b/i
const SPEND = /\b(debited|spent|paid|payment of|purchase|txn|transaction|withdrawn|sent to|transferred to)\b/i
const AMOUNT = /(?:₹|rs\.?|inr)\s?([\d,]+(?:\.\d{1,2})?)/i
/** Who was paid, most reliable wording first: a UPI id after "VPA", "at MERCHANT", "to <UPI id>", "to Name". */
const MERCHANTS = [
  /\bvpa\s+([\w.-]+@[a-z]+)/i,
  /\bat\s+([A-Za-z0-9][A-Za-z0-9&'. -]{1,30}?)(?=\s+(?:on|via|using|ref)\b|[.,;(]|$)/,
  /\bto\s+([\w.-]+@[a-z]+)/i,
  /\bto\s+([A-Z][A-Za-z0-9&' ]{1,30}?)(?=\s+(?:on|via|using|for|from|ref)\b|[.,;(]|$)/,
]

const CATEGORIES: [Category, RegExp][] = [
  ["food", /swiggy|zomato|domino|mcdonald|kfc|pizza|burger|cafe|coffee|starbucks|restaurant|eats|biryani|chai/i],
  ["groceries", /bigbasket|blinkit|zepto|instamart|dmart|grofers|jiomart|grocery|kirana|supermarket|more retail|reliance fresh/i],
  ["shopping", /amazon|flipkart|myntra|ajio|meesho|nykaa|tata cliq|croma|decathlon|ikea|lifestyle|shoppers stop/i],
  ["travel", /uber|ola|rapido|irctc|makemytrip|goibibo|redbus|indigo|air india|vistara|cleartrip|petrol|fuel|hpcl|bpcl|iocl|indian oil|metro|fastag/i],
  ["bills", /electricity|bescom|tata power|adani|airtel|jio|vodafone|\bvi\b|broadband|recharge|bill|gas|water|rent|insurance|lic|emi/i],
  ["entertainment", /netflix|prime video|hotstar|spotify|youtube|bookmyshow|pvr|inox|steam|playstation/i],
  ["health", /pharm|apollo|medplus|1mg|netmeds|hospital|clinic|diagnostic|practo|gym|cult/i],
]

export function categoryOf(merchant: string): Category {
  for (const [c, re] of CATEGORIES) if (re.test(merchant)) return c
  // A person's UPI id (name@bank) or a plain name: money sent to someone.
  return /^[a-z0-9._-]+@[a-z]+$/i.test(merchant.trim()) ? "transfers" : "other"
}

/** One alert email as a spend, or null when it isn't money going out. */
export function readSpend(subject: string, body: string, at: string): Spend | null {
  const text = `${subject}. ${body}`.replace(/\s+/g, " ")
  if (NOT_SPEND.test(text) || !SPEND.test(text)) return null
  const a = AMOUNT.exec(text)
  if (!a) return null
  const amount = Number(a[1].replace(/,/g, ""))
  if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) return null
  const raw = MERCHANTS.map((re) => re.exec(text)?.[1]).find((m) => m && !/^(your|a\/c|account|card)\b/i.test(m)) ?? ""
  const merchant = raw.trim().slice(0, 40) || "Unknown"
  return { amount, merchant, category: categoryOf(merchant), at }
}

/**
 * The same payment told twice (the bank and the UPI app both email): one, when the amount matches and
 * they came within twenty minutes.
 */
export function dedupe(spends: Spend[]): Spend[] {
  const out: Spend[] = []
  for (const s of [...spends].sort((a, b) => a.at.localeCompare(b.at))) {
    const t = Date.parse(`${s.at}:00Z`)
    if (out.some((o) => o.amount === s.amount && Math.abs(Date.parse(`${o.at}:00Z`) - t) <= 20 * 60_000)) continue
    out.push(s)
  }
  return out
}

const rupees = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`
const NAMES: Record<Category, string> = { food: "food", groceries: "groceries", shopping: "shopping", travel: "travel", bills: "bills", entertainment: "entertainment", health: "health", transfers: "money sent to people", other: "other things" }

/** "You spent ₹8,300 this week, mostly food (₹3,100). The biggest was Amazon, ₹2,400." */
export function summarise(spends: Spend[], label = "this week"): { total: number; text: string; byCategory: { category: Category; amount: number }[]; biggest?: Spend } {
  const all = dedupe(spends)
  const total = all.reduce((n, s) => n + s.amount, 0)
  if (!all.length) return { total: 0, text: `I didn't find any spending alerts ${label}.`, byCategory: [] }
  const by = new Map<Category, number>()
  for (const s of all) by.set(s.category, (by.get(s.category) ?? 0) + s.amount)
  const byCategory = [...by.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount)
  const biggest = [...all].sort((a, b) => b.amount - a.amount)[0]
  const top = byCategory[0]
  const mostly = top.category !== "other" && top.amount >= total * 0.3 ? `, mostly ${NAMES[top.category]} (${rupees(top.amount)})` : ""
  const big = all.length > 1 && biggest.merchant !== "Unknown" ? ` The biggest was ${biggest.merchant}, ${rupees(biggest.amount)}.` : ""
  return { total, text: `You spent ${rupees(total)} ${label} across ${all.length} payment${all.length === 1 ? "" : "s"}${mostly}.${big}`, byCategory, biggest }
}
