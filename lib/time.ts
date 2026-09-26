// Wall-clock helpers. Local datetimes are "YYYY-MM-DDTHH:mm" strings in the
// user's timezone; arithmetic treats them as naive UTC so it never depends on
// the server's own timezone.

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz })
    return true
  } catch {
    return false
  }
}

export function nowLocal(timeZone: string, now = new Date()): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  )
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`
}

function toNaive(local: string): Date {
  return new Date(`${local}:00Z`)
}

function fromNaive(d: Date): string {
  return d.toISOString().slice(0, 16)
}

export function addMinutes(local: string, minutes: number): string {
  return fromNaive(new Date(toNaive(local).getTime() + minutes * 60_000))
}

export function minutesBetween(a: string, b: string): number {
  return Math.round((toNaive(b).getTime() - toNaive(a).getTime()) / 60_000)
}

export function datePart(local: string): string {
  return local.slice(0, 10)
}

/** Human-friendly description of "now" for the model, e.g. "Friday, 25 September 2026, 23:35". */
export function describeNow(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(now)
}

/**
 * The UTC instant for a wall-clock time in a timezone ("2026-09-27T18:00" in
 * Asia/Kolkata -> 12:30Z). Iterates once so DST transitions land correctly.
 */
export function localToInstant(local: string, timeZone: string): Date {
  const naive = new Date(`${local}:00Z`).getTime()
  const offsetAt = (t: number) => new Date(`${nowLocal(timeZone, new Date(t))}:00Z`).getTime() - Math.floor(t / 60_000) * 60_000
  let guess = naive - offsetAt(naive)
  guess = naive - offsetAt(guess)
  return new Date(guess)
}
