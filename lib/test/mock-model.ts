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
