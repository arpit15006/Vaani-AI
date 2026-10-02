// Apple Push (APNs) for ringing the iPhone app as a real call: a PushKit VoIP
// push wakes the app, which shows the system call screen straight away.
// Token auth: a JWT signed with the team's .p8 key (ES256), reused for 50 minutes.

import { createPrivateKey, sign } from "node:crypto"
import { connect } from "node:http2"

export interface ApnsConfig {
  keyId: string
  teamId: string
  /** The .p8 key's PEM text. */
  privateKey: string
  bundleId: string
}

export function apnsConfig(): ApnsConfig | null {
  const { APNS_KEY_ID, APNS_TEAM_ID, APNS_PRIVATE_KEY } = process.env
  if (!APNS_KEY_ID || !APNS_TEAM_ID || !APNS_PRIVATE_KEY) return null
  return { keyId: APNS_KEY_ID, teamId: APNS_TEAM_ID, privateKey: APNS_PRIVATE_KEY.replace(/\\n/g, "\n"), bundleId: process.env.APNS_BUNDLE_ID || "com.arpit15006.vaani" }
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url")
let cached: { token: string; at: number; keyId: string } | null = null

/** The provider token APNs expects (ES256, JOSE signature format). */
export function providerToken(c: ApnsConfig, now = Date.now()): string {
  if (cached && cached.keyId === c.keyId && now - cached.at < 50 * 60_000) return cached.token
  const header = b64url(JSON.stringify({ alg: "ES256", kid: c.keyId }))
  const claims = b64url(JSON.stringify({ iss: c.teamId, iat: Math.floor(now / 1000) }))
  const signature = sign("sha256", Buffer.from(`${header}.${claims}`), { key: createPrivateKey(c.privateKey), dsaEncoding: "ieee-p1363" })
  cached = { token: `${header}.${claims}.${b64url(signature)}`, at: now, keyId: c.keyId }
  return cached.token
}

export type VoipResult = "ok" | "gone" | "error"
export type VoipSender = (device: { token: string; env: "development" | "production" }, payload: Record<string, unknown>) => Promise<VoipResult>

/** Sends one VoIP push. "gone" means the token is dead (app deleted or re-registered). */
export function createVoipSender(c: ApnsConfig): VoipSender {
  return (device, payload) =>
    new Promise((resolve) => {
      const host = device.env === "production" ? "https://api.push.apple.com" : "https://api.sandbox.push.apple.com"
      // A bad key fails here, before any connection: an error result, never an exception that loses the ring.
      let token: string
      try {
        token = providerToken(c)
      } catch (err) {
        console.error("[vaani] APNs key unusable:", err instanceof Error ? err.message : err)
        return resolve("error")
      }
      const client = connect(host)
      let settled = false
      const done = (r: VoipResult) => {
        if (settled) return
        settled = true
        client.close()
        resolve(r)
      }
      client.on("error", () => done("error"))
      const req = client.request({
        ":method": "POST",
        ":path": `/3/device/${device.token}`,
        authorization: `bearer ${token}`,
        "apns-push-type": "voip",
        "apns-topic": `${c.bundleId}.voip`,
        "apns-priority": "10",
        // A call is only worth ringing now: don't deliver it an hour late.
        "apns-expiration": String(Math.floor(Date.now() / 1000) + 60),
        "content-type": "application/json",
      })
      let status = 0
      let body = ""
      req.setTimeout(10_000, () => {
        req.close()
        done("error")
      })
      req.on("error", () => done("error"))
      req.on("response", (h) => (status = Number(h[":status"])))
      req.on("data", (d) => (body += d))
      req.on("end", () => {
        if (status === 200) return done("ok")
        // Only a token Apple says is gone is dropped. BadDeviceToken is also what a development build's token
        // gets from the production service (and the other way round): a setup problem, not a dead phone.
        if (status === 410 || /Unregistered/.test(body)) return done("gone")
        console.error("[vaani] APNs rejected a VoIP push:", status, body.slice(0, 200))
        done("error")
      })
      req.end(JSON.stringify(payload))
    })
}
