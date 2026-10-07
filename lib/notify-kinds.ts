// The kinds of updates Vaani sends, as the settings show them (shared by the server and the web).

export const NOTIFY_KINDS = [
  ["reply", "Replies to your emails"],
  ["reach_out", "Conversations Vaani has for you"],
  ["promise", "Promises and bills due"],
  ["delivery", "Deliveries"],
  ["travel", "Trips"],
  ["birthday", "Birthdays"],
  ["checkin", "After-meeting check-ins"],
  ["wrapup", "Evening wrap-up"],
  ["reminder", "Repeating reminders"],
  ["focus", "Protected time moved"],
  ["keep_in_touch", "Stay in touch"],
  ["prep", "Meeting prep"],
  ["commute", "Leave-by alerts (iPhone)"],
  ["plan", "Weekly planning"],
  ["money", "Weekly spending"],
  ["recording", "Meeting notes ready"],
] as const

export type NotifyKind = (typeof NOTIFY_KINDS)[number][0]

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/

/** The settings as saved: known kinds only (once each), quiet hours only when both times are real and differ. */
export function cleanNotify(body: unknown): { off: NotifyKind[]; quiet?: { from: string; to: string }; digest: boolean } | null {
  const b = body as { off?: unknown; quiet?: unknown; digest?: unknown } | null
  if (!b || typeof b !== "object" || !Array.isArray(b.off)) return null
  const known = new Set<string>(NOTIFY_KINDS.map(([k]) => k))
  const off = [...new Set(b.off.filter((k): k is NotifyKind => typeof k === "string" && known.has(k)))]
  const q = b.quiet as { from?: unknown; to?: unknown } | null | undefined
  const quiet = q && typeof q.from === "string" && typeof q.to === "string" && HHMM.test(q.from) && HHMM.test(q.to) && q.from !== q.to ? { from: q.from, to: q.to } : undefined
  return { off, ...(quiet && { quiet }), digest: b.digest === true }
}
