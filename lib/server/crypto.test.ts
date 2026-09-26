import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { randomBytes } from "node:crypto"
import { decryptSecret, encryptSecret } from "./crypto"

describe("secret encryption", () => {
  beforeEach(() => {
    process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64")
  })
  afterEach(() => {
    delete process.env.TOKEN_ENCRYPTION_KEY
  })

  it("round-trips and never stores the plaintext", () => {
    const sealed = encryptSecret("1//refresh-token-abc")
    expect(sealed).not.toContain("refresh-token")
    expect(decryptSecret(sealed)).toBe("1//refresh-token-abc")
    expect(encryptSecret("same")).not.toBe(encryptSecret("same")) // random IV
  })

  it("rejects tampered ciphertext and the wrong key", () => {
    const sealed = encryptSecret("secret")
    const parts = sealed.split(".")
    const flipped = Buffer.from(parts[3], "base64url")
    flipped[0] ^= 1
    expect(() => decryptSecret([...parts.slice(0, 3), flipped.toString("base64url")].join("."))).toThrow()

    process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64")
    expect(() => decryptSecret(sealed)).toThrow()
  })

  it("refuses to run without a proper 32-byte key", () => {
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.from("short").toString("base64")
    expect(() => encryptSecret("x")).toThrow(/32 bytes/)
  })
})
