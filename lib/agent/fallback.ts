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
 * arrive before the first token. A model whose stream breaks midway (e.g. Groq's
 * "Failed to call a function" when a small model emits a malformed tool call)
 * is demoted for the rest of the request, so the SDK's step retry
 * (streamRetries) goes to the next model instead of the same broken one.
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
  const demoted = new Set<number>()

  async function attempt<T>(call: (model: LanguageModelV4, options: LanguageModelV4CallOptions) => PromiseLike<T>, options: LanguageModelV4CallOptions) {
    let lastError: unknown
    for (let i = 0; i < models.length; i++) {
      // Skip models whose stream broke earlier in this request (but always keep the last one).
      if (demoted.has(i) && i < models.length - 1) continue
      const model = models[i]
      try {
        const result = await call(model, opts.prepare ? opts.prepare(model, options) : options)
        served = label(i)
        if (isStreamResult(result)) return { ...result, stream: result.stream.pipeThrough(watchForBreak(i)) } as T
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

  /** Passes stream parts through; an error part demotes the model that produced it. */
  function watchForBreak(i: number) {
    return new TransformStream<{ type: string; error?: unknown }, { type: string; error?: unknown }>({
      transform(part, controller) {
        if (part.type === "error" && i < models.length - 1 && !demoted.has(i)) {
          demoted.add(i)
          hops.push({ from: label(i), to: label(i + 1), status: APICallError.isInstance(part.error) ? part.error.statusCode : undefined })
          opts.onFallback?.(label(i), label(i + 1), part.error)
        }
        controller.enqueue(part)
      },
    })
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

function isStreamResult(r: unknown): r is { stream: ReadableStream } {
  return typeof r === "object" && r !== null && "stream" in r && (r as { stream: unknown }).stream instanceof ReadableStream
}
