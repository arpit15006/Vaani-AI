import type { ObjectId } from "mongodb"
import type { VaaniUIMessage } from "@/lib/agent/types"
import type { CalendarEvent, DemoState } from "@/lib/workspace/types"
import type { GoogleLink } from "@/lib/google/oauth"

/** An anonymous visitor. Holds their private sandbox; expires after inactivity. */
export interface SessionDoc {
  _id: string
  timeZone: string
  workspace: DemoState
  /** Bumped on every sandbox save; lets a finishing turn detect that an Undo happened meanwhile. */
  workspaceVersion?: number
  /** Set when the visitor connected their real Google account. */
  google?: GoogleLink
  createdAt: Date
  lastSeenAt: Date
  expiresAt: Date
}

export type WorkspaceMode = "demo" | "google"

/** A conversation, stored in the AI SDK's UI message format. */
export interface ChatDoc {
  _id: string
  sessionId: string
  /** Which workspace the chat ran against; switching workspace starts a new chat. */
  mode?: WorkspaceMode
  title: string
  messages: VaaniUIMessage[]
  createdAt: Date
  updatedAt: Date
  expiresAt: Date
}

/** One agent turn, for real latency / token / tool metrics. */
export interface RunDoc {
  _id?: ObjectId
  sessionId: string
  chatId: string
  model: string
  durationMs: number
  inputTokens: number | null
  outputTokens: number | null
  tools: { name: string; state: string }[]
  outcome: "completed" | "awaiting-approval" | "error" | "aborted" | "unverified-claim"
  createdAt: Date
  expiresAt: Date
}

/** Fixed-window counter; _id is "<bucket>:<key>:<window>". */
export interface RateLimitDoc {
  _id: string
  count: number
  expiresAt: Date
}

/** Cached tool results (weather, web search) keyed by a normalised request. */
export interface ToolCacheDoc {
  _id: string
  value: unknown
  expiresAt: Date
}

export type ActionTool = "create_event" | "update_event" | "delete_event" | "send_email"
export type ActionStatus = "done" | "undone" | "scheduled" | "sending" | "sent" | "cancelled" | "failed"

/** One change Vaani made, with enough state to reverse it (or, for email, to send it later). */
export interface ActionDoc {
  _id: string
  sessionId: string
  mode: WorkspaceMode
  tool: ActionTool
  status: ActionStatus
  before?: CalendarEvent
  after?: CalendarEvent
  email?: { to: string; subject: string; body: string }
  sendAt?: Date
  error?: string
  createdAt: Date
  updatedAt: Date
  expiresAt: Date
}

/** Something the user asked Vaani to remember. Owner is "session:<id>" (demo) or "google:<sub>" (persists across sessions). */
export interface MemoryDoc {
  _id: string
  owner: string
  text: string
  createdAt: Date
  updatedAt: Date
  expiresAt?: Date
}

/** One run of the agent eval suite (scripts/eval.mjs). */
export interface EvalRunDoc {
  _id?: ObjectId
  createdAt: Date
  commit: string | null
  passed: number
  total: number
  tokens: number
  byCategory: Record<string, { passed: number; total: number }>
  results: { id: string; category: string; pass: boolean; detail?: string; ms: number; tokens: number }[]
}
