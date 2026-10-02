import type { LanguageModelV4StreamPart } from "@ai-sdk/provider"
import { simulateReadableStream } from "ai"
import { MockLanguageModelV4 } from "ai/test"

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
}

export type ScriptedTurn = { toolCalls: { name: string; input: object }[] } | { text: string }

/** A model for generateText tests: each call plays the next scripted turn and records its prompt. */
export function scriptedGenerateModel(turns: ScriptedTurn[]) {
  let call = 0
  const prompts: unknown[] = []
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      prompts.push(options.prompt)
      const turn = turns[call++]
      if (!turn) throw new Error(`Model called more times than scripted (${call})`)
      return "text" in turn
        ? { content: [{ type: "text" as const, text: turn.text }], finishReason: { unified: "stop" as const, raw: undefined }, usage, warnings: [] }
        : {
            content: turn.toolCalls.map((c, i) => ({ type: "tool-call" as const, toolCallId: `call_${call}_${i}`, toolName: c.name, input: JSON.stringify(c.input) })),
            finishReason: { unified: "tool-calls" as const, raw: undefined },
            usage,
            warnings: [],
          }
    },
  })
  return { model, calls: () => call, prompts }
}

/** A model for streamText tests: each call plays the next scripted turn and records its prompt. */
export function scriptedStreamModel(turns: ScriptedTurn[]) {
  let call = 0
  const prompts: unknown[] = []
  /** The tool names each call offered the model. */
  const toolNames: string[][] = []
  const model = new MockLanguageModelV4({
    doStream: async (options) => {
      prompts.push(options.prompt)
      toolNames.push((options.tools ?? []).map((t) => t.name))
      const turn = turns[call++]
      if (!turn) throw new Error(`Model called more times than scripted (${call})`)
      const chunks: LanguageModelV4StreamPart[] =
        "text" in turn
          ? [
              { type: "text-start" as const, id: "t" },
              // In a few pieces, like a real stream.
              ...(turn.text.match(/[\s\S]{1,12}/g) ?? []).map((delta) => ({ type: "text-delta" as const, id: "t", delta })),
              { type: "text-end" as const, id: "t" },
              { type: "finish" as const, finishReason: { unified: "stop" as const, raw: undefined }, usage },
            ]
          : [
              ...turn.toolCalls.map((c, i) => ({ type: "tool-call" as const, toolCallId: `call_${call}_${i}`, toolName: c.name, input: JSON.stringify(c.input) })),
              { type: "finish" as const, finishReason: { unified: "tool-calls" as const, raw: undefined }, usage },
            ]
      return { stream: simulateReadableStream({ chunks }) }
    },
  })
  return { model, calls: () => call, prompts, toolNames }
}
