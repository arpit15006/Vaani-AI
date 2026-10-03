import type { InferUITools, UIMessage } from "ai"
import type { VaaniTools } from "./tools"
import type { DemoState } from "@/lib/workspace/types"

/** One model call in the agent loop. */
export interface TraceStep {
  model: string
  ms: number
  inputTokens?: number
  outputTokens?: number
  finishReason?: string
  toolCallIds: string[]
  /** First step after the user answered an approval card. */
  resumed?: boolean
}

/** Everything the "Why?" panel shows; tool inputs/outputs come from the message parts. */
export interface VaaniTrace {
  steps: TraceStep[]
  toolMs: Record<string, number>
  fallbacks: { from: string; to: string; status?: number }[]
  /** Which model tier the router picked for this request, and why. */
  route?: { route: "light" | "heavy"; reason: string }
  /** How many tool schemas were sent to the model, of how many exist. */
  tools?: { offered: number; total: number }
  /** Answered by the offline intent model instead of an LLM, and why. */
  quick?: { intent: string; confidence: number; why: "rate-limited" | "daily-budget" | "instant" }
  /** The look-up done by code before the model was asked (one model call instead of two). */
  prefetched?: string
}

export interface VaaniMetadata {
  model?: string
  startedAt?: number
  durationMs?: number
  inputTokens?: number
  outputTokens?: number
  trace?: VaaniTrace
  /** A user message that was spoken and transcribed, so words may be misheard. */
  voice?: boolean
}

export type VaaniDataParts = {
  workspace: DemoState
}

export type VaaniUIMessage = UIMessage<VaaniMetadata, VaaniDataParts, InferUITools<VaaniTools>>
