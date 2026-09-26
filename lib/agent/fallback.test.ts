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
