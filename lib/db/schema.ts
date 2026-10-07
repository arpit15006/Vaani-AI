import type { Binary, ObjectId } from "mongodb"
import type { VaaniUIMessage } from "@/lib/agent/types"
import type { CalendarEvent, Contact, DemoState, OutgoingEmail } from "@/lib/workspace/types"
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
  /** The names of places saved in the paired iPhone app ("Home", "Office"); where they are stays on the phone. */
  places?: string[]
  /** After-meeting check-ins ("How did it go?"); on unless turned off. */
  checkins?: boolean
  /** Which notices notify (the rest are only listed), quiet hours ("HH:mm"), and bundling into the evening wrap-up. */
  notify?: { off: NoticeKind[]; quiet?: { from: string; to: string }; digest?: boolean }
  /** The user's UPI ID, for "split dinner with Priya" (asked once). */
  upiId?: string
  /** The weekly spending summary from bank alerts: off unless turned on. */
  money?: { enabled: boolean }
  /** The evening wrap-up: on unless turned off, at "HH:mm" (default 21:00). */
  wrapUp?: { enabled: boolean; time: string }
  /** When the Sent folder was last looked through for emails waiting on an answer. */
  sentScanAt?: Date
  /** When the inbox was last looked through for bills. */
  billScanAt?: Date
  /** When the inbox was last looked through for tickets. */
  tripScanAt?: Date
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
  /** The turn that owns the chat right now; only its save is kept (a newer turn wins over a late one). */
  turnId?: string
  /** Until when that turn holds the chat (a crashed turn's hold runs out). */
  turnUntil?: Date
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
  /** Where the turn came from (absent: the web chat, which logged before this field existed). */
  surface?: "web" | "app-chat" | "talk" | "call"
  /** Model calls the turn made (0 for an instant answer by code). */
  modelCalls?: number
  /** The look-up done by code before the model was asked, if any. */
  prefetched?: string
  /** Why a turn failed ("rate-limit", "daily-limit", "timeout", "too-large", "unreachable", "model-error", "empty-answer"). */
  failure?: string
  /** The provider's error, shortened (never the user's words). */
  errorDetail?: string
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

export type ActionTool = "create_event" | "update_event" | "delete_event" | "send_email" | "call_contact" | "change_day" | "protect_time" | "unsubscribe"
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
  /** With `event`, the meeting as it was when approved: its invitation (.ics) is attached. */
  email?: OutgoingEmail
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
  /** Last time the reminder pass looked at it (the oldest go first). */
  processedAt?: Date
  /** Last time the background agent worked on its session (the oldest go first). */
  backgroundAt?: Date
  createdAt: Date
  expiresAt: Date
}

export type NoticeKind = "reply" | "reach_out" | "promise" | "checkin" | "place" | "birthday" | "wrapup" | "travel" | "focus" | "money" | "reminder" | "delivery" | "plan" | "keep_in_touch" | "recording" | "prep" | "commute"

/** Something Vaani told the user on her own; _id is "<sessionId>:<kind>:<key>", so each is told once. */
export interface NoticeDoc {
  _id: string
  sessionId: string
  kind: NoticeKind
  title: string
  body: string
  url?: string
  /** Listed, but no notification: the user turned this kind off, or bundles it into the wrap-up. */
  silent?: boolean
  /** Bundled into the evening wrap-up. */
  digest?: boolean
  /** Held for quiet hours: pushed when they end. */
  deferred?: boolean
  createdAt: Date
  expiresAt: Date
}

/** An email Vaani sent for the user, waiting for the person to write back; _id is "<sessionId>:<sentId>:<address>". */
export interface AwaitReplyDoc {
  _id: string
  sessionId: string
  account?: string
  /** The recipient's address, lower case. */
  to: string
  name: string
  subject: string
  sentAt: Date
  /** The talk link this email carried. */
  callId?: string
  status: "waiting" | "replied" | "expired"
  /** `receivedAt`: local, as Gmail shows it; `at`: the same instant. */
  reply?: { emailId: string; subject: string; summary: string; receivedAt: string; at: Date }
  /** Auto-replies already passed on. */
  seen?: string[]
  /** It asks something, so an answer is expected (a follow-up is offered when none comes). */
  expects?: boolean
  /** Sent by the user outside Vaani (found in their Sent folder). */
  own?: boolean
  /** The follow-up offered when no answer came. */
  followUpProposalId?: string
  checkedAt?: Date
  expiresAt: Date
}

/** One row per notification ever sent; the unique _id makes every reminder exactly-once. */
export interface PushLogDoc {
  _id: string
  expiresAt: Date
}

export type ProposalSource = "mcp" | "routine" | "triage" | "call" | "promise" | "followup" | "tickets"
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
  /** What happened next (a call-back's contact told by email), for Vaani to say after "Done." */
  followUp?: string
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
  /** Topics for a headline each on the morning call ("AI", "cricket", "Bengaluru"), at most three. */
  newsTopics?: string[]
  updatedAt: Date
  expiresAt: Date
}

export type CallSectionId = "hello" | "attention" | "today" | "inbox" | "news" | "weather" | "close"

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
  kind: "urgent" | "meeting_email" | "clash" | "soon" | "back_to_back" | "approval" | "phishing" | "reply" | "promise" | "birthday" | "travel" | "todo"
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
  /** A call-back after a phone call she made for the user: what to say, and the yes/no to ask. */
  callback?: CallBack
  createdAt: Date
  expiresAt: Date
}

/** What Vaani says when she rings the user back after a call she made (_id "<sessionId>:cb-<hex>"). */
export interface CallBack {
  callId: string
  say: string
  /** The question, when there's a change waiting for a yes ("Shall I move it?"). */
  question?: string
  /** Proposals a spoken yes approves. */
  proposalIds: string[]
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

// ---- Phone calls she makes for the user ----

/** Someone the user lets Vaani phone; _id is "pc_<uuid>". */
export interface PhoneContactDoc {
  _id: string
  sessionId: string
  account?: string
  name: string
  /** E.164, e.g. "+919876543210". */
  phone: string
  email?: string
  source: "manual" | "iphone"
  createdAt: Date
  expiresAt: Date
}

export type OutboundStatus = "queued" | "calling" | "done" | "no_answer" | "voicemail" | "failed"
export type OutboundPurpose = "remind" | "message" | "reschedule" | "ask" | "schedule"
export type OutcomeKind = "agreed" | "reschedule" | "declined" | "message_left" | "callback_later" | "no_answer" | "unknown"

/** A phone call Vaani makes on the user's behalf; _id is "oc_<hex>". */
export interface OutboundCallDoc {
  _id: string
  sessionId: string
  mode: WorkspaceMode
  account?: string
  contact: { id?: string; name: string; phone: string; email?: string }
  purpose: OutboundPurpose
  /** What she tells them, in her words. */
  message: string
  meeting?: { id: string; title: string; start: string; end: string }
  mayReschedule: boolean
  /** Free slots she may offer if they ask to move the meeting. */
  options: { start: string; end: string }[]
  /** The time the user asked for, when they named one: she asks for it first. */
  wanted?: { start: string; end: string }
  /** The meeting was deleted from the calendar after the link went out. */
  meetingGone?: boolean
  /** Finding a time to meet ("find a time with Priya next week"): what, how long, and the days to look in. */
  schedule?: { title: string; durationMinutes: number; from: string; to: string }
  /** Shown before the call: how she opens, and what she does if asked. */
  script: { opening: string; says: string; ifAsked: string }
  status: OutboundStatus
  timeZone: string
  /**
   * "eleven": ElevenLabs dialled through its imported number; "twilio_conf": we dialled with Twilio into a
   * conference the agent dials into over SIP; "twilio_sip": we dialled and handed over by SIP (paid accounts).
   */
  provider?: "eleven" | "link" | "twilio_stream" | "twilio_conf" | "twilio_sip"
  /** The link path: a WhatsApp message with a link; they talk to the agent in their browser. */
  /** `note`: a channel asked for that didn't go, in a sentence for the user. */
  talk?: { token: string; url: string; channels?: ("email" | "whatsapp")[]; emailedAt?: Date; whatsappUrl?: string; note?: string; messageSid?: string; sentAt: Date; expiresAt: Date; openedAt?: Date; deliveryCheckedAt?: Date; starts?: number }
  /** The conference path: when the agent was asked to dial in. */
  agentJoinedAt?: Date
  conversationId?: string
  callSid?: string
  /** Twilio's word on the call (the SIP path), e.g. "no-answer". */
  carrierStatus?: string
  /** When the person picked up (the SIP path hands over at that moment). */
  answeredAt?: Date
  /** How the SIP hand-over ended, from Twilio: DialCallStatus and the SIP response code. */
  dialResult?: { status: string; sip: string | null; at: Date }
  /** Requests Twilio made for the call script (the trial hides Twilio's own debugger). */
  hits?: { at: Date; method: string; ok: boolean; signed: boolean; url: string; status: string | null }[]
  /** What the agent is told at the start, kept for the SIP path (ElevenLabs asks for it when it answers). */
  initiation?: { variables: Record<string, string>; override: Record<string, unknown> }
  startedAt?: Date
  endedAt?: Date
  /** Last time the provider was asked how the call is going. */
  checkedAt?: Date
  durationSecs?: number
  transcript?: { role: "agent" | "user"; text: string; at: number }[]
  summary?: string
  outcome?: { kind: OutcomeKind; proposedStart?: string; proposedEnd?: string; free?: boolean; notes?: string }
  /** report_outcome was called from the call itself (more reliable than the post-call analysis). */
  reported?: boolean
  /** The reschedule waiting for the user's yes, and the call-back that asks it. */
  followUp?: {
    proposalId?: string
    callbackId?: string
    /** "expired" / "failed": the change can't be made any more (time passed, request gone, meeting deleted); `note` says why. */
    status: "none" | "waiting" | "approved" | "rejected" | "told" | "expired" | "failed"
    toldBy?: "email" | "call" | "whatsapp" | "invite"
    whatsappUrl?: string
    note?: string
  }
  /** The call this one confirms the outcome of (a short "it's moved" call). */
  confirms?: string
  /**
   * Reaching them again later, as the user asked ("check back tomorrow at 11 if he hasn't got back"):
   * `at` local, `dueAt` the same instant in UTC. `onlyIfUnanswered`: not when this conversation already
   * got an answer. Skipped when they've emailed or talked to Vaani since; `note` says why, for the user.
   */
  checkBack?: {
    at: string
    dueAt: Date
    ask: string
    onlyIfUnanswered: boolean
    status: "scheduled" | "starting" | "sent" | "skipped" | "cancelled" | "failed"
    /** A worker owns the start until then (a crashed one's claim runs out). */
    leaseUntil?: Date
    /** The conversation that checks back. */
    callId?: string
    note?: string
  }
  /** This conversation checks back on an earlier one (its id). */
  checksBackOn?: string
  /** A check-back sent a fresh link before this one was opened: settled quietly, no call-back. */
  supersededBy?: string
  /** Sent with the same message to several people at once ("tell the team…"): reported back together. */
  groupId?: string
  /** They answered the link's email by writing back. */
  emailReply?: { emailId: string; subject: string; summary: string; receivedAt: string; at: Date }
  /** check_time requests on this call (capped). */
  timeChecks?: number
  /** Settled, but the call-back, change and notification aren't made yet: a sweep finishes them if the first worker died. */
  followPending?: boolean
  /** Who may work on the follow-through until when (a crashed worker's lease runs out). */
  followLease?: Date
  /** Made by a follow-through that didn't get to the end, so a retry reuses them instead of making them twice. */
  followProposalId?: string
  followCallbackId?: string
  error?: string
  createdAt: Date
  updatedAt: Date
  expiresAt: Date
}

/** Something someone promised: the user ("me") or someone else ("them"), with the day it's due. */
export interface PromiseDoc {
  _id: string
  sessionId: string
  account?: string
  who: "me" | "them"
  /** Who it's to (for "me") or from (for "them"), and how to reach them. */
  person?: { name: string; email?: string; phone?: string }
  /** What, in a short sentence ("Send the test report", "He'll test the build tonight"). */
  what: string
  /** Local "YYYY-MM-DD"; none when no day was named. */
  due?: string
  source: "chat" | "email" | "conversation"
  /** A bill or deadline from email: reminded the day before too, and settled by a "payment received". */
  kind?: "bill"
  /** The email or conversation it came from. */
  sourceRef?: string
  status: "open" | "done" | "dropped"
  /** Someone else's, overdue: the nudge waiting for the user's yes. */
  nudgeProposalId?: string
  createdAt: Date
  updatedAt: Date
  expiresAt: Date
}

/** "Keep in touch with Mom every two weeks": nudged when there's been nothing in that time. */
export interface TouchDoc {
  _id: string
  sessionId: string
  name: string
  email?: string
  phone?: string
  everyDays: number
  /** The last time it was looked at with a nudge due (not looked at again for a day). */
  nudgedAt?: Date
  createdAt: Date
  expiresAt: Date
}

/** A meeting the user recorded: pieces transcribed as they arrive, then notes. */
export interface RecordingDoc {
  _id: string
  sessionId: string
  title: string
  pieces: { n: number; text: string }[]
  status: "recording" | "summarising" | "done" | "failed"
  summary?: string
  decisions?: string[]
  actions?: { who: "me" | "them"; person: string | null; what: string; when: string | null }[]
  words?: number
  error?: string
  createdAt: Date
  expiresAt: Date
}

/** A repeating reminder for the user: at a time, or every N minutes between two times, on some days. */
export interface ReminderDoc {
  _id: string
  sessionId: string
  text: string
  /** 0 Sunday ... 6 Saturday; empty for every day. */
  days: number[]
  time?: string
  everyMinutes?: number
  from?: string
  to?: string
  enabled: boolean
  createdAt: Date
  expiresAt: Date
}

/** Something to remember about a meeting or a decision ("we're launching on the 20th"). */
export interface NoteDoc {
  _id: string
  sessionId: string
  /** The meeting or topic. */
  about: string
  people: string[]
  text: string
  /** "checkin": the user's answer to "How did it go?", kept by code; "chat": asked to note; "recording": a recorded meeting's notes. */
  source: "checkin" | "chat" | "recording" | "journal"
  eventId?: string
  /** Local "YYYY-MM-DD". */
  day: string
  createdAt: Date
  expiresAt: Date
}

/** A booking found in email (train, flight, show); _id "<sessionId>:<emailId>". */
export interface TripDoc {
  _id: string
  sessionId: string
  emailId: string
  kind: "train" | "flight" | "bus" | "movie" | "event" | "other"
  title: string
  /** Local "YYYY-MM-DDTHH:mm". */
  start: string
  end?: string
  place?: string
  reference?: string
  seat?: string
  /** The calendar entry, offered for the user's OK (or already there). */
  proposalId?: string
  createdAt: Date
  expiresAt: Date
}

/** Protected time: "keep 2 hours for study every day" (approved once). */
export interface FocusRuleDoc {
  _id: string
  sessionId: string
  title: string
  minutes: number
  /** Weekdays it applies (0 Sunday ... 6 Saturday); empty for every day. */
  days: number[]
  /** The window it may go in, "HH:mm". */
  from: string
  to: string
  prefer: "morning" | "afternoon" | "evening" | "any"
  enabled: boolean
  createdAt: Date
  expiresAt: Date
}

/** A rule's block on one day; _id "<ruleId>:<date>". `skipped`: the user deleted it, so not put back. */
export interface FocusBlockDoc {
  _id: string
  ruleId: string
  sessionId: string
  date: string
  eventId?: string
  start?: string
  end?: string
  skipped?: boolean
  expiresAt: Date
}

/** One thing on one of the user's lists ("Milk" on "shopping"). */
export interface ListItemDoc {
  _id: string
  sessionId: string
  /** The list's key: "shopping", "to-do", or a name the user gave ("packing"). */
  list: string
  text: string
  done: boolean
  /** Local "YYYY-MM-DD", for a to-do with a day. */
  due?: string
  createdAt: Date
  updatedAt: Date
  expiresAt: Date
}

/** "Remind me to buy milk when I reach home": armed by the iPhone app as a location notification. */
export interface PlaceReminderDoc {
  _id: string
  sessionId: string
  /** The place as the user said it ("Office"). */
  place: string
  /** Matched against the phone's places ("office"). */
  key: string
  text: string
  /** When arriving there, or leaving. */
  on: "arrive" | "leave"
  /** "waiting": not on the phone yet; "armed": the phone will remind; "done": it reminded. */
  status: "waiting" | "armed" | "done" | "cancelled"
  createdAt: Date
  updatedAt: Date
  expiresAt: Date
}

/** One message to several people ("tell the team the demo moved to 5"): one report for them all. _id is "rg_<hex>". */
export interface ReachGroupDoc {
  _id: string
  sessionId: string
  callIds: string[]
  createdAt: Date
  /** A report of whoever has answered by then, if not everyone has. */
  partialAt: Date
  partialSentAt?: Date
  /** Everyone settled: the final report went. */
  finalAt?: Date
  /** The latest report, as said. */
  summary?: string
  expiresAt: Date
}

/** What the setup created at ElevenLabs, so the server can place calls; _id is "eleven". */
export interface VoiceSetupDoc {
  _id: string
  agentId: string
  phoneNumberId?: string
  phoneNumber?: string
  /** The SIP-trunk record that receives calls we dial with Twilio ourselves (no imported number needed). */
  sip?: { phoneNumberId: string; number: string }
  /** The conference path: our Twilio SIP domain and the ElevenLabs trunk that dials into it. */
  conf?: { domain: string; phoneNumberId: string; number: string }
  toolIds: Record<string, string>
  secretIds: Record<string, string>
  baseUrl: string
  /** The last thing the model endpoint had to say about a failure, for diagnosis. */
  lastLlm?: { kind: string; detail: string; at: Date }
  /** Bumped when the agent definition changes, so an old setup is refreshed. */
  version: number
  updatedAt: Date
}
