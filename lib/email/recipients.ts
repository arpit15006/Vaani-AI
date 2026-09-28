/** One address: no spaces, quotes or separators, so it can't smuggle in extra headers. */
export const EMAIL_RE = /^[^\s@<>(),;:"[\]]+@[^\s@<>(),;:"[\]]+\.[a-z]{2,}$/i
export const MAX_RECIPIENTS = 10

/**
 * Splits what the model wrote in "to" into addresses: "a@x.com, b@y.com",
 * semicolons, "a@x.com and b@y.com", "Priya <p@x.com>", and "me" for the user.
 * Duplicates are dropped; anything that isn't an address comes back in `invalid`.
 */
export function splitRecipients(to: string): { valid: string[]; invalid: string[] } {
  const valid: string[] = []
  const invalid: string[] = []
  for (const raw of to.split(/[,;\r\n]|\s+(?:and|&)\s+/i)) {
    const entry = raw.trim()
    if (!entry) continue
    const addr = (/<([^<>]+)>\s*$/.exec(entry)?.[1] ?? entry).trim()
    const me = ["me", "myself"].includes(addr.toLowerCase())
    if (!me && !EMAIL_RE.test(addr)) invalid.push(entry)
    else if (!valid.some((v) => v.toLowerCase() === addr.toLowerCase())) valid.push(me ? "me" : addr)
  }
  return { valid, invalid }
}

/** Why "to" can't be sent to, or null when it can. Worded for the model to fix it. */
export function recipientProblem(to: string): string | null {
  const { valid, invalid } = splitRecipients(to)
  if (invalid.length) return `Not an email address: ${invalid.map((i) => `"${i}"`).join(", ")}. Use addresses separated by commas, e.g. "priya@acme.com, rahul@x.com", or "me".`
  if (valid.length === 0) return 'Give at least one recipient address, or "me".'
  if (valid.length > MAX_RECIPIENTS) return `At most ${MAX_RECIPIENTS} recipients per email.`
  return null
}
