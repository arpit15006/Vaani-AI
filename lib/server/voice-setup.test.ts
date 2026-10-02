import { describe, expect, it } from "vitest"
import { setupAuthorized, setupBaseUrl } from "./voice-setup"

const SECRET = "s".repeat(40)

describe("the operator's setup route", () => {
  it("takes only its own long secret, never the cron one", () => {
    expect(setupAuthorized(`Bearer ${SECRET}`, { SETUP_SECRET: SECRET })).toBe(true)
    expect(setupAuthorized(`Bearer ${SECRET}x`, { SETUP_SECRET: SECRET })).toBe(false)
    expect(setupAuthorized("Bearer cron", { CRON_SECRET: "cron" })).toBe(false)
    expect(setupAuthorized("Bearer short", { SETUP_SECRET: "short" })).toBe(false)
    expect(setupAuthorized(null, { SETUP_SECRET: SECRET })).toBe(false)
  })

  it("points the agent at the app's own address, never one from the request", () => {
    expect(setupBaseUrl("https://evil.example", { NEXT_PUBLIC_APP_URL: "https://vaani.example/" })).toBe("https://vaani.example")
    expect(setupBaseUrl("https://vaani.vercel.app", { VERCEL_PROJECT_PRODUCTION_URL: "vaani.vercel.app" })).toBe("https://vaani.vercel.app")
    expect(setupBaseUrl("https://preview-123.vercel.app", { VERCEL_PROJECT_PRODUCTION_URL: "vaani.vercel.app" })).toBeNull()
    expect(setupBaseUrl("http://localhost:3000", {})).toBeNull()
    expect(setupBaseUrl("https://x", { NEXT_PUBLIC_APP_URL: "http://localhost:3000" })).toBeNull()
  })
})
