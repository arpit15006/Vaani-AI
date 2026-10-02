import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { randomBytes } from "node:crypto"
import { OAuth2Client } from "google-auth-library"
import { encryptSecret } from "@/lib/server/crypto"
import { GOOGLE_SCOPES, googleAccessToken, googleConfigured, redirectUriFor, startGoogleAuth, statesMatch } from "./oauth"

describe("Google OAuth", () => {
  beforeEach(() => {
    process.env.GOOGLE_CLIENT_ID = "client-123.apps.googleusercontent.com"
    process.env.GOOGLE_CLIENT_SECRET = "secret"
    process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64")
  })
  afterEach(() => {
    delete process.env.GOOGLE_CLIENT_ID
    delete process.env.GOOGLE_CLIENT_SECRET
    delete process.env.TOKEN_ENCRYPTION_KEY
  })

  it("builds a consent URL with PKCE (S256), state, offline access and least-privilege scopes", async () => {
    const { url, state, verifier } = await startGoogleAuth("http://localhost:3000/api/google/callback")
    const u = new URL(url)
    expect(u.searchParams.get("state")).toBe(state)
    expect(u.searchParams.get("code_challenge_method")).toBe("S256")
    expect(u.searchParams.get("code_challenge")).toBeTruthy()
    expect(u.searchParams.get("code_challenge")).not.toBe(verifier) // the verifier never leaves the server
    expect(u.searchParams.get("access_type")).toBe("offline")
    expect(u.searchParams.get("redirect_uri")).toBe("http://localhost:3000/api/google/callback")
    const scopes = u.searchParams.get("scope")!.split(" ")
    expect(scopes).toEqual(GOOGLE_SCOPES)
    expect(scopes).not.toContain("https://mail.google.com/") // never full mailbox access
    expect(state.length).toBeGreaterThanOrEqual(32)
  })

  it("compares state exactly", () => {
    expect(statesMatch("abc", "abc")).toBe(true)
    expect(statesMatch("abc", "abd")).toBe(false)
    expect(statesMatch("abc", "abcd")).toBe(false)
    expect(statesMatch("abc", null)).toBe(false)
  })

  it("is only enabled when client id, secret and encryption key are all set", () => {
    expect(googleConfigured()).toBe(true)
    delete process.env.TOKEN_ENCRYPTION_KEY
    expect(googleConfigured()).toBe(false)
  })

  it("caches access tokens per refresh token: reconnecting never reuses the old account's token", async () => {
    let n = 0
    const spy = vi.spyOn(OAuth2Client.prototype, "getAccessToken").mockImplementation(async function (this: OAuth2Client) {
      this.credentials.expiry_date = Date.now() + 3600_000
      return { token: `access-${++n}`, res: null }
    } as never)
    const sid = `s_${randomBytes(4).toString("hex")}`
    const first = encryptSecret("refresh-account-a")
    expect(await googleAccessToken(sid, first)).toBe("access-1")
    expect(await googleAccessToken(sid, first)).toBe("access-1") // cached
    // Same session, reconnected (maybe to another Google account): a fresh token.
    expect(await googleAccessToken(sid, encryptSecret("refresh-account-b"))).toBe("access-2")
    spy.mockRestore()
  })

  it("reads made at the same moment share one refresh", async () => {
    let n = 0
    const spy = vi.spyOn(OAuth2Client.prototype, "getAccessToken").mockImplementation(async function (this: OAuth2Client) {
      await new Promise((r) => setTimeout(r, 30))
      this.credentials.expiry_date = Date.now() + 3600_000
      return { token: `access-${++n}`, res: null }
    } as never)
    const sid = `s_${randomBytes(4).toString("hex")}`
    const sealed = encryptSecret("refresh-shared")
    const tokens = await Promise.all([googleAccessToken(sid, sealed), googleAccessToken(sid, sealed), googleAccessToken(sid, sealed)])
    expect(tokens).toEqual(["access-1", "access-1", "access-1"])
    expect(n).toBe(1)
    spy.mockRestore()
  })

  it("derives the callback URL from the request origin", () => {
    expect(redirectUriFor(new Request("https://vaani-ai-pi.vercel.app/api/google/connect"))).toBe("https://vaani-ai-pi.vercel.app/api/google/callback")
  })
})
