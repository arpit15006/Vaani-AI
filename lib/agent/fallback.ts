import { APICallError } from "ai"
import type { LanguageModelV4, LanguageModelV4CallOptions } from "@ai-sdk/provider"

/** Errors worth moving to the next model for: rate limits, provider outages, and a provider that can't be reached or answered too slowly. */
export function shouldFallBack(error: unknown): boolean {
  if (error instanceof ModelTimeoutError) return true
  if (!APICallError.isInstance(error)) return false
  const status = error.statusCode ?? 0
  // No status at all: the provider couldn't be reached (DNS, refused, reset); the SDK marks those retryable.
  if (status === 0) return error.isRetryable
  // 429: rate-limited. 413: too large for this model's per-request cap (the next may allow more). 408 and 5xx: outage.
  return status === 429 || status === 413 || status === 408 || status >= 500
}

/** A model that didn't start answering in time; the next one is tried. */
export class ModelTimeoutError extends Error {
  constructor(readonly model: string, readonly ms: number) {
    super(`${model} didn't answer within ${Math.round(ms / 1000)}s`)
  }
}

/** How long a model may take before it starts streaming, or to finish a non-streamed answer. */
export const STREAM_START_TIMEOUT_MS = 15_000
export const GENERATE_TIMEOUT_MS = 30_000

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
    /** Per-model limits: until a stream starts, and for a whole non-streamed answer. */
    timeouts?: { streamStartMs?: number; generateMs?: number }
  } = {},
): FallbackModel {
  if (models.length === 0) throw new Error("withFallback needs at least one model")
  const label = (i: number) => opts.labels?.[i] ?? models[i].modelId
  let served = label(0)
  const hops: { from: string; to: string; status?: number }[] = []
  const demoted = new Set<number>()

  /**
   * One model, with a deadline: a hung provider (accepted the connection, never answers) is abandoned
   * so the next model gets a chance before the route's own time limit cuts the whole turn off. For a
   * stream the deadline only covers the start; once it streams, it runs on the caller's signal alone.
   */
  async function withDeadline<T>(i: number, ms: number, run: (signal: AbortSignal) => PromiseLike<T>, outer?: AbortSignal): Promise<T> {
    if (outer?.aborted) throw outer.reason ?? new Error("Aborted")
    const controller = new AbortController()
    const forward = () => controller.abort(outer?.reason)
    outer?.addEventListener("abort", forward, { once: true })
    let timedOut = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true
        controller.abort(new ModelTimeoutError(label(i), ms))
        reject(new ModelTimeoutError(label(i), ms))
      }, ms)
    })
    try {
      // The caller's signal stays forwarded after a stream starts, so stopping the turn still stops it.
      return await Promise.race([run(controller.signal), deadline])
    } catch (error) {
      outer?.removeEventListener("abort", forward)
      throw timedOut && !outer?.aborted ? new ModelTimeoutError(label(i), ms) : error
    } finally {
      clearTimeout(timer)
    }
  }

  async function attempt<T>(call: (model: LanguageModelV4, options: LanguageModelV4CallOptions) => PromiseLike<T>, options: LanguageModelV4CallOptions, ms: number) {
    let lastError: unknown
    for (let i = 0; i < models.length; i++) {
      // Skip models whose stream broke earlier in this request (but always keep the last one).
      if (demoted.has(i) && i < models.length - 1) continue
      const model = models[i]
      try {
        const prepared = opts.prepare ? opts.prepare(model, options) : options
        const result = await withDeadline(i, ms, (abortSignal) => call(model, { ...prepared, abortSignal }), options.abortSignal)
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
    doGenerate: (options) => attempt((m, o) => m.doGenerate(o), options, opts.timeouts?.generateMs ?? GENERATE_TIMEOUT_MS),
    doStream: (options) => attempt((m, o) => m.doStream(o), options, opts.timeouts?.streamStartMs ?? STREAM_START_TIMEOUT_MS),
    servedBy: () => served,
    hops: () => [...hops],
  }
}

function isStreamResult(r: unknown): r is { stream: ReadableStream } {
  return typeof r === "object" && r !== null && "stream" in r && (r as { stream: unknown }).stream instanceof ReadableStream
}
