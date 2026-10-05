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
/** Every model rate-limited, but one frees up within this long: wait for it instead of failing the turn. */
export const MAX_RATE_LIMIT_WAIT_MS = 8_000

/** How long a 429 asks to wait (Groq sends retry-after in seconds), or null. */
export function retryAfterMs(error: unknown): number | null {
  if (!APICallError.isInstance(error) || error.statusCode !== 429) return null
  const header = error.responseHeaders?.["retry-after"]
  const seconds = header === undefined ? NaN : Number(header)
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000)
  // Otherwise the message says "Please try again in 2.5s", "750ms" or (a day's budget) "7m26.4s".
  const m = /try again in ((?:[\d.]+(?:ms|h|m|s))+)/i.exec(error.message)
  if (!m) return null
  const unit: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }
  let ms = 0
  for (const [, n, u] of m[1].matchAll(/([\d.]+)(ms|h|m|s)/gi)) ms += Number(n) * unit[u.toLowerCase()]
  return ms
}


/** Every model's per-minute budget was spent (the SDK may wrap the 429 in a retry error). */
export function rateLimited(err: unknown): boolean {
  for (let e = err as { statusCode?: number; lastError?: unknown; cause?: unknown; message?: string } | undefined, i = 0; e && i < 4; i++) {
    if (e.statusCode === 429 || /rate limit|tokens per minute|\b429\b/i.test(e.message ?? "")) return true
    e = (e.lastError ?? e.cause) as typeof e
  }
  return false
}

export type FailureReason = "daily-limit" | "rate-limit" | "timeout" | "too-large" | "unreachable" | "model-error"

/**
 * Why a model turn failed, for the run log (so a pattern of failures can be fixed, not guessed at):
 * a day's or a minute's budget, a model too slow to start, a request too big, no connection, or anything else.
 */
export function failureReason(err: unknown): FailureReason {
  if (rateLimited(err)) {
    const wait = rateLimitWaitMs(err)
    return wait !== null && wait > 90_000 ? "daily-limit" : "rate-limit"
  }
  for (let e = err as { statusCode?: number; lastError?: unknown; cause?: unknown; message?: string; name?: string } | undefined, i = 0; e && i < 4; i++) {
    if (e instanceof ModelTimeoutError || e.name === "TimeoutError" || /didn't answer within|took too long|timed? ?out/i.test(e.message ?? "")) return "timeout"
    if (e.statusCode === 413 || /request too large/i.test(e.message ?? "")) return "too-large"
    if (/fetch failed|ECONN|ENOTFOUND|network/i.test(e.message ?? "")) return "unreachable"
    e = (e.lastError ?? e.cause) as typeof e
  }
  return "model-error"
}

/** How long the refusal behind an error (however wrapped) asks to wait, or null. */
export function rateLimitWaitMs(err: unknown): number | null {
  for (let e = err as { lastError?: unknown; cause?: unknown } | undefined, i = 0; e && i < 4; i++) {
    const ms = retryAfterMs(e)
    if (ms !== null) return ms
    e = (e.lastError ?? e.cause) as typeof e
  }
  return null
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error("Aborted"))
    const t = setTimeout(resolve, ms)
    signal?.addEventListener("abort", () => (clearTimeout(t), reject(signal.reason ?? new Error("Aborted"))), { once: true })
  })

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
    /** The longest wait for a rate limit to clear when every model is limited (0: never wait). */
    maxRateLimitWaitMs?: number
    /** The provider's response headers after each call (rate-limit headroom), and a refusal's. */
    onHeaders?: (label: string, headers: Record<string, string | undefined> | undefined, refused: boolean, error?: unknown) => void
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

  async function attempt<T>(call: (model: LanguageModelV4, options: LanguageModelV4CallOptions) => PromiseLike<T>, options: LanguageModelV4CallOptions, ms: number): Promise<T> {
    // A free tier's per-minute budget refills continuously: when every model is limited but one frees up
    // within a few seconds, a short wait beats "trouble thinking". Once per call.
    const maxWait = opts.maxRateLimitWaitMs ?? MAX_RATE_LIMIT_WAIT_MS
    const waits: (number | null)[] = []
    try {
      return await chain(call, options, ms, waits)
    } catch (error) {
      const soonest = waits.length === models.length && waits.every((w) => w !== null) ? Math.min(...(waits as number[])) : null
      if (soonest === null || soonest > maxWait || options.abortSignal?.aborted) throw error
      await sleep(soonest + 250, options.abortSignal)
      return chain(call, options, ms, [])
    }
  }

  async function chain<T>(call: (model: LanguageModelV4, options: LanguageModelV4CallOptions) => PromiseLike<T>, options: LanguageModelV4CallOptions, ms: number, waits: (number | null)[]) {
    let lastError: unknown
    for (let i = 0; i < models.length; i++) {
      // Skip models whose stream broke earlier in this request (but always keep the last one).
      if (demoted.has(i) && i < models.length - 1) continue
      const model = models[i]
      try {
        const prepared = opts.prepare ? opts.prepare(model, options) : options
        const result = await withDeadline(i, ms, (abortSignal) => call(model, { ...prepared, abortSignal }), options.abortSignal)
        served = label(i)
        opts.onHeaders?.(label(i), (result as { response?: { headers?: Record<string, string | undefined> } }).response?.headers, false)
        if (isStreamResult(result)) return { ...result, stream: result.stream.pipeThrough(watchForBreak(i)) } as T
        return result
      } catch (error) {
        lastError = error
        waits.push(retryAfterMs(error))
        if (APICallError.isInstance(error) && error.statusCode === 429) opts.onHeaders?.(label(i), error.responseHeaders, true, error)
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
