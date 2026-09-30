import { describe, expect, it } from "vitest"
import { MockLanguageModelV4 } from "ai/test"
import { DemoWorkspace, seedDemoState } from "@/lib/workspace/demo"
import { runHeadless } from "./headless"

describe("runHeadless", () => {
  it("hands its abort signal to the model call", async () => {
    let seen: AbortSignal | undefined
    const model = new MockLanguageModelV4({
      doGenerate: async (options) => {
        seen = options.abortSignal
        return {
          content: [{ type: "text" as const, text: "Done." }],
          finishReason: { unified: "stop" as const, raw: undefined },
          usage: { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } },
          warnings: [],
        }
      },
    })
    const controller = new AbortController()
    const workspace = new DemoWorkspace(seedDemoState("Asia/Kolkata"), "Asia/Kolkata")
    expect((await runHeadless({ model, tools: {}, workspace, timeZone: "Asia/Kolkata", task: "Summarise my day", abortSignal: controller.signal })).text).toBe("Done.")
    controller.abort()
    expect(seen?.aborted).toBe(true)
  })
})
