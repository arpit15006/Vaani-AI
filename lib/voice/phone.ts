// Phone numbers, pure: into E.164 for the provider, masked for screens.

/** The country code to assume for a number typed without one, by the user's time zone. */
export function defaultCountryCode(timeZone: string): string {
  if (timeZone.startsWith("Asia/Kolkata") || timeZone.startsWith("Asia/Calcutta")) return "+91"
  if (timeZone.startsWith("America/") || timeZone.startsWith("US/") || timeZone.startsWith("Canada/")) return "+1"
  if (timeZone.startsWith("Europe/London")) return "+44"
  if (timeZone.startsWith("Europe/Dublin")) return "+353"
  if (timeZone.startsWith("Australia/")) return "+61"
  if (timeZone.startsWith("Asia/Singapore")) return "+65"
  if (timeZone.startsWith("Asia/Dubai")) return "+971"
  if (timeZone.startsWith("Europe/Berlin")) return "+49"
  if (timeZone.startsWith("Europe/Paris")) return "+33"
  return ""
}

/**
 * "+91 98765-43210", "098765 43210" or "9876543210" (with a default country) -> "+919876543210".
 * Null when it can't be a dialable number.
 */
export function normalizePhone(raw: string, defaultCountry = ""): string | null {
  let s = raw.trim().replace(/^tel:/i, "")
  if (!s) return null
  const plus = s.startsWith("+")
  s = s.replace(/[^\d]/g, "")
  if (!plus && s.startsWith("00")) s = s.slice(2)
  else if (!plus) {
    if (!defaultCountry) return null
    const cc = defaultCountry.replace(/\D/g, "")
    // A national number written with its trunk prefix ("0 98765..."); India and the UK use 0, the US has none.
    if (s.startsWith("0") && cc !== "1") s = s.slice(1)
    // Already starts with the country code and is long enough to be international ("91 98765 43210").
    if (!(s.startsWith(cc) && s.length >= cc.length + 8)) s = cc + s
  }
  if (s.length < 8 || s.length > 15 || s.startsWith("0")) return null
  return `+${s}`
}

/** "+919876543210" -> "+91 98765 43210" (India), "+14155552671" -> "+1 415 555 2671". */
export function formatPhone(e164: string): string {
  if (e164.startsWith("+91") && e164.length === 13) return `+91 ${e164.slice(3, 8)} ${e164.slice(8)}`
  if (e164.startsWith("+1") && e164.length === 12) return `+1 ${e164.slice(2, 5)} ${e164.slice(5, 8)} ${e164.slice(8)}`
  if (e164.startsWith("+44") && e164.length === 13) return `+44 ${e164.slice(3, 7)} ${e164.slice(7)}`
  return e164
}

/** For logs and lists: "+91 98765 •••10". */
export function maskPhone(e164: string): string {
  const shown = formatPhone(e164)
  return shown.length > 6 ? `${shown.slice(0, -5).replace(/\d/g, (d, i) => (i < shown.length - 9 ? d : "•"))}${shown.slice(-5)}` : shown
}

export const samePhone = (a: string, b: string) => a.replace(/\D/g, "") === b.replace(/\D/g, "")
