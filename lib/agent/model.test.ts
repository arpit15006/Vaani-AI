import { afterEach, describe, expect, it, vi } from "vitest"

async function freshModelModule(env: Record<string, string | undefined>) {
  vi.resetModules()
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v ?? "")
  return import("./model")
}

describe("model chain", () => {
  afterEach(() => vi.unstubAllEnvs())

  it("orders providers and only includes those with keys", async () => {
    const m = await freshModelModule({ GROQ_API_KEY: "g", CEREBRAS_API_KEY: "", GOOGLE_GENERATIVE_AI_API_KEY: "k" })
    expect(m.MODEL_LABELS).toEqual(["groq/gpt-oss-120b", "groq/gpt-oss-20b", "google/gemini-flash-lite-latest"])
    const extra = await freshModelModule({ GROQ_API_KEY: "g", GROQ_EXTRA_MODEL: "qwen/qwen3.8-27b", GOOGLE_GENERATIVE_AI_API_KEY: "" })
    expect(extra.MODEL_LABELS).toEqual(["groq/gpt-oss-120b", "groq/gpt-oss-20b", "groq/qwen3.8-27b"])
    const withCerebras = await freshModelModule({ GROQ_API_KEY: "g", CEREBRAS_API_KEY: "c", GOOGLE_GENERATIVE_AI_API_KEY: "" })
    expect(withCerebras.MODEL_LABELS[1]).toBe("cerebras/gpt-oss-120b")
  })

  it("never sends real Gmail/Calendar data to a provider that may train on free-tier prompts", async () => {
    const m = await freshModelModule({ GROQ_API_KEY: "g", GOOGLE_GENERATIVE_AI_API_KEY: "k" })
    expect(m.getModel({ privateData: true }).modelId).not.toContain("gemini")
    expect(m.getModel({ privateData: false }).modelId).toContain("gemini")
  })

  it("refuses private data when the only configured provider trains on it", async () => {
    const m = await freshModelModule({ GROQ_API_KEY: "", GOOGLE_GENERATIVE_AI_API_KEY: "k" })
    expect(() => m.getModel({ privateData: true })).toThrow(/No language model/)
  })
})
