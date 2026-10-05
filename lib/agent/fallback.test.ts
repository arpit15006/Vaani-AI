import { describe, expect, it } from "vitest"
import { APICallError, simulateReadableStream, streamText } from "ai"
import { MockLanguageModelV4 } from "ai/test"
import type { LanguageModelV4CallOptions } from "@ai-sdk/provider"
import { withFallback } from "./fallback"

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
}

function answering(id: string, text: string, seen?: LanguageModelV4CallOptions[]) {
  return new MockLanguageModelV4({
    modelId: id,
    doStream: async (options) => {
      seen?.push(options)
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: "text-start", id: "t" },
            { type: "text-delta", id: "t", delta: text },
            { type: "text-end", id: "t" },
            { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage },
          ],
        }),
      }
    },
  })
}

function failing(id: string, statusCode: number) {
  return new MockLanguageModelV4({
    modelId: id,
    doStream: async () => {
      throw new APICallError({ message: `HTTP ${statusCode}`, url: "https://api.groq.com", requestBodyValues: {}, statusCode, isRetryable: statusCode === 429 })
    },
  })
}

/** Starts answering, then the provider aborts the stream (Groq's "Failed to call a function"). */
function breaking(id: string, calls: { n: number }) {
  return new MockLanguageModelV4({
    modelId: id,
    doStream: async () => {
      calls.n++
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: "text-start", id: "t" },
            { type: "text-delta", id: "t", delta: "I'll block a 30-" },
            { type: "error", error: new APICallError({ message: "Failed to call a function", url: "https://api.groq.com", requestBodyValues: {}, statusCode: 400 }) },
          ],
        }),
      }
    },
  })
}

describe("withFallback", () => {
  it("moves to the next model on a rate limit and reports who answered", async () => {
    const hops: string[] = []
    const model = withFallback([failing("big", 429), failing("mid", 503), answering("small", "hi")], {
      onFallback: (from, to) => hops.push(`${from}->${to}`),
    })
    const result = streamText({ model, prompt: "x", maxRetries: 0 })
    expect(await result.text).toBe("hi")
    expect(hops).toEqual(["big->mid", "mid->small"])
    expect(model.servedBy()).toBe("small")
  })

  it("a model whose stream breaks midway is demoted, so the step retry uses the next model", async () => {
    const calls = { n: 0 }
    const hops: string[] = []
    const model = withFallback([breaking("qwen", calls), answering("gemini", "Done, added.")], { onFallback: (from, to) => hops.push(`${from}->${to}`) })
    const result = streamText({ model, prompt: "x", maxRetries: 0, streamRetries: 1 })
    expect(await result.text).toContain("Done, added.")
    expect(calls.n).toBe(1) // the broken model isn't asked again
    expect(hops).toEqual(["qwen->gemini"])
    expect(model.servedBy()).toBe("gemini")
  })

  it("does not paper over real request errors", async () => {
    const model = withFallback([failing("big", 400), answering("small", "should not run")])
    const errors: unknown[] = []
    const result = streamText({ model, prompt: "x", maxRetries: 0, onError: ({ error }) => void errors.push(error) })
    await result.consumeStream()
    expect(errors).toHaveLength(1)
    expect(APICallError.isInstance(errors[0]) && errors[0].statusCode).toBe(400)
  })

  it("lets each model get its own call options", async () => {
    const seen: LanguageModelV4CallOptions[] = []
    const model = withFallback([failing("gpt", 429), answering("qwen", "ok", seen)], {
      prepare: (m, o) => ({ ...o, providerOptions: { groq: { reasoningEffort: m.modelId === "qwen" ? "none" : "low" } } }),
    })
    await streamText({ model, prompt: "x", maxRetries: 0 }).consumeStream()
    expect(seen[0].providerOptions?.groq?.reasoningEffort).toBe("none")
  })
})

describe("withFallback when a provider is down or hangs", () => {
  it("moves on when the provider can't be reached at all (no status code)", async () => {
    const down = new MockLanguageModelV4({
      modelId: "groq",
      doStream: async () => {
        throw new APICallError({ message: "Cannot connect to API: getaddrinfo ENOTFOUND api.groq.com", url: "https://api.groq.com", requestBodyValues: {}, isRetryable: true })
      },
    })
    const model = withFallback([down, answering("cerebras", "Hello")])
    const result = streamText({ model, prompt: "hi", maxRetries: 0 })
    expect(await result.text).toBe("Hello")
    expect(model.servedBy()).toBe("cerebras")
    expect(model.hops()).toEqual([{ from: "groq", to: "cerebras", status: undefined }])
  })

  it("abandons a model that never starts answering, and the next one answers", async () => {
    let aborted = false
    const hung = new MockLanguageModelV4({
      modelId: "groq",
      doStream: (options) =>
        new Promise((_, reject) => {
          options.abortSignal?.addEventListener("abort", () => {
            aborted = true
            reject(options.abortSignal!.reason)
          })
        }),
    })
    const model = withFallback([hung, answering("cerebras", "Here")], { timeouts: { streamStartMs: 50 } })
    const result = streamText({ model, prompt: "hi", maxRetries: 0 })
    expect(await result.text).toBe("Here")
    expect(aborted).toBe(true)
    expect(model.hops()[0]).toMatchObject({ from: "groq", to: "cerebras" })
  })

  it("a non-streamed answer that takes too long fails over too; the caller's own abort never does", async () => {
    const slow = new MockLanguageModelV4({ modelId: "slow", doGenerate: () => new Promise(() => {}) })
    const quick = new MockLanguageModelV4({
      modelId: "quick",
      doGenerate: async () => ({ content: [{ type: "text", text: "ok" }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] }),
    })
    const model = withFallback([slow, quick], { timeouts: { generateMs: 50 } })
    const out = await model.doGenerate({ prompt: [{ role: "user", content: [{ type: "text", text: "hi" }] }] })
    expect(out.content).toEqual([{ type: "text", text: "ok" }])
    const stopped = new AbortController()
    stopped.abort()
    const never = withFallback([new MockLanguageModelV4({ modelId: "a", doGenerate: (o) => new Promise((_, r) => o.abortSignal?.addEventListener("abort", () => r(new Error("aborted")))) }), quick], { timeouts: { generateMs: 5000 } })
    await expect(never.doGenerate({ prompt: [], abortSignal: stopped.signal })).rejects.toThrow()
  })
})

describe("when every model is rate-limited", () => {
  /** Limited on the first call (asking to wait `retryAfterS`), answering after that. */
  function limitedOnce(id: string, retryAfterS: number, text: string) {
    let calls = 0
    const ok = answering(id, text)
    return new MockLanguageModelV4({
      modelId: id,
      doStream: async (options) => {
        if (calls++ === 0)
          throw new APICallError({ message: "Rate limit reached for model on tokens per minute (TPM)", url: "https://api.groq.com", requestBodyValues: {}, statusCode: 429, responseHeaders: { "retry-after": String(retryAfterS) }, isRetryable: true })
        return ok.doStream(options)
      },
    })
  }

  it("waits for the first one to free up when it's only seconds away", async () => {
    const model = withFallback([limitedOnce("big", 5, "big"), limitedOnce("small", 0.2, "small")], { maxRateLimitWaitMs: 1_000 })
    const started = Date.now()
    const result = streamText({ model, prompt: "hi", maxRetries: 0 })
    expect(await result.text).toBe("big")
    expect(Date.now() - started).toBeGreaterThanOrEqual(200)
  })

  it("doesn't wait when the soonest is too far off", async () => {
    const model = withFallback([limitedOnce("big", 40, "big"), limitedOnce("small", 30, "small")], { maxRateLimitWaitMs: 1_000 })
    const result = streamText({ model, prompt: "hi", maxRetries: 0, onError: () => {} })
    await expect(result.text).rejects.toThrow()
  })
})

describe("reading how long a rate limit asks to wait", () => {
  const limited = (message: string, headers?: Record<string, string>) =>
    new APICallError({ message, url: "https://api.groq.com", requestBodyValues: {}, statusCode: 429, responseHeaders: headers, isRetryable: true })
  it("from the header, or from the message in any of Groq's forms", async () => {
    const { retryAfterMs } = await import("./fallback")
    expect(retryAfterMs(limited("x", { "retry-after": "3" }))).toBe(3000)
    expect(retryAfterMs(limited("Please try again in 2.5s."))).toBe(2500)
    expect(retryAfterMs(limited("Please try again in 750ms."))).toBe(750)
    expect(retryAfterMs(limited("Please try again in 7m26.4s. Need more tokens?"))).toBe(446_400)
    expect(retryAfterMs(limited("Rate limited"))).toBeNull()
  })
})

describe("what she says when every model refused", () => {
  it("a breather for a minute's limit, the real wait for a day's", async () => {
    const { busyLine } = await import("@/lib/server/call-agent")
    const { rateLimitWaitMs } = await import("./fallback")
    const daily = new APICallError({ message: "Rate limit reached ... on tokens per day (TPD) ... Please try again in 9m44.928s.", url: "u", requestBodyValues: {}, statusCode: 429, isRetryable: true })
    const wrapped = Object.assign(new Error("Failed after 2 attempts"), { lastError: daily })
    expect(rateLimitWaitMs(wrapped)).toBe(584_928)
    expect(busyLine(rateLimitWaitMs(wrapped))).toContain("about 10 minutes")
    expect(busyLine(2_000)).toContain("about a minute")
    expect(busyLine(null)).toContain("about a minute")
  })
})

describe("why a turn failed", () => {
  it("names the reason the run log records", async () => {
    const { failureReason, ModelTimeoutError } = await import("./fallback")
    const err = (statusCode: number, message: string) => new APICallError({ message, url: "u", requestBodyValues: {}, statusCode, isRetryable: true })
    expect(failureReason(err(429, "Rate limit reached ... tokens per minute (TPM) ... Please try again in 2.1s."))).toBe("rate-limit")
    expect(failureReason(err(429, "Rate limit reached ... tokens per day (TPD) ... Please try again in 9m44.9s."))).toBe("daily-limit")
    expect(failureReason(new ModelTimeoutError("groq/gpt-oss-120b", 15_000))).toBe("timeout")
    expect(failureReason(Object.assign(new Error("Failed after 2 attempts"), { lastError: err(413, "Request too large") }))).toBe("too-large")
    expect(failureReason(new Error("fetch failed"))).toBe("unreachable")
    expect(failureReason(err(500, "Internal error"))).toBe("model-error")
  })
})
