import { createCerebras } from "@ai-sdk/cerebras"
import { createGoogleGenerativeAI } from "@ai-sdk/google"
import { createGroq } from "@ai-sdk/groq"
import type { LanguageModelV4, LanguageModelV4CallOptions } from "@ai-sdk/provider"
import { retryAfterMs, withFallback, type FallbackModel } from "./fallback"
import { byHeadroom, noteHeaders, noteRefused } from "./headroom"

// Every free tier has its own per-minute and per-day budget, so chaining
// providers multiplies capacity: a 429 on one hops straight to the next.
// Providers only join the chain when their key is set.

interface ChainEntry {
  /** Shown in metrics, e.g. "groq/gpt-oss-120b". */
  label: string
  model: LanguageModelV4
  /** Google AI Studio's free tier may use prompts for training: never send it real Gmail/Calendar data. */
  trainsOnFreeTierData: boolean
  providerOptions: LanguageModelV4CallOptions["providerOptions"]
}

function buildChain(): ChainEntry[] {
  const chain: ChainEntry[] = []
  const groq = process.env.GROQ_API_KEY ? createGroq({ apiKey: process.env.GROQ_API_KEY }) : null
  const cerebras = process.env.CEREBRAS_API_KEY ? createCerebras({ apiKey: process.env.CEREBRAS_API_KEY }) : null
  const google = process.env.GOOGLE_GENERATIVE_AI_API_KEY ? createGoogleGenerativeAI({ apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY }) : null

  const groqModel = (id: string, reasoningEffort: "low" | "none") =>
    groq && chain.push({
      label: `groq/${id.split("/").pop()}`,
      model: groq(id),
      trainsOnFreeTierData: false,
      providerOptions: { groq: { reasoningEffort, parallelToolCalls: true } },
    })

  groqModel("openai/gpt-oss-120b", "low")
  if (cerebras) {
    chain.push({
      label: "cerebras/gpt-oss-120b",
      model: cerebras(process.env.CEREBRAS_MODEL || "gpt-oss-120b"),
      trainsOnFreeTierData: false,
      providerOptions: { cerebras: { reasoningEffort: "low" } },
    })
  }
  groqModel("openai/gpt-oss-20b", "low")
  // Qwen 3.8 27B was dropped from the default chain: as a fallback it made up calendar entries and
  // ignored tool results. A model can still be added at the end with GROQ_EXTRA_MODEL.
  if (process.env.GROQ_EXTRA_MODEL) groqModel(process.env.GROQ_EXTRA_MODEL, process.env.GROQ_EXTRA_MODEL.includes("gpt-oss") ? "low" : "none")
  if (google) {
    // The "-latest" alias follows Google's current Flash-Lite, so a model retirement
    // can't take Vaani down (a retired Groq model ID is what killed Vaani 1.0).
    const id = process.env.GEMINI_MODEL || "gemini-flash-lite-latest"
    chain.push({
      label: `google/${id}`,
      model: google(id),
      trainsOnFreeTierData: true,
      // Gemini 3.x rejects thinkingBudget: 0; "minimal" is the fastest, cheapest setting.
      providerOptions: { google: { thinkingConfig: { thinkingLevel: "minimal" } } },
    })
  }
  return chain
}

const CHAIN = buildChain()

export const PRIMARY_MODEL = CHAIN[0]?.label ?? "none"
export const LIGHT_MODEL = CHAIN.find((c) => c.label === "groq/gpt-oss-20b")?.label ?? PRIMARY_MODEL
export const MODEL_LABELS = CHAIN.map((c) => c.label)

/**
 * A fresh chain per request, so servedBy() reports this request's model.
 * With privateData (a real Google account), providers that may train on
 * free-tier prompts are left out.
 */
export function getModel(opts: { privateData: boolean; route?: "light" | "heavy"; background?: boolean; generateMs?: number }): FallbackModel {
  let entries = CHAIN.filter((c) => !(opts.privateData && c.trainsOnFreeTierData))
  // Work nobody is waiting on (sorting mail, summaries) never touches the big model: its per-minute
  // budget is kept for the call and the chat. When the rest are busy, it stops and tries next run.
  if (opts.background) {
    const small = entries.filter((e) => e.label !== "groq/gpt-oss-120b")
    if (small.length) entries = small
  }
  if (opts.route === "light") {
    // Same chain, small model first: the big model's quota is kept for hard turns
    // but still backs up the small one if it's rate limited.
    const light = entries.find((e) => e.label === "groq/gpt-oss-20b")
    if (light) entries = [light, ...entries.filter((e) => e !== light)]
  }
  if (entries.length === 0) throw new Error("No language model is configured")
  // A model whose per-minute budget can't take a call right now goes behind one that can.
  entries = byHeadroom(entries, (e) => e.label)
  return withFallback(
    entries.map((e) => e.model),
    {
      labels: entries.map((e) => e.label),
      prepare: (model, options) => {
        const entry = entries.find((e) => e.model === model)!
        return { ...options, providerOptions: { ...options.providerOptions, ...entry.providerOptions } }
      },
      ...(opts.background && { maxRateLimitWaitMs: 0 }),
      ...(opts.generateMs && { timeouts: { generateMs: opts.generateMs } }),
      onHeaders: (label, headers, refused, error) => (refused ? noteRefused(label, retryAfterMs(error)) : noteHeaders(label, headers)),
      onFallback: (from, to, error) =>
        console.warn(`[vaani] ${from} unavailable (${(error as { statusCode?: number }).statusCode}), falling back to ${to}`),
    },
  )
}

export const TRANSCRIPTION_MODEL_ID = process.env.VAANI_STT_MODEL || "whisper-large-v3-turbo"

export function getTranscriptionModel() {
  return createGroq({ apiKey: process.env.GROQ_API_KEY }).transcription(TRANSCRIPTION_MODEL_ID)
}
