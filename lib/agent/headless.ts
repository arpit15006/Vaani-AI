import { generateText, isStepCount, type LanguageModel, type ToolSet } from "ai"
import { contextNote, INSTRUCTIONS } from "./instructions"
import type { Workspace } from "@/lib/workspace/types"

const HEADLESS = `

You are running in the background (a scheduled routine); nobody is chatting. Do the task with your tools, then write the result as a short notification: at most two sentences, no questions back. Changes you call become requests the user approves later in the app, so say you've asked for their OK, never that it's done.`

const ON_CALL = `

You are on the morning phone call with the user, speaking out loud; they just asked you something. Do it with your tools, then answer in one or two short spoken sentences: no markdown, lists, links or email addresses, and no questions back. Changes you call become drafts the user approves on their phone right after the call, so say you've drafted it for their OK, never that it's done. If you can't do it, say so in one sentence.`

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
  /** "call": spoken on the morning call, rather than a notification. */
  style?: "notification" | "call"
  /** Stops the run (e.g. a timeout on the call). */
  abortSignal?: AbortSignal
}) {
  const owner = opts.workspace.owner()
  const context = [contextNote({ timeZone: opts.timeZone, ownerName: owner.name, ownerEmail: owner.email, demo: opts.workspace.kind === "demo" }, opts.now), ...(opts.notes ?? [])].join(" ")
  const result = await generateText({
    model: opts.model,
    instructions: INSTRUCTIONS + (opts.style === "call" ? ON_CALL : HEADLESS),
    messages: [{ role: "user", content: `${context}\n\nTask: ${opts.task}` }],
    tools: opts.tools,
    stopWhen: isStepCount(6),
    maxOutputTokens: 800,
    maxRetries: 1,
    providerOptions: opts.providerOptions,
    abortSignal: opts.abortSignal,
  })
  return {
    text: result.text.trim(),
    toolCalls: result.steps.flatMap((s) => s.toolCalls.map((c) => c.toolName)),
    tokens: (result.totalUsage.inputTokens ?? 0) + (result.totalUsage.outputTokens ?? 0),
  }
}
