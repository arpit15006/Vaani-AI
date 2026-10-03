// How much of each model's per-minute token budget is left, as the provider last said (Groq sends
// x-ratelimit-remaining-tokens with every answer and every refusal). The budget refills steadily,
// so what's left now is estimated from what was left then. A model that's sure to refuse is put
// behind one that has room, instead of being asked first and answering 429 (a wasted round trip,
// and often a switch to the weaker model halfway through a turn).
//
// Kept per server instance: each warm instance learns from its own calls, which is enough to
// spread a burst. Unknown models are assumed to have room.

type Seen = { limit: number; remaining: number; at: number; blockedUntil?: number }
const seen = new Map<string, Seen>()

/** Tokens a typical model call needs (instructions, tools, a little history). */
export const TYPICAL_CALL_TOKENS = 3500

export function noteHeaders(label: string, headers: Record<string, string | undefined> | undefined, now = Date.now()) {
  if (!headers) return
  const limit = Number(headers["x-ratelimit-limit-tokens"])
  const remaining = Number(headers["x-ratelimit-remaining-tokens"])
  if (Number.isFinite(limit) && limit > 0 && Number.isFinite(remaining)) seen.set(label, { limit, remaining: Math.max(0, remaining), at: now })
}

/**
 * A refusal: nothing to be had until the wait it asked for is over (a day's budget refuses with
 * the minute's headers still showing room, so the wait is what counts).
 */
export function noteRefused(label: string, waitMs: number | null, now = Date.now()) {
  const s = seen.get(label)
  seen.set(label, { limit: s?.limit ?? 8000, remaining: 0, at: now, blockedUntil: now + (waitMs ?? 20_000) })
}

/** Tokens the model can take right now, as far as is known (Infinity when nothing is known). */
export function available(label: string, now = Date.now()): number {
  const s = seen.get(label)
  if (!s) return Infinity
  if (s.blockedUntil && now < s.blockedUntil) return 0
  return Math.min(s.limit, s.remaining + ((now - s.at) / 60_000) * s.limit)
}

/**
 * The same models, with any that can't take a typical call moved behind the ones that can.
 * Otherwise the order is kept: it encodes quality and privacy choices.
 */
export function byHeadroom<T>(entries: T[], label: (e: T) => string, need = TYPICAL_CALL_TOKENS, now = Date.now()): T[] {
  const ready = entries.filter((e) => available(label(e), now) >= need)
  return ready.length === 0 || ready.length === entries.length ? entries : [...ready, ...entries.filter((e) => !ready.includes(e))]
}

/** For tests. */
export function resetHeadroom() {
  seen.clear()
}
