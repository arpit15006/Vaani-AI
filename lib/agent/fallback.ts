import { APICallError } from "ai"
import type { LanguageModelV4, LanguageModelV4CallOptions } from "@ai-sdk/provider"

/** Errors worth moving to the next model for: rate limits and provider outages. */
export function shouldFallBack(error: unknown): boolean {
  if (!APICallError.isInstance(error)) return false
  const status = error.statusCode ?? 0
  // 429: rate-limited. 413: too large for this model's per-request cap (the next may allow more). 5xx: outage.
  return status === 429 || status === 413 || status >= 500
}

export interface FallbackModel extends LanguageModelV4 {
  /** Model id that served the most recent call. */
  servedBy(): string
  /** Every hop taken so far on this instance (one instance per request). */
  hops(): { from: string; to: string; status?: number }[]
}

/**
 * Tries each model in order and moves on immediately when one is rate-limited
 * or down. On Groq's free tier every model has its own per-minute and per-day
 * token budget, so a chain multiplies capacity instead of waiting out a 429.
 *
 * Only the request is retried, never a half-streamed response: 429s and 5xxs
 * arrive before the first token.
 */
export function withFallback(
  models: LanguageModelV4[],
  opts: {
    /** Display names, parallel to models (defaults to modelId). */
    labels?: string[]
    prepare?: (model: LanguageModelV4, options: LanguageModelV4CallOptions) => LanguageModelV4CallOptions
    onFallback?: (from: string, to: string, error: unknown) => void
  } = {},
): FallbackModel {
  if (models.length === 0) throw new Error("withFallback needs at least one model")
  const label = (i: number) => opts.labels?.[i] ?? models[i].modelId
  let served = label(0)
  const hops: { from: string; to: string; status?: number }[] = []

  async function attempt<T>(call: (model: LanguageModelV4, options: LanguageModelV4CallOptions) => PromiseLike<T>, options: LanguageModelV4CallOptions) {
    let lastError: unknown
    for (let i = 0; i < models.length; i++) {
      const model = models[i]
      try {
        const result = await call(model, opts.prepare ? opts.prepare(model, options) : options)
        served = label(i)
        return result
      } catch (error) {
        lastError = error
        const next = models[i + 1]
        if (!next || !shouldFallBack(error) || options.abortSignal?.aborted) throw error
        hops.push({ from: label(i), to: label(i + 1), status: APICallError.isInstance(error) ? error.statusCode : undefined })
        opts.onFallback?.(label(i), label(i + 1), error)
      }
    }
    throw lastError
  }

  return {
    specificationVersion: "v4",
    provider: "fallback",
    modelId: models.map((m) => m.modelId).join(" > "),
    supportedUrls: models[0].supportedUrls,
    doGenerate: (options) => attempt((m, o) => m.doGenerate(o), options),
    doStream: (options) => attempt((m, o) => m.doStream(o), options),
    servedBy: () => served,
    hops: () => [...hops],
  }
}
