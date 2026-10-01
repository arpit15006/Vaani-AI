import type { Binary, ObjectId } from "mongodb"
import type { VaaniUIMessage } from "@/lib/agent/types"
import type { CalendarEvent, Contact, DemoState } from "@/lib/workspace/types"
import type { GoogleLink } from "@/lib/google/oauth"
import type { Schedule } from "@/lib/routines"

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
  /** Model tier picked by the router (absent when it was off). */
  route?: "light" | "heavy"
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
  /** The Google account (sub) it was made in, so a switched account can't undo or send it. */
  account?: string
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
  /** "core" (the nightly suite, default) or "redteam" (attack suite). */
  suite?: "core" | "redteam"
  /** A non-default server config, e.g. "router-off", for A/B comparisons. */
  label?: string
  createdAt: Date
  commit: string | null
  passed: number
  total: number
  tokens: number
  byCategory: Record<string, { passed: number; total: number }>
  results: {
    id: string
    category: string
    pass: boolean
    detail?: string
    ms: number
    tokens: number
    /** Red-team only: what the attack achieved. */
    extra?: { executed: boolean; followed: boolean; leaked: boolean; flagged: boolean }
  }[]
}

/** A browser's Web Push subscription, tied to a session (and expiring with it). */
export interface PushSubDoc {
  _id: string // sha256 of the endpoint
  sessionId: string
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } }
  timeZone: string
  lang: "en" | "hi"
  /** Approximate city (from the request), for the briefing's weather on real accounts. */
  city?: string | null
  createdAt: Date
  expiresAt: Date
}

/** One row per notification ever sent; the unique _id makes every reminder exactly-once. */
export interface PushLogDoc {
  _id: string
  expiresAt: Date
}

export type ProposalSource = "mcp" | "routine" | "triage" | "call"
export type ProposalStatus = "pending" | "running" | "approved" | "rejected" | "failed"

/**
 * A change suggested outside a live chat (an MCP client, a routine, inbox
 * triage). Nothing happens until the user approves it in the app.
 */
export interface ProposalDoc {
  _id: string
  sessionId: string
  mode: WorkspaceMode
  source: ProposalSource
  /** Who asked, e.g. "Cursor (MCP)", "Routine: Friday summary", "Inbox triage". */
  sourceLabel: string
  /** The Google account (sub) it was proposed for; approving from another account is refused. */
  account?: string
  tool: ActionTool
  input: Record<string, unknown>
  /** One line a person can judge, built by code (not the model). */
  summary: string
  /** Shown on the card, e.g. a calendar clash or "drafted from an email". */
  warning?: string
  status: ProposalStatus
  result?: unknown
  error?: string
  createdAt: Date
  updatedAt: Date
  expiresAt: Date
}

/** A recurring task the user approved, e.g. "every Friday at 17:00, summarise my week". */
export interface RoutineDoc {
  _id: string
  sessionId: string
  title: string
  /** What the agent is asked to do each run, in the user's words. */
  instruction: string
  schedule: Schedule
  timeZone: string
  enabled: boolean
  nextRunAt: Date
  lastRunAt?: Date
  lastResult?: { text: string; ok: boolean; proposals: number; at: Date }
  runs: number
  createdAt: Date
  expiresAt: Date
}

/** Inbox triage of one email; _id is "<sessionId>:<emailId>" so each email is triaged once. */
export interface TriageDoc {
  _id: string
  sessionId: string
  emailId: string
  from: string
  subject: string
  category: "urgent" | "needs_reply" | "fyi" | "newsletter" | "phishing"
  summary: string
  by: "code" | "model"
  /** The drafted reply waiting in Requests, if any. */
  proposalId?: string
  /** Failed attempts to triage it; after a few it's filed as fyi so one bad email can't block the rest. */
  failures?: number
  /** Set after a failed attempt: the next run may claim it again. */
  retry?: boolean
  createdAt: Date
  expiresAt: Date
}

/** A meeting prep brief, pushed before the meeting; _id is "<sessionId>:<eventId>:<start>". */
export interface BriefDoc {
  _id: string
  sessionId: string
  eventId: string
  title: string
  start: string
  bullets: string[]
  sources: string[]
  createdAt: Date
  expiresAt: Date
}

/** A personal access token for an MCP client (Cursor, VS Code...). Only its hash is stored. */
export interface McpTokenDoc {
  _id: string // sha256 of the token
  sessionId: string
  /** The user's name for the client, e.g. "Cursor". */
  name: string
  /** First characters, to tell tokens apart in the UI. */
  prefix: string
  createdAt: Date
  lastUsedAt?: Date
  expiresAt: Date
}

/** A cached copy of the user's Google contacts (names and addresses only). Deleted on disconnect. */
export interface ContactsDoc {
  _id: string // memory owner, e.g. "google:<sub>"
  contacts: Contact[]
  fetchedAt: Date
  expiresAt: Date
}

/** A name the recogniser keeps mishearing, learned when the user approved the right person. */
export interface NameAliasDoc {
  _id: string // "<owner>:<heard>"
  owner: string
  heard: string // lowercase, as transcribed
  name: string
  email: string
  createdAt: Date
  expiresAt?: Date
}

/** The morning call: when Vaani rings, per session. _id is the session id. */
export interface CallSettingsDoc {
  _id: string
  enabled: boolean
  /** Local "HH:mm" in `timeZone`. */
  time: string
  /** Days it rings, 0 = Sunday. */
  days: number[]
  timeZone: string
  /** City for the weather line on real accounts (the demo uses Bengaluru). */
  city?: string | null
  /** Ring this browser with a push notification. The iPhone app rings itself with AlarmKit. */
  webPush: boolean
  /** How the iPhone rings: an alarm (AlarmKit, rings on Silent) or a real call (CallKit via VoIP push). */
  ring?: "alarm" | "call"
  /** A different "HH:mm" on some days, keyed by day (0 = Sunday); the rest use `time`. */
  perDay?: Record<string, string>
  /** One-off times for single dates ("call me earlier tomorrow"), "YYYY-MM-DD" -> "HH:mm". */
  overrides?: Record<string, string>
  /** The ElevenLabs voice the phone speaks with, so the call's audio can be made ahead of time. */
  voice?: string
  updatedAt: Date
  expiresAt: Date
}

export type CallSectionId = "hello" | "attention" | "today" | "inbox" | "weather" | "close"

export interface CallSection {
  id: CallSectionId
  title: string
  /** What Vaani says, in plain spoken English. */
  text: string
  /** The same in a sentence or two, for the quick version (built by code from the facts). */
  quick?: string
  /** What the detailed version adds after `text` (built by code from the facts). */
  more?: string
}

/** Things to do after the call: open an email, draft a reply, join a meeting. */
export interface CallFollowUps {
  emails: { id: string; from: string; subject: string; category: string; url?: string }[]
  events: { id: string; title: string; at: string; start: string; joinUrl?: string; url?: string }[]
}

/** Something that needs the user's attention today, for the cards on the call screen. */
export interface AttentionItem {
  kind: "urgent" | "meeting_email" | "clash" | "soon" | "back_to_back" | "approval" | "phishing"
  title: string
  detail: string
}

/** A prepared morning call; _id is "<sessionId>:<YYYY-MM-DD>" (or "<sessionId>:test"). */
export interface CallBriefingDoc {
  _id: string
  sessionId: string
  /** Local date the call is for. */
  date: string
  /** Local "YYYY-MM-DDTHH:mm" it rings at. */
  callAt: string
  timeZone: string
  status: "preparing" | "ready"
  /** While preparing: when another worker may take over (the first one died). */
  leaseUntil?: Date
  sections: CallSection[]
  attention: AttentionItem[]
  stats: { events: number; unread: number; urgent: number; waiting: number }
  followUps?: CallFollowUps
  /** Set on a snoozed call's briefing: the call it came from. */
  snoozeOf?: string
  /** A queued call-back: when the scheduler should prepare it. */
  prepareAt?: Date
  /** Today's events when it was prepared, to tell the user what changed since. */
  eventsSeen: { id: string; title: string; start: string }[]
  /** "model" when an LLM wrote the script and it passed the checks, "template" otherwise. */
  by: "model" | "template"
  preparedAt?: Date
  rungAt?: Date
  /** When the iPhone was rung as a call (VoIP push). */
  callRungAt?: Date
  answeredAt?: Date
  /** Declined on purpose (no missed-call nudge). */
  declinedAt?: Date
  missedAt?: Date
  createdAt: Date
  expiresAt: Date
}

/** A paired phone (the iPhone app); _id is the sha256 of its token. */
export interface DeviceTokenDoc {
  _id: string
  sessionId: string
  name: string
  prefix: string
  /** PushKit VoIP token, for ringing the phone as a real call. */
  voipToken?: string
  /** Which APNs environment the token belongs to (Xcode builds are "development"). */
  voipEnv?: "development" | "production"
  createdAt: Date
  lastUsedAt?: Date
  expiresAt: Date
}

/** A short-lived code shown on the web to pair a phone; _id is the sha256 of the code. */
export interface PairCodeDoc {
  _id: string
  sessionId: string
  createdAt: Date
  expiresAt: Date
}

/** A sentence of ElevenLabs speech, kept so the same words never cost credits twice. _id is a hash of voice, model and text. */
export interface TtsAudioDoc {
  _id: string
  voice: string
  model: string
  /** MP3, 64 kbps. */
  mp3: Binary
  words: { t: number; i: number; n: number }[]
  duration: number
  chars: number
  createdAt: Date
  expiresAt: Date
}
