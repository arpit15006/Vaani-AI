// Bills and deadlines in email, read by code (no model): is this a bill, how much, due when, and is
// this the "payment received" that settles one. Pure, so every format banks and colleges use has a test.

import { dueFrom } from "@/lib/promises"

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]

/** A payment that's been made: settles an open bill from the same sender. */
const PAID = /\b(payment (has been )?(received|successful|confirmed|credited|processed)|thank(s| you) for (your|the) payment|paid successfully|we have received your payment|payment of .{0,30} (is|was) (received|successful))\b/i
/** Something to pay or hand in by a day. */
const DUE = /\b(bill|statement|invoice|payment due|due date|amount due|total due|minimum (amount )?due|pay by|last date|premium (is )?due|emi|renew(al|s)? (on|by)|fees? (due|payable)|deadline|submit(ted)? by|submission)\b/i
/** Marketing that only looks like a bill. */
const PROMO = /\b(sale|offer|discount|cashback offer|% off|deal of|subscribe now|unsubscribe)\b/i

export const isPaidNotice = (subject: string, body: string) => PAID.test(`${subject} ${body}`)

/** A bill or deadline worth a reminder (not a receipt, not a promotion). */
export function looksLikeBill(subject: string, body: string): boolean {
  const text = `${subject} ${body}`
  if (isPaidNotice(subject, body)) return false
  if (PROMO.test(subject)) return false
  return DUE.test(text)
}

/** "₹4,200", from "Rs. 4,200.00", "INR 4200" or "₹ 4,200": the amount due, if one is named. */
export function billAmount(text: string): string | undefined {
  // An amount near "due", "total" or "payable" first; else the first amount at all.
  const near = /(?:due|total|payable|amount|bill|outstanding)[^₹\d]{0,30}(?:₹|rs\.?|inr)\s?([\d,]+(?:\.\d{1,2})?)/i.exec(text)
  const any = near ?? /(?:₹|rs\.?|inr)\s?([\d,]+(?:\.\d{1,2})?)/i.exec(text)
  if (!any) return undefined
  const n = Number(any[1].replace(/,/g, ""))
  if (!Number.isFinite(n) || n <= 0) return undefined
  return `₹${Math.round(n).toLocaleString("en-IN")}`
}

/** "12/10/2026" (Indian day first), "12-Oct-2026", "October 12, 2026", "2026-10-12" → "2026-10-12". */
function parseDate(s: string, received: string): string | undefined {
  const t = s.toLowerCase()
  let m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(t)
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]))
  m = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/.exec(t)
  if (m) return valid(year(m[3]), Number(m[2]), Number(m[1]))
  m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s-]+(${MONTHS.join("|")})[a-z]*[\\s,-]+(\\d{4})\\b`).exec(t)
  if (m) return valid(Number(m[3]), MONTHS.indexOf(m[2]) + 1, Number(m[1]))
  m = new RegExp(`\\b(${MONTHS.join("|")})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`).exec(t)
  if (m) return valid(Number(m[3]), MONTHS.indexOf(m[1]) + 1, Number(m[2]))
  // No year: "15 Oct", "by Friday", "tomorrow", counted from when the email came.
  return dueFrom(s, received)
}
const year = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y))
function valid(y: number, mo: number, d: number): string | undefined {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return undefined
  const iso = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`
  return new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) === iso ? iso : undefined
}

/**
 * The day it's due: the date right after "due", "pay by", "last date", "deadline" or "submit by".
 * `received` (the email's day) anchors dates written without a year. Undefined when none is named.
 */
export function billDue(text: string, received: string): string | undefined {
  const flat = text.replace(/\s+/g, " ")
  const re = /\b(?:due (?:date|on|by)?|payment due|pay(?:able)? (?:by|before|on)|last date(?: (?:for|of) [a-z ]{3,20})?(?: is)?|deadline(?: is)?|due by|submit(?:ted)? (?:by|before)|renews? on)\s*[:\-–]?\s*/gi
  for (const m of flat.matchAll(re)) {
    const after = flat.slice(m.index! + m[0].length, m.index! + m[0].length + 60)
    const d = parseDate(after, received)
    // A date before the email came is something else ("statement for 01/09/2026"), not when it's due.
    if (d && d >= received) return d
  }
  return undefined
}

/** The display name of a sender ("HDFC Bank" from `"HDFC Bank" <alerts@hdfc.example>`). */
export function senderName(from: string): string {
  const name = from.replace(/<[^>]*>/, "").replace(/"/g, "").trim()
  if (name && !name.includes("@")) return name.slice(0, 60)
  const domain = /@([^>.\s]+)/.exec(from)?.[1] ?? "the sender"
  return domain.charAt(0).toUpperCase() + domain.slice(1)
}

/** What to do, said plainly: "Pay the HDFC Bank bill (₹4,200)", or the deadline's own subject. */
export function billWhat(from: string, subject: string, body: string): string {
  const amount = billAmount(`${subject} ${body}`)
  if (/\b(deadline|submission|submit|last date|registration|application)\b/i.test(subject) && !/\b(bill|payment|invoice|premium|emi)\b/i.test(subject)) {
    return subject.replace(/^\s*((re|fwd?)\s*:\s*)+/i, "").trim().slice(0, 120)
  }
  return `Pay the ${senderName(from)} ${/\binvoice\b/i.test(subject) ? "invoice" : /\bpremium\b/i.test(`${subject} ${body}`) ? "premium" : /\bemi\b/i.test(`${subject} ${body}`) ? "EMI" : "bill"}${amount ? ` (${amount})` : ""}`
}

/** A parcel coming today ("out for delivery", "arriving today"); not "delivered" or "shipped" (no news to act on). */
export function deliveryToday(subject: string, body: string): boolean {
  const t = `${subject} ${body}`
  if (/\b(has been delivered|was delivered|delivered successfully|refund|return(ed)? (request|pickup))\b/i.test(t)) return false
  return /\b(out for delivery|arriving today|arrives today|will be delivered today|delivery (is )?(scheduled )?today|reaching you today)\b/i.test(t)
}

/** A subscription that renews (and charges) by itself: worth a word before it does. */
export const isRenewal = (subject: string, body: string) => /\b(auto-?renew\w*|renews? on|will (be )?(auto-?)?renew|renewal (date|on)|will be charged on|subscription .{0,30}(renew|charged)|auto-?debit (on|scheduled)|mandate)\b/i.test(`${subject} ${body}`)

/** "Netflix renews (₹649): cancel before then if you don't want it". */
export function renewalWhat(from: string, subject: string, body: string): string {
  const amount = billAmount(`${subject} ${body}`)
  return `${senderName(from)} renews${amount ? ` (${amount})` : ""}: cancel before then if you don't want it`
}
