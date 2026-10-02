import { cookies } from "next/headers"
import { SESSION_TTL_MS } from "@/lib/db/sessions"
import { isValidTimeZone } from "@/lib/time"

export const SESSION_COOKIE = "vaani_sid"

export function jsonError(status: number, message: string, headers?: HeadersInit) {
  return Response.json({ error: message }, { status, headers })
}

/**
 * Who's asking, for rate limits: the IPv4 address, or for IPv6 its /64 network (one home or phone
 * gets a whole /64, so a per-address limit there would be no limit at all).
 */
export function clientIp(req: Request): string {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown"
  return ipBucket(ip)
}

export function ipBucket(ip: string): string {
  const raw = ip.replace(/^\[|\](:\d+)?$/g, "").split("%")[0]
  if (!raw.includes(":")) return raw
  // IPv4-mapped IPv6 ("::ffff:1.2.3.4") is really IPv4.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(raw)
  if (mapped) return mapped[1]
  const [head, tail = ""] = raw.toLowerCase().split("::")
  const left = head ? head.split(":") : []
  const right = raw.includes("::") ? (tail ? tail.split(":") : []) : []
  const groups = raw.includes("::") ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return raw
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`
}

/** Defence in depth next to SameSite=Lax: reject state-changing requests from other origins. */
export function isCrossSite(req: Request): boolean {
  const origin = req.headers.get("origin")
  if (!origin) return false
  try {
    return new URL(origin).host !== new URL(req.url).host
  } catch {
    return true
  }
}

export function safeTimeZone(tz: unknown): string {
  return typeof tz === "string" && tz.length <= 64 && isValidTimeZone(tz) ? tz : "UTC"
}

/** The time zone if it's a real IANA zone, else null (for settings, where "UTC" would be a silent wrong answer). */
export function isValidTimeZoneOrNull(tz: unknown): string | null {
  return typeof tz === "string" && tz.length <= 64 && isValidTimeZone(tz) ? tz : null
}

export async function readSessionId(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value
}

export async function writeSessionCookie(id: string): Promise<void> {
  ;(await cookies()).set(SESSION_COOKIE, id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
  })
}

/** The visitor's approximate city, which Vercel adds for free (null elsewhere). */
export function ipCity(req: Request): string | null {
  const raw = req.headers.get("x-vercel-ip-city")
  if (!raw) return null
  try {
    return decodeURIComponent(raw).slice(0, 80)
  } catch {
    return null
  }
}
