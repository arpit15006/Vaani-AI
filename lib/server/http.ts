import { cookies } from "next/headers"
import { SESSION_TTL_MS } from "@/lib/db/sessions"
import { isValidTimeZone } from "@/lib/time"

export const SESSION_COOKIE = "vaani_sid"

export function jsonError(status: number, message: string, headers?: HeadersInit) {
  return Response.json({ error: message }, { status, headers })
}

export function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown"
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
