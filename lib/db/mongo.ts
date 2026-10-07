import { MongoClient, type Db, type MongoClientOptions } from "mongodb"
import type { ActionDoc, AwaitReplyDoc, FocusBlockDoc, FocusRuleDoc, ListItemDoc, NoteDoc, RecordingDoc, TouchDoc, ReminderDoc, TripDoc, NoticeDoc, PlaceReminderDoc, PromiseDoc, ReachGroupDoc, CallBriefingDoc, OutboundCallDoc, PhoneContactDoc, VoiceSetupDoc, CallSettingsDoc, ChatDoc, ContactsDoc, DeviceTokenDoc, EvalRunDoc, MemoryDoc, NameAliasDoc, BriefDoc, McpTokenDoc, PairCodeDoc, ProposalDoc, PushLogDoc, PushSubDoc, RoutineDoc, TriageDoc, RateLimitDoc, RunDoc, SessionDoc, ToolCacheDoc, TtsAudioDoc } from "./schema"

// One client per server instance. In dev, HMR re-evaluates modules, so the
// client lives on globalThis to avoid leaking connections on every edit.
const globalForMongo = globalThis as unknown as {
  __vaaniMongo?: Promise<MongoClient>
  __vaaniIndexes?: Promise<void>
}

export const CLIENT_OPTIONS: MongoClientOptions = {
  maxPoolSize: 10, // Atlas M0 allows 500 connections shared by all instances
  serverSelectionTimeoutMS: 8000,
  appName: "vaani",
  // AI SDK messages use optional (undefined) fields. The driver's default turns
  // them into null, which then fails validateUIMessages on the next turn.
  ignoreUndefined: true,
}

function clientPromise(): Promise<MongoClient> {
  const uri = process.env.MONGODB_URI
  if (!uri) throw new Error("MONGODB_URI is not set")
  // A failed connect (Atlas briefly unreachable) isn't kept: the next request tries again instead of failing forever.
  globalForMongo.__vaaniMongo ??= new MongoClient(uri, CLIENT_OPTIONS).connect().catch((err) => {
    globalForMongo.__vaaniMongo = undefined
    throw err
  })
  return globalForMongo.__vaaniMongo
}

export function collections(db: Db) {
  return {
    sessions: db.collection<SessionDoc>("sessions"),
    chats: db.collection<ChatDoc>("chats"),
    runs: db.collection<RunDoc>("agent_runs"),
    rateLimits: db.collection<RateLimitDoc>("rate_limits"),
    toolCache: db.collection<ToolCacheDoc>("tool_cache"),
    ttsAudio: db.collection<TtsAudioDoc>("tts_audio"),
    actions: db.collection<ActionDoc>("actions"),
    memories: db.collection<MemoryDoc>("memories"),
    evalRuns: db.collection<EvalRunDoc>("eval_runs"),
    pushSubs: db.collection<PushSubDoc>("push_subs"),
    pushLog: db.collection<PushLogDoc>("push_log"),
    notices: db.collection<NoticeDoc>("notices"),
    awaitingReplies: db.collection<AwaitReplyDoc>("awaiting_replies"),
    reachGroups: db.collection<ReachGroupDoc>("reach_groups"),
    promises: db.collection<PromiseDoc>("promises"),
    placeReminders: db.collection<PlaceReminderDoc>("place_reminders"),
    listItems: db.collection<ListItemDoc>("list_items"),
    focusRules: db.collection<FocusRuleDoc>("focus_rules"),
    trips: db.collection<TripDoc>("trips"),
    notes: db.collection<NoteDoc>("notes"),
    reminders: db.collection<ReminderDoc>("reminders"),
    recordings: db.collection<RecordingDoc>("recordings"),
    touch: db.collection<TouchDoc>("keep_in_touch"),
    focusBlocks: db.collection<FocusBlockDoc>("focus_blocks"),
    proposals: db.collection<ProposalDoc>("proposals"),
    routines: db.collection<RoutineDoc>("routines"),
    triage: db.collection<TriageDoc>("triage"),
    briefs: db.collection<BriefDoc>("briefs"),
    mcpTokens: db.collection<McpTokenDoc>("mcp_tokens"),
    contacts: db.collection<ContactsDoc>("contacts"),
    nameAliases: db.collection<NameAliasDoc>("name_aliases"),
    callSettings: db.collection<CallSettingsDoc>("call_settings"),
    callBriefings: db.collection<CallBriefingDoc>("call_briefings"),
    deviceTokens: db.collection<DeviceTokenDoc>("device_tokens"),
    pairCodes: db.collection<PairCodeDoc>("pair_codes"),
    phoneContacts: db.collection<PhoneContactDoc>("phone_contacts"),
    outboundCalls: db.collection<OutboundCallDoc>("outbound_calls"),
    voiceSetup: db.collection<VoiceSetupDoc>("voice_setup"),
  }
}

export async function ensureIndexes(db: Db): Promise<void> {
  const c = collections(db)
  // expireAfterSeconds: 0 means "delete when the expiresAt date passes".
  await Promise.all([
    c.sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.chats.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.chats.createIndex({ sessionId: 1, updatedAt: -1 }),
    c.runs.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.runs.createIndex({ createdAt: -1 }),
    c.rateLimits.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.toolCache.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.ttsAudio.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.actions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.actions.createIndex({ sessionId: 1, status: 1, sendAt: 1 }),
    // The cron's sweeps across all sessions: due and overdue scheduled emails, and sends that were cut off.
    c.actions.createIndex({ status: 1, sendAt: 1 }),
    c.actions.createIndex({ status: 1, updatedAt: 1 }),
    c.memories.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.memories.createIndex({ owner: 1, createdAt: 1 }),
    c.pushSubs.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.pushSubs.createIndex({ sessionId: 1 }),
    c.pushLog.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.proposals.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.proposals.createIndex({ sessionId: 1, status: 1, createdAt: -1 }),
    c.routines.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.routines.createIndex({ enabled: 1, nextRunAt: 1 }),
    c.routines.createIndex({ sessionId: 1 }),
    c.triage.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.triage.createIndex({ sessionId: 1, createdAt: -1 }),
    c.briefs.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.briefs.createIndex({ sessionId: 1, createdAt: -1 }),
    c.mcpTokens.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.mcpTokens.createIndex({ sessionId: 1 }),
    c.contacts.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.nameAliases.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.nameAliases.createIndex({ owner: 1 }),
    c.callSettings.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.callSettings.createIndex({ enabled: 1 }),
    c.callBriefings.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.callBriefings.createIndex({ sessionId: 1, date: -1 }),
    // The scheduler's queue of snoozed call-backs, read every minute.
    c.callBriefings.createIndex({ status: 1, prepareAt: 1 }, { sparse: true }),
    c.deviceTokens.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.deviceTokens.createIndex({ sessionId: 1 }),
    c.pairCodes.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.phoneContacts.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.phoneContacts.createIndex({ sessionId: 1, phone: 1 }),
    c.outboundCalls.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.outboundCalls.createIndex({ sessionId: 1, createdAt: -1 }),
    c.outboundCalls.createIndex({ status: 1, startedAt: 1 }),
    // The sweep (running calls by age) and this month's minutes (every call since the 1st, by status).
    c.outboundCalls.createIndex({ status: 1, createdAt: 1 }),
    c.outboundCalls.createIndex({ conversationId: 1 }),
    c.outboundCalls.createIndex({ "talk.token": 1 }, { sparse: true }),
    c.outboundCalls.createIndex({ followLease: 1 }, { sparse: true }),
    c.outboundCalls.createIndex({ callSid: 1 }, { sparse: true }),
    c.outboundCalls.createIndex({ "checkBack.status": 1, "checkBack.dueAt": 1 }, { sparse: true }),
    c.notices.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.notices.createIndex({ sessionId: 1, createdAt: -1 }),
    c.notices.createIndex({ deferred: 1 }, { sparse: true }),
    c.awaitingReplies.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.awaitingReplies.createIndex({ status: 1, checkedAt: 1 }),
    c.awaitingReplies.createIndex({ sessionId: 1, status: 1, sentAt: 1 }),
    c.reachGroups.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.reachGroups.createIndex({ finalAt: 1, partialAt: 1 }),
    c.promises.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.promises.createIndex({ sessionId: 1, status: 1, due: 1 }),
    c.promises.createIndex({ status: 1, due: 1 }),
    c.placeReminders.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.placeReminders.createIndex({ sessionId: 1, status: 1 }),
    c.listItems.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.listItems.createIndex({ sessionId: 1, list: 1, done: 1, createdAt: 1 }),
    c.focusRules.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.focusRules.createIndex({ sessionId: 1, enabled: 1 }),
    c.focusBlocks.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.focusBlocks.createIndex({ ruleId: 1, date: 1 }),
    c.trips.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.trips.createIndex({ sessionId: 1, start: 1 }),
    c.notes.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.notes.createIndex({ sessionId: 1, createdAt: -1 }),
    c.reminders.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.reminders.createIndex({ sessionId: 1, enabled: 1 }),
    c.recordings.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.recordings.createIndex({ sessionId: 1, createdAt: -1 }),
    c.touch.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.touch.createIndex({ sessionId: 1, name: 1 }),
  ])
}

export async function getDb(): Promise<Db> {
  const client = await clientPromise()
  const db = client.db(process.env.MONGODB_DB || "vaani")
  globalForMongo.__vaaniIndexes ??= ensureIndexes(db).catch((err) => {
    globalForMongo.__vaaniIndexes = undefined // retry on the next request
    throw err
  })
  await globalForMongo.__vaaniIndexes
  return db
}
