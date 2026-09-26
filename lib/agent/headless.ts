import { generateText, isStepCount, type LanguageModel, type ToolSet } from "ai"
import { contextNote, INSTRUCTIONS } from "./instructions"
import type { Workspace } from "@/lib/workspace/types"

const HEADLESS = `

You are running in the background (a scheduled routine); nobody is chatting. Do the task with your tools, then write the result as a short notification: at most two sentences, no questions back. Changes you call become requests the user approves later in the app, so say you've asked for their OK, never that it's done.`

/**
 * One agent run with no one watching: same instructions and tools as the
 * chat, but every write is a proposal (see proposingTools) and the answer is
 * a notification, not a conversation.
 */
export async function runHeadless(opts: {
  model: LanguageModel
  providerOptions?: Parameters<typeof generateText>[0]["providerOptions"]
  tools: ToolSet
  workspace: Workspace
  timeZone: string
  task: string
  notes?: string[]
  now?: Date
}) {
  const owner = opts.workspace.owner()
  const context = [contextNote({ timeZone: opts.timeZone, ownerName: owner.name, ownerEmail: owner.email, demo: opts.workspace.kind === "demo" }, opts.now), ...(opts.notes ?? [])].join(" ")
  const result = await generateText({
    model: opts.model,
    instructions: INSTRUCTIONS + HEADLESS,
    messages: [{ role: "user", content: `${context}\n\nTask: ${opts.task}` }],
    tools: opts.tools,
    stopWhen: isStepCount(6),
    maxOutputTokens: 800,
    maxRetries: 1,
    providerOptions: opts.providerOptions,
  })
  return {
    text: result.text.trim(),
    toolCalls: result.steps.flatMap((s) => s.toolCalls.map((c) => c.toolName)),
    tokens: (result.totalUsage.inputTokens ?? 0) + (result.totalUsage.outputTokens ?? 0),
  }
}
