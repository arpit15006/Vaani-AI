import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import { CodeChallengeMethod, OAuth2Client } from "google-auth-library"
import { decryptSecret, encryptSecret, hasEncryptionKey } from "@/lib/server/crypto"
import { GoogleAuthExpiredError } from "@/lib/workspace/google"
import { WorkspaceError } from "@/lib/workspace/types"

/** Holds "<state>.<pkce verifier>" between /api/google/connect and the callback. */
export const OAUTH_COOKIE = "vaani_oauth"

export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/calendar.events", // sensitive
  "https://www.googleapis.com/auth/gmail.readonly", // restricted
  "https://www.googleapis.com/auth/gmail.send", // sensitive
  // Read-only, to find people by name ("email Utkarsh"). Needs the People API enabled.
  "https://www.googleapis.com/auth/contacts.readonly", // sensitive
  "https://www.googleapis.com/auth/contacts.other.readonly", // sensitive
]

/** Optional, asked for only when the user wants Vaani to find their Drive files (names and links, never contents). */
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.metadata.readonly"

export interface GoogleLink {
  sub: string
  email: string
  name: string
  /** AES-256-GCM sealed; see lib/server/crypto.ts */
  refreshToken: string
  scopes: string[]
  connectedAt: Date
}

export function googleConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && hasEncryptionKey())
}

export function redirectUriFor(req: Request): string {
  return process.env.GOOGLE_REDIRECT_URI || `${new URL(req.url).origin}/api/google/callback`
}

function client(redirectUri?: string) {
  return new OAuth2Client({ clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET, redirectUri })
}

/** Consent URL plus the state and PKCE verifier the callback must present. */
export async function startGoogleAuth(redirectUri: string, opts: { drive?: boolean } = {}) {
  const c = client(redirectUri)
  const { codeVerifier, codeChallenge } = await c.generateCodeVerifierAsync()
  const state = randomBytes(24).toString("base64url")
  const url = c.generateAuthUrl({
    access_type: "offline", // we need a refresh token
    prompt: "consent", // Google only returns a refresh token on consent
    include_granted_scopes: true,
    scope: opts.drive ? [...GOOGLE_SCOPES, DRIVE_SCOPE] : GOOGLE_SCOPES,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: CodeChallengeMethod.S256,
  })
  return { url, state, verifier: codeVerifier }
}

export function statesMatch(expected: string, received: string | null): boolean {
  if (!received) return false
  const a = Buffer.from(expected)
  const b = Buffer.from(received)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Exchanges the code, verifies the ID token, and returns what we store. */
export async function finishGoogleAuth(code: string, verifier: string, redirectUri: string): Promise<GoogleLink> {
  const c = client(redirectUri)
  const { tokens } = await c.getToken({ code, codeVerifier: verifier })
  if (!tokens.id_token) throw new Error("Google didn't return an ID token")
  if (!tokens.refresh_token) throw new Error("Google didn't return a refresh token")
  const ticket = await c.verifyIdToken({ idToken: tokens.id_token, audience: process.env.GOOGLE_CLIENT_ID })
  const p = ticket.getPayload()
  if (!p?.sub || !p.email || !p.email_verified) throw new Error("Google account email isn't verified")
  return {
    sub: p.sub,
    email: p.email,
    name: p.name ?? p.email,
    refreshToken: encryptSecret(tokens.refresh_token),
    scopes: (tokens.scope ?? "").split(" ").filter(Boolean),
    connectedAt: new Date(),
  }
}

// Short-lived access tokens, cached per server instance by session and refresh
// token: reconnecting (maybe as another Google account) never reuses the old one.
const accessCache = new Map<string, { token: string; expiresAt: number }>()
const cacheKey = (sessionId: string, sealedRefreshToken: string) => `${sessionId}:${createHash("sha256").update(sealedRefreshToken).digest("base64url").slice(0, 16)}`

// Refreshes in flight: a briefing reads the calendar and the inbox at once, and they share one refresh.
const refreshing = new Map<string, Promise<string>>()
const REFRESH_TIMEOUT_MS = 10_000

export async function googleAccessToken(sessionId: string, sealedRefreshToken: string): Promise<string> {
  const key = cacheKey(sessionId, sealedRefreshToken)
  const hit = accessCache.get(key)
  if (hit && hit.expiresAt - 60_000 > Date.now()) return hit.token
  const running = refreshing.get(key)
  if (running) return running
  const p = refreshAccessToken(key, sealedRefreshToken).finally(() => refreshing.delete(key))
  refreshing.set(key, p)
  return p
}

async function refreshAccessToken(key: string, sealedRefreshToken: string): Promise<string> {
  const c = client()
  c.setCredentials({ refresh_token: decryptSecret(sealedRefreshToken) })
  try {
    let timer: ReturnType<typeof setTimeout> | undefined
    const { token } = await Promise.race([
      c.getAccessToken(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new WorkspaceError("Vaani couldn't reach Google just now (sign-in didn't answer in time). Try again in a moment.")), REFRESH_TIMEOUT_MS)
      }),
    ]).finally(() => clearTimeout(timer))
    if (!token) throw new Error("no access token")
    if (accessCache.size > 1000) accessCache.clear()
    accessCache.set(key, { token, expiresAt: c.credentials.expiry_date ?? Date.now() + 30 * 60_000 })
    return token
  } catch (err) {
    // invalid_grant: revoked, or the 7-day expiry of an app in Testing mode.
    accessCache.delete(key)
    const msg = err instanceof Error ? err.message : String(err)
    if (/invalid_grant|expired|revoked/i.test(msg)) throw new GoogleAuthExpiredError("The Google connection has expired. Reconnect Google from the workspace panel.")
    if (err instanceof WorkspaceError) throw err
    throw new WorkspaceError("Vaani couldn't reach Google just now. Try again in a moment.")
  }
}

export async function revokeGoogle(sessionId: string, sealedRefreshToken: string): Promise<void> {
  accessCache.delete(cacheKey(sessionId, sealedRefreshToken))
  try {
    await client().revokeToken(decryptSecret(sealedRefreshToken))
  } catch (err) {
    console.warn("[vaani] google revoke failed (already revoked?):", err instanceof Error ? err.message : err)
  }
}
