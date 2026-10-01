import { createHmac, timingSafeEqual } from "node:crypto"

/** ElevenLabs post-call webhooks: "t=<unix>,v0=<hex hmac-sha256 of "<t>.<body>">". */
export function verifyElevenSignature(rawBody: string, header: string | null, secret: string, nowMs = Date.now(), toleranceS = 30 * 60): boolean {
  if (!header || !secret) return false
  const parts = Object.fromEntries(header.split(",").map((p) => p.trim().split("=", 2) as [string, string]))
  const t = Number(parts.t)
  const v0 = parts.v0
  if (!Number.isFinite(t) || !v0) return false
  if (Math.abs(nowMs / 1000 - t) > toleranceS) return false
  const expected = createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex")
  const a = Buffer.from(expected)
  const b = Buffer.from(v0.replace(/^v0=/, ""))
  return a.length === b.length && timingSafeEqual(a, b)
}

/** For tests and local tools: makes the header the way ElevenLabs does. */
export function signElevenBody(rawBody: string, secret: string, nowMs = Date.now()): string {
  const t = Math.floor(nowMs / 1000)
  return `t=${t},v0=${createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex")}`
}
