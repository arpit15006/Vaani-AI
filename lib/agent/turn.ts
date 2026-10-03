// The decisions every turn makes before a model is asked, in one place for the web chat
// (lib/agent/run.ts) and the app (lib/server/call-agent.ts): answer by code at once, which
// tools to offer, and which look-up to do first. The two used to decide separately and
// drifted (the web never offered call_contact; the app sent every tool).

import type { QuickAnswer } from "@/lib/offline/answer"
import type { Workspace } from "@/lib/workspace/types"
import { asInstant, asPrefetch, recognised, type Prefetched } from "./prefetch"
import { selectToolsForText } from "./router"

export interface TurnPlan {
  /** Answered by code, no model at all. */
  instant: QuickAnswer | null
  /** The tools to offer the model. */
  offered: string[]
  /** The look-up done before the model is asked. */
  pre: Prefetched | null
}

export async function planTurn(opts: {
  /** What the user just said. */
  text: string
  /** The exchange before it (their last message, her last answer), so a short answer like "Both" keeps its context. */
  before: string[]
  /** Her last answer, when she asked something (small talk after a question isn't small talk). */
  lastAssistant?: string
  allTools: string[]
  /** Tools already in play in this conversation. */
  used: Set<string>
  workspace: Workspace
  timeZone: string
  now?: Date
  /** Shortcuts (instant answers, prefetch) off: a briefing in play, a change waiting, or switched off. */
  shortcuts: boolean
}): Promise<TurnPlan> {
  const offered = selectToolsForText([...opts.before, opts.text].join("\n"), opts.allTools, opts.used)
  if (!opts.shortcuts || !opts.text.trim()) return { instant: null, offered, pre: null }
  // One reading by the offline engine serves both shortcuts.
  const q = await recognised({ text: opts.text, workspace: opts.workspace, timeZone: opts.timeZone, now: opts.now })
  const instant = asInstant(opts.text, q, opts.lastAssistant)
  return instant ? { instant, offered, pre: null } : { instant: null, offered, pre: asPrefetch(opts.text, q) }
}
