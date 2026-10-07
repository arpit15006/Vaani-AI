import {
  asSchema,
  convertToModelMessages,
  createUIMessageStream,
  getToolName,
  isStepCount,
  isToolUIPart,
  pruneMessages,
  streamText,
  toUIMessageStream,
  type FinishReason,
  type LanguageModel,
  type ModelMessage,
  type Tool,
} from "ai"
import { estimateTokens, fitHistory, historyBudget, historyDigest } from "./budget"
import { currentTask } from "./task"
import { leakGuard } from "./leak-guard"
import { contextNote, INSTRUCTIONS, VOICE_NOTE } from "./instructions"
import { computeDayPlan, planLines, type DayChangeInput } from "./day-plan"
import { APPROVAL_REQUIRED, createTools, validateChange, type CallContactInput, type ToolDeps } from "./tools"
import { guestNotice } from "./describe"
import type { VaaniMetadata, VaaniTrace, VaaniUIMessage } from "./types"
import { WorkspaceError, type CalendarEvent, type DemoState, type Workspace } from "@/lib/workspace/types"
import { findConflicts, startsInPast } from "@/lib/scheduling"
import { isHinglish } from "@/lib/voice/speech"
import { parseProposedTime } from "@/lib/voice/outbound-rules"
import { splitRecipients } from "@/lib/email/recipients"
import { misheardNames } from "@/lib/voice/names"
import { vocabularyFrom } from "@/lib/voice/streaming"
import { addMinutes, minutesBetween, nowLocal } from "@/lib/time"
import { quickAnswer, type QuickAnswer } from "@/lib/offline/answer"
import { failureReason } from "./fallback"
import { NOT_A_MEETING, passesOnMessage } from "./router"
import { prefetchMessages, type Prefetched } from "./prefetch"
import { planTurn } from "./turn"

/** Demo workspaces can snapshot their state for the client; real accounts can't. */
type RunWorkspace = Workspace & { snapshot?: () => DemoState }

const MAX_STEPS = 6
const HISTORY_MESSAGES = 20
const MAX_OUTPUT_TOKENS = 800
/** The digest of trimmed history is at most ~1.4K characters. */
const DIGEST_TOKENS = 350

/** What the offered tools' schemas cost on every model call (measured once per tool). */
const schemaSizes = new Map<string, number>()
async function schemaTokens(tools: Record<string, Tool>, names: string[]) {
  let total = 0
  for (const name of names) {
    let size = schemaSizes.get(name)
    if (size === undefined) {
      const t = tools[name]
      size = t ? estimateTokens({ name, description: t.description, parameters: await asSchema(t.inputSchema).jsonSchema }) : 0
      schemaSizes.set(name, size)
    }
    total += size
  }
  return total
}

/**
 * Puts the per-request context in front of the latest user message, so the
 * instructions + tools prefix stays byte-identical across requests (cacheable).
 */
export function withContext(messages: ModelMessage[], note: string): ModelMessage[] {
  const i = messages.findLastIndex((m) => m.role === "user")
  if (i === -1) return messages
  const m = messages[i] as Extract<ModelMessage, { role: "user" }>
  const content = typeof m.content === "string" ? [{ type: "text" as const, text: m.content }] : m.content
  const out = [...messages]
  out[i] = { ...m, content: [{ type: "text", text: note }, ...content] }
  return out
}

// find_contact too: a sender chooses their own display name, and it lands in "Other contacts".
// And the calendar: an invitation's title and place are written by whoever sent it.
const UNTRUSTED_TOOLS = new Set(["read_email", "list_emails", "web_search", "meeting_prep", "find_contact", "list_events", "find_free_slots"])

/**
 * True if, since the user's latest message, a tool returned third-party
 * content. Memory writes after that need a human, so an email or web page
 * can't plant "facts" in Vaani's long-term memory.
 */
export function readUntrustedThisTurn(messages: ModelMessage[]): boolean {
  const lastUser = messages.findLastIndex((m) => m.role === "user")
  return messages.slice(lastUser + 1).some(
    (m) => m.role === "tool" && m.content.some((p) => p.type === "tool-result" && UNTRUSTED_TOOLS.has(p.toolName)),
  )
}

const memoryApproval = (_input: unknown, { messages }: { messages: ModelMessage[] }) =>
  readUntrustedThisTurn(messages)
    ? { type: "user-approval" as const, reason: "Vaani read an email or web page this turn. Confirm this memory really comes from you." }
    : undefined

const ADDRESS = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi

/**
 * Flags a recipient that appears nowhere in the conversation: not typed by the
 * user, not in any email header, contact or event the tools returned. That's
 * how a model "guesses" addresses like rahul@example.com. Email bodies and web
 * snippets don't count: anyone can write an address into those. Addresses
 * are compared whole, so "a@x.co" isn't vouched for by "ba@x.com".
 */
export function unverifiedRecipient(to: string, messages: ModelMessage[], ownerEmail: string): boolean {
  const trusted = JSON.stringify(messages, (key, value) => (key === "body" || key === "snippet" ? undefined : value))
  const seen = new Set((trusted.match(ADDRESS) ?? []).map((a) => a.toLowerCase()))
  return splitRecipients(to).valid.some((a) => {
    const addr = a.toLowerCase()
    return addr !== "me" && addr !== ownerEmail.toLowerCase() && !seen.has(addr)
  })
}

const at = (local: string) => local.replace("T", " ")

/** Which occurrence an update or delete is about, e.g. "Daily standup" on 2026-10-01 at 10:00. */
export const occurrence = (e: Pick<CalendarEvent, "title" | "start">) => `"${e.title}" on ${e.start.slice(0, 10)} at ${e.start.slice(11)}`

/**
 * For the card of an email about a meeting: which meeting's invite (.ics) goes with it, and whether
 * its Meet link is added. An id that isn't in the calendar goes back to the model before any card.
 */
async function attachmentNote(workspace: Workspace, eventId?: string): Promise<{ denied?: string; note?: string }> {
  if (!eventId) return {}
  const event = await workspace.getEvent(eventId).catch(() => null)
  if (!event) return { denied: `No event with id ${eventId}: get the meeting's id from list_events.` }
  return { note: `Attaches a calendar invite (.ics) for ${occurrence(event)}${event.joinUrl ? " and adds its Meet link to the email" : ""}.` }
}

type Slot = Pick<CalendarEvent, "title" | "start" | "end">

/**
 * Code-computed checks for putting an event at `start`: a time that has
 * already passed is refused (the model asks the user again), and clashes with
 * the calendar, or with other changes in the same batch, become a warning.
 * If the calendar can't be read the change still goes ahead, with a warning.
 */
async function calendarCheck(
  workspace: Workspace,
  now: string,
  start: string,
  durationMinutes: number,
  opts: { exclude?: string[]; planned?: Slot[]; checkPast?: boolean } = {},
): Promise<{ denied?: string; warnings: string[] }> {
  if (opts.checkPast !== false && startsInPast(start, now)) {
    return { denied: `${at(start)} has already passed: it's now ${at(now)} in the user's time zone. Nothing was created or changed. Ask the user which day or time they meant.`, warnings: [] }
  }
  const end = addMinutes(start, durationMinutes)
  let sameDay: CalendarEvent[]
  try {
    sameDay = await workspace.listEvents({ from: `${start.slice(0, 10)}T00:00`, to: `${start.slice(0, 10)}T23:59` })
  } catch {
    return { warnings: ["Couldn't check your calendar for clashes"] }
  }
  const planned = (opts.planned ?? []).map((p, i) => ({ ...p, id: `planned_${i}` }))
  const clashes = findConflicts([...sameDay.filter((e) => !opts.exclude?.includes(e.id)), ...planned], start, end)
  return { warnings: clashes.length ? [`Clashes with ${clashes.map((c) => `${c.title} (${c.start.slice(11)}-${c.end.slice(11)})`).join(", ")}`] : [] }
}

function approvalFor(check: { denied?: string; warnings: string[] }, note?: string) {
  if (check.denied) return { type: "denied" as const, reason: check.denied }
  const reasons = [note, ...check.warnings].filter(Boolean)
  return reasons.length ? { type: "user-approval" as const, reason: reasons.join(". ") } : ("user-approval" as const)
}

const CORRECTION_EN = "Heads-up: I haven't actually done that yet, so nothing was scheduled, changed, sent or saved. Say \"go ahead\" and I'll do it properly."
const CORRECTION_HI = "Ek correction: maine abhi tak asal mein kuch nahi kiya hai, kuch schedule, send ya save nahi hua. \"Haan, kar do\" boliye to main theek se kar deti hoon."

const SINGLE_WRITES = new Set<string>(APPROVAL_REQUIRED)

/**
 * How many changes the plan made this turn has (0 if none). Once a plan has
 * 2+, the single-change tools are switched off so the model has to put every
 * change into one propose_changes call: one card, one approval.
 */
export function plannedChanges(steps: { toolCalls: { toolName: string; input: unknown }[] }[]): number {
  let most = 0
  for (const call of steps.flatMap((s) => s.toolCalls)) {
    if (call.toolName !== "make_plan") continue
    const planSteps = (call.input as { steps?: { tool?: string }[] })?.steps ?? []
    most = Math.max(most, planSteps.filter((st) => st.tool && SINGLE_WRITES.has(st.tool)).length)
  }
  return most
}

export type RunOutcome = "completed" | "awaiting-approval" | "error" | "aborted" | "unverified-claim"

const WRITE_TOOLS = new Set(["create_event", "update_event", "delete_event", "send_email", "remember", "forget", "create_routine", "delete_routine", "propose_changes"])
// "I'll keep that in mind" / "noted" without a remember call is a promise the chat can't keep.
const MEMORY_CLAIM = /\b(i'?ll|i will|i'?ve|i have)\s+(remember|keep\b.{0,30}\bin mind|noted|saved)|\byaad rakh(ungi|unga|oongi|lungi|liya)\b/i
const ACTION_CLAIM = /\b(i'?ve|i have|done|successfully)\b.{0,40}\b(deleted|removed|cancel+ed|added|created|scheduled|booked|moved|rescheduled|updated|sent|emailed)\b|\b(deleted|removed|cancel+ed|added|scheduled|rescheduled|sent)\b.{0,20}\b(for you|successfully)\b|\b(delete|hata|add|bhej|schedule) kar (diya|di|dia)\b/i

/**
 * Flags replies that claim a change the agent never made: the text says
 * "I've deleted it" but no write tool ran (or was proposed) this turn.
 */
export function claimsUnperformedAction(message: { parts: { type: string; text?: string; state?: string }[] }): boolean {
  // Models often write typographic apostrophes ("I’ve"); normalise before matching.
  const text = message.parts
    .filter((p) => p.type === "text")
    .map((p) => p.text ?? "")
    .join(" ")
    .replace(/[\u2018\u2019\u02BC]/g, "'")
  if (!ACTION_CLAIM.test(text) && !MEMORY_CLAIM.test(text)) return false
  const wrote = message.parts.some((p) => p.type.startsWith("tool-") && WRITE_TOOLS.has(p.type.slice(5)))
  return !wrote
}

/** A question about the user's own calendar or mail: answered from a look-up, never from memory. */
const ABOUT_WORKSPACE = /\b(calendar|schedule|agenda|meetings?|appointments?|events?|busy|free (time|slots?)|am i free|inbox|e-?mails?|mails?|unread)\b/i
/** The tools that read the calendar or mail. */
const READ_TOOLS = new Set(["list_events", "find_free_slots", "list_emails", "read_email", "meeting_prep"])
const TIME_SAID = /\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)(?![a-z])|\b([01]?\d|2[0-3]):([0-5]\d)\b/gi

/** Every clock time in a text, as "HH:mm". */
export function timesIn(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(TIME_SAID)) {
    if (m[3]) {
      let h = Number(m[1]) % 12
      if (/p/i.test(m[3])) h += 12
      out.push(`${String(h).padStart(2, "0")}:${m[2] ?? "00"}`)
    } else out.push(`${m[4].padStart(2, "0")}:${m[5]}`)
  }
  return out
}

/**
 * True when a reply states times (a meeting "at 3 PM") that nothing this chat looked up or the user
 * said: no calendar or mail read ran this turn, and the times appear in no tool result or message.
 * That's a model making up the user's day.
 */
export function ungroundedTimes(reply: string, readThisTurn: boolean, known: string): boolean {
  if (readThisTurn) return false
  const said = timesIn(reply)
  if (!said.length) return false
  const seen = new Set(timesIn(known))
  // Look-ups store times as "2026-10-01T15:00"; those count too.
  for (const m of known.matchAll(/T(\d{2}:\d{2})/g)) seen.add(m[1])
  return said.some((t) => !seen.has(t))
}

const UNGROUNDED_EN = "Correction: I didn't actually check your calendar or inbox for that, so please don't rely on those details. Ask me again and I'll look it up."
const UNGROUNDED_HI = "Ek correction: maine aapka calendar ya inbox check nahi kiya, isliye un details par bharosa mat kijiye. Dobara poochiye, main dekh kar bataungi."
const STILL_SENDING_EN = "It's sending now: you can still cancel it for a few seconds."
const STILL_SENDING_HI = "Email abhi ja raha hai: kuch second tak aap ise cancel kar sakte hain."
/** "Sent" said about an email that is still in its undo window. */
const SAYS_SENT = /\b(i'?ve|i have|has been|was|is|email|message|it'?s)\s+(already\s+)?sent\b|\bsent (it|the email|your email|the message)\b|\bbhej (diya|di|dia)\b/i

/**
 * A tool call the model garbled is saved with its raw text as the input, and
 * replaying that string makes providers reject the whole request ("Failed to
 * parse tool call arguments as JSON"), so every later turn in the chat failed.
 * Replay it as a JSON object instead; its error result still tells the model
 * the call failed.
 */
export function repairToolInputs(messages: ModelMessage[]): ModelMessage[] {
  const isObject = (v: unknown) => typeof v === "object" && v !== null && !Array.isArray(v)
  return messages.map((m) => {
    if (m.role !== "assistant" || typeof m.content === "string" || !m.content.some((p) => p.type === "tool-call" && !isObject(p.input))) return m
    return {
      ...m,
      content: m.content.map((p) => {
        if (p.type !== "tool-call" || isObject(p.input)) return p
        let input: unknown = {}
        try {
          const parsed: unknown = typeof p.input === "string" ? JSON.parse(p.input) : undefined
          if (isObject(parsed)) input = parsed
        } catch {
          // Not JSON at all: an empty object keeps the call's shape valid.
        }
        return { ...p, input }
      }),
    }
  })
}

/**
 * The note for a spoken message, with concrete hints when a name in it sounds
 * like someone Vaani knows: models ignore "names may be misheard" on its own,
 * but act on '"Uttarj" is probably Utkarsh'.
 */
export function voiceNote(spoken: VaaniUIMessage, history: VaaniUIMessage[], extra: string[] = [], people?: { names: string[]; aliases: Record<string, string> }): string {
  const said = spoken.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ")
  const context = history
    .filter((m) => m !== spoken)
    .slice(-40)
    .map((m) => m.parts.map((p) => (p.type === "text" ? p.text : "input" in p || "output" in p ? JSON.stringify([p.input, p.output]) : "")).join(" "))
  const hints = misheardNames(said, [...(people?.names ?? []), ...vocabularyFrom([...extra, ...context])], people?.aliases)
  return hints.length ? `${VOICE_NOTE} Likely mishearings: ${hints.map((h) => `"${h.heard}" is probably ${h.meant}`).join("; ")}.` : VOICE_NOTE
}

export interface RunEnd {
  messages: VaaniUIMessage[]
  /** New sandbox state, or null for a real Google workspace. */
  workspace: DemoState | null
  metadata: VaaniMetadata
  outcome: RunOutcome
  tools: { name: string; state: string }[]
  /** Why the model failed, when it did (for the run log). */
  failure?: { reason: string; detail: string }
}

const RATE_LIMITED = "Vaani is at her free-tier limit right now. Please try again in a minute."
/** A day's budget, not a minute's: "in a minute" would be wrong. */
const DAILY_LIMITED = "Vaani has used up today's free thinking time. Simple questions (your calendar, the time, a sum) still work; try the rest again later."
const isBusy = (text: string) => text === RATE_LIMITED || text === DAILY_LIMITED
/** Shown as the "model" for replies the offline intent model gave. */
export const QUICK_MODEL = "vaani/offline-intent"
const TOO_LARGE = "That conversation got too long for Vaani's free tier. Start a new chat (reset) and ask again."
const GENERIC = "Something went wrong on my side. Please try again."

function publicError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  // The outer stream re-raises errors the inner stream already sanitised; don't log those twice.
  if (isBusy(message) || message === GENERIC || message === TOO_LARGE) return message
  // Workspace errors are written for people ("No event with id ..."), and the model needs them to recover.
  if (error instanceof WorkspaceError) return message
  // Bad tool input ("Not an email address: ...") only describes what the model wrote; it needs the reason to fix it.
  // Matched on the text: the outer stream re-raises it as a string.
  if (/^Invalid \w+ input: /.test(message)) return message
  const invalid = /Invalid input for tool (\w+)/.exec(message)
  if (invalid) {
    const issues = message.slice(message.indexOf("Error message:") + 1 || message.length)
    const reasons = [...issues.matchAll(/"message":\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`) as string)
    return `Invalid ${invalid[1]} input: ${reasons.join("; ") || "check the arguments"}`
  }
  console.error("[vaani] agent error:", message)
  if (/request too large|413/i.test(message)) return TOO_LARGE
  if (/tokens per day|\bTPD\b|requests per day|\bRPD\b/i.test(message)) return DAILY_LIMITED
  // Every model busy, down or too slow to answer: the same "try again in a minute" (and the offline answers).
  return /rate.?limit|429|quota|tokens per minute|high demand|overloaded|503|didn't answer within|cannot connect to api/i.test(message) ? RATE_LIMITED : GENERIC
}

/**
 * One agent turn: a single tool-calling loop with streaming. Side-effect tools
 * stop the loop with an approval request; the client resumes it by sending the
 * user's decision back.
 */
export async function runVaani(opts: {
  messages: VaaniUIMessage[]
  workspace: RunWorkspace
  timeZone: string
  model: LanguageModel
  modelId: string
  /** For fallback chains: which model actually answered, and any hops taken. */
  servedBy?: () => string
  hops?: () => VaaniTrace["fallbacks"]
  providerOptions?: Parameters<typeof streamText>[0]["providerOptions"]
  approvalSecret?: string
  toolDeps?: ToolDeps
  /** Extra facts for the [Context] note, e.g. "User undid create event X". */
  contextNotes?: string[]
  /** The router's choice, shown in the trace. */
  route?: VaaniTrace["route"]
  /** Names the user's people go by, and learned mishearings, for spoken messages. */
  people?: { names: string[]; aliases: Record<string, string> }
  /** A deliberate stop (the user pressed Stop, or left): the model run ends there and the turn is saved as it stands. */
  abortSignal?: AbortSignal
  /** When every model is rate limited, answer simple read-only questions offline instead of failing. */
  quickAnswers?: boolean
  /** Do the look-up an obvious question needs before asking the model (default on). */
  prefetch?: boolean
  /** Tools to offer whatever the words (an after-meeting check-in may need promises and batches). */
  alsoOffer?: string[]
  /** An offline answer to give without calling any model (the day's model budget is spent). */
  quick?: QuickAnswer
  onEnd?: (end: RunEnd) => Promise<void> | void
}) {
  const { workspace, timeZone } = opts
  const tools = createTools(workspace, { ...opts.toolDeps, timeZone })
  const owner = workspace.owner()
  const localNow = () => nowLocal(timeZone, opts.toolDeps?.now?.() ?? new Date())

  // Keep free-tier token usage bounded: recent history only, no old reasoning or tool chatter.
  // What no longer fits is kept as a short digest, so the conversation doesn't lose its thread.
  const lastUserMessage = opts.messages.findLast((m) => m.role === "user")
  // The same decisions as the app (lib/agent/turn.ts): the tools this request can need (with the exchange
  // before it), an answer by code, or a look-up done first. Shortcuts only for a new message from the user.
  const textOf = (m?: VaaniUIMessage) => (m?.parts ?? []).map((p) => (p.type === "text" ? p.text : "")).join(" ").trim()
  const newMessage = opts.messages.at(-1)?.role === "user" ? textOf(opts.messages.at(-1)) : ""
  const plan = await planTurn({
    text: textOf(lastUserMessage),
    before: opts.messages.slice(0, -1).slice(-2).map(textOf).filter(Boolean),
    lastAssistant: opts.messages.at(-2)?.role === "assistant" ? textOf(opts.messages.at(-2)) : undefined,
    allTools: Object.keys(tools),
    used: new Set([...opts.messages.flatMap((m) => m.parts.flatMap((p) => (p.type.startsWith("tool-") ? [p.type.slice(5)] : []))), ...(opts.alsoOffer ?? [])]),
    workspace,
    timeZone,
    now: opts.toolDeps?.now?.(),
    shortcuts: Boolean(newMessage) && opts.prefetch !== false,
  })
  const offered = plan.offered
  const fixedNotes = [
    ...(opts.contextNotes ?? []),
    ...[currentTask(opts.messages)].filter(Boolean),
    ...(lastUserMessage?.metadata?.voice === true ? [voiceNote(lastUserMessage, opts.messages, [owner.name, ...(opts.contextNotes ?? [])], opts.people)] : []),
  ]
  // History gets what the request has left: Groq's free tier refuses one over 8K tokens.
  const fixed = estimateTokens(INSTRUCTIONS) + (await schemaTokens(tools, offered)) + estimateTokens(fixedNotes.join(" ")) + DIGEST_TOKENS
  const recent = fitHistory(opts.messages.slice(-HISTORY_MESSAGES), historyBudget(fixed, MAX_OUTPUT_TOKENS))
  const digest = historyDigest(opts.messages.slice(0, opts.messages.length - recent.length))
  const notes = [...fixedNotes, ...(digest ? [`[Earlier in this chat, trimmed from history; oldest first]\n${digest}`] : [])]
  const modelMessages = pruneMessages({
    messages: repairToolInputs(await convertToModelMessages(recent, { tools, ignoreIncompleteToolCalls: true })),
    reasoning: "all",
    toolCalls: "before-last-8-messages",
    emptyMessages: "remove",
  })

  const startedAt = Date.now()
  let metadata: VaaniMetadata = { model: opts.modelId, startedAt }
  const lastUserText = lastUserMessage?.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ") ?? ""
  const mustLookUp = opts.messages.at(-1)?.role === "user" && ABOUT_WORKSPACE.test(lastUserText)

  // Trace for the "Why?" panel. An approval continuation extends the paused turn's trace.
  const last = opts.messages.at(-1)
  const prior = last?.role === "assistant" ? last.metadata?.trace : undefined
  const trace: VaaniTrace = {
    steps: [...(prior?.steps ?? [])],
    toolMs: { ...(prior?.toolMs ?? {}) },
    fallbacks: [...(prior?.fallbacks ?? [])],
    // The route that matters is the one chosen for the user's request, not the resume.
    route: prior?.route ?? opts.route,
  }
  trace.tools = { offered: offered.length, total: Object.keys(tools).length }
  const priorSteps = trace.steps.length
  let stepStarted = startedAt
  let failed = false
  let failure: { reason: string; detail: string } | null = null
  const onModelError = (error: unknown) => {
    failed = true
    failure ??= { reason: failureReason(error), detail: (error instanceof Error ? error.message : String(error)).slice(0, 200) }
    return publicError(error)
  }

  return createUIMessageStream<VaaniUIMessage>({
    originalMessages: opts.messages,
    onError: onModelError,
    onEnd: async ({ messages, responseMessage, isAborted, outcome }) => {
      if (!opts.onEnd) return
      const toolParts = responseMessage.parts.filter(isToolUIPart)
      const result: RunOutcome = isAborted
        ? "aborted"
        : failed || outcome.status === "failed"
          ? "error"
          : toolParts.some((p) => p.state === "approval-requested")
            ? "awaiting-approval"
            : claimsUnperformedAction(responseMessage)
              ? "unverified-claim"
              : "completed"
      try {
        // Don't persist an assistant message that has nothing in it (e.g. the model call failed).
        const hasContent = responseMessage.parts.some((p) => isToolUIPart(p) || (p.type === "text" && p.text.trim()))
        await opts.onEnd({
          messages: hasContent ? messages : messages.filter((m) => m.id !== responseMessage.id),
          workspace: workspace.snapshot?.() ?? null,
          metadata: { ...metadata, durationMs: metadata.durationMs ?? Date.now() - startedAt },
          outcome: result,
          tools: toolParts.map((p) => ({ name: getToolName(p), state: p.state })),
          ...(failure && { failure }),
        })
      } catch (err) {
        console.error("[vaani] failed to persist turn:", err instanceof Error ? err.message : err)
      }
    },
    execute: async ({ writer }) => {
      const lastText = last?.role === "user" ? last.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ").trim() : ""
      let quick: QuickAnswer | null = null
      // An offline answer looks like any other: the look-up as a tool card, then the reply.
      const writeQuick = (q: QuickAnswer, why: NonNullable<VaaniTrace["quick"]>["why"]) => {
        quick = q
        if (q.tool) {
          const toolCallId = `quick_${Date.now().toString(36)}`
          writer.write({ type: "tool-input-available", toolCallId, toolName: q.tool.name, input: q.tool.input })
          writer.write({ type: "tool-output-available", toolCallId, output: q.tool.output })
          writer.write({ type: "start-step" })
        }
        const id = "vaani-quick"
        writer.write({ type: "text-start", id })
        writer.write({ type: "text-delta", id, delta: q.text })
        writer.write({ type: "text-end", id })
        metadata = {
          ...metadata,
          model: QUICK_MODEL,
          durationMs: Date.now() - startedAt,
          trace: { ...trace, steps: [], fallbacks: [...trace.fallbacks, ...(opts.hops?.() ?? [])], quick: { intent: q.intent, confidence: Math.round(q.confidence * 1000) / 1000, why } },
        }
      }
      if (opts.quick) {
        writer.write({ type: "start", messageMetadata: metadata })
        writer.write({ type: "start-step" })
        writeQuick(opts.quick, "daily-budget")
        writer.write({ type: "finish-step" })
        writer.write({ type: "finish", finishReason: "stop", messageMetadata: metadata })
        return
      }

      // Hi, thanks, a sum, the date: answered exactly by code, with no model call at all.
      const { instant } = plan
      if (instant) {
        writer.write({ type: "start", messageMetadata: metadata })
        writer.write({ type: "start-step" })
        writeQuick(instant, "instant")
        writer.write({ type: "finish-step" })
        writer.write({ type: "finish", finishReason: "stop", messageMetadata: metadata })
        return
      }

      // The look-up the question obviously needs, done by code: the model answers in one call, not two.
      const pre: Prefetched | null = plan.pre
      if (pre) trace.prefetched = pre.toolName

      const result = streamText({
        model: opts.model,
        instructions: INSTRUCTIONS,
        messages: [
          ...withContext(modelMessages, [contextNote({ timeZone, ownerName: owner.name, ownerEmail: owner.email, demo: workspace.kind === "demo" }), ...notes].join(" ")),
          ...(pre ? await prefetchMessages(pre, tools as unknown as Record<string, Tool>) : []),
        ],
        tools,
        toolApproval: {
          ...Object.fromEntries(APPROVAL_REQUIRED.map((name) => [name, "user-approval" as const])),
          send_email: async (input: { to: string; eventId?: string }, { messages }: { messages: ModelMessage[] }) => {
            const attached = await attachmentNote(workspace, input.eventId)
            if (attached.denied) return { type: "denied" as const, reason: `${attached.denied} Then call send_email again.` }
            const reasons = [
              unverifiedRecipient(input.to, messages, owner.email) && `${input.to} doesn't appear in your inbox, calendar or this chat. Check the address before sending.`,
              attached.note,
            ].filter(Boolean)
            return reasons.length ? { type: "user-approval" as const, reason: reasons.join(" ") } : ("user-approval" as const)
          },
          remember: memoryApproval,
          forget: memoryApproval,
          // One card for a whole plan. Every change is validated against its tool's schema
          // first (the model fixes invalid ones), and warnings are computed by code.
          propose_changes: async (input: { changes: { tool: string; input: Record<string, unknown> }[] }, { messages }: { messages: ModelMessage[] }) => {
            const warnings: string[] = []
            // Events the batch creates or moves, so its changes are checked against each other too.
            const planned: Slot[] = []
            const moved: string[] = []
            const now = localNow()
            for (const [i, change] of input.changes.entries()) {
              const valid = await validateChange(tools as unknown as Record<string, Tool>, change)
              if (!valid.success) return { type: "denied" as const, reason: `Change ${i + 1} (${change.tool}) is invalid: ${valid.error}. Fix it and call propose_changes again.` }
              const v = valid.value
              // Reaching someone in a batch ("tell the team…"): the same checks as on its own, before the card.
              if (change.tool === "call_contact") {
                const r = await opts.toolDeps?.outbound?.check?.(v as CallContactInput).catch(() => null)
                if (r?.problem) return { type: "denied" as const, reason: `Change ${i + 1} (call_contact for ${String(v.name)}): ${r.problem} Ask the user, then call propose_changes again.` }
                if (r?.note) warnings.push(`Change ${i + 1}: ${r.note.replace(/\.$/, "")}`)
              }
              let slot: (Slot & { checkPast: boolean }) | null = null
              if (change.tool === "create_event") {
                const start = `${v.date}T${v.startTime}`
                slot = { title: String(v.title), start, end: addMinutes(start, Number(v.durationMinutes ?? 60)), checkPast: true }
              }
              if (change.tool === "update_event" || change.tool === "delete_event") {
                const existing = await workspace.getEvent(String(v.eventId)).catch(() => null)
                if (existing) {
                  const notice = guestNotice(change.tool, existing)
                  warnings.push(`Change ${i + 1} is about ${occurrence(existing)}${notice ? `; ${notice}` : ""}`)
                  moved.push(existing.id)
                }
                if (existing && change.tool === "update_event" && (v.newDate || v.newStartTime || v.newDurationMinutes)) {
                  const start = `${v.newDate ?? existing.start.slice(0, 10)}T${v.newStartTime ?? existing.start.slice(11)}`
                  const duration = Number(v.newDurationMinutes ?? minutesBetween(existing.start, existing.end))
                  slot = { title: String(v.newTitle ?? existing.title), start, end: addMinutes(start, duration), checkPast: Boolean(v.newDate || v.newStartTime) }
                }
              }
              if (slot) {
                const check = await calendarCheck(workspace, now, slot.start, minutesBetween(slot.start, slot.end), { exclude: moved, planned, checkPast: slot.checkPast })
                if (check.denied) return { type: "denied" as const, reason: `Change ${i + 1} (${change.tool}): ${check.denied} Then call propose_changes again.` }
                warnings.push(...check.warnings)
                planned.push(slot)
              }
              if (change.tool === "send_email" && unverifiedRecipient(String(v.to), messages, owner.email)) warnings.push(`${v.to} doesn't appear in your inbox, calendar or this chat`)
              if (change.tool === "send_email" && v.eventId) {
                const attached = await attachmentNote(workspace, String(v.eventId))
                if (attached.denied) return { type: "denied" as const, reason: `Change ${i + 1} (send_email): ${attached.denied} Then call propose_changes again.` }
                if (attached.note) warnings.push(`Change ${i + 1}: ${attached.note.replace(/\.$/, "")}`)
              }
            }
            return warnings.length ? { type: "user-approval" as const, reason: [...new Set(warnings)].join(". ") } : ("user-approval" as const)
          },
          // A routine acts on its own later, so setting one up always needs a person.
          create_routine: "user-approval" as const,
          delete_routine: "user-approval" as const,
          // The approval card warns about clashes, computed by code, not the model; a time
          // that has passed goes back to the model. Updates and deletes name the occurrence.
          create_event: async (input: { date: string; startTime: string; durationMinutes?: number }) =>
            // "Call Yagnik and tell him…" is a message to pass on: back to the model, never a meeting card.
            passesOnMessage(lastUserText)
              ? { type: "denied" as const, reason: NOT_A_MEETING }
              : approvalFor(await calendarCheck(workspace, localNow(), `${input.date}T${input.startTime}`, input.durationMinutes ?? 60)),
          update_event: async (input: { eventId: string; newDate?: string; newStartTime?: string; newDurationMinutes?: number }) => {
            const existing = await workspace.getEvent(input.eventId).catch(() => null)
            if (!existing) return "user-approval" as const
            const notice = guestNotice("update_event", existing)
            const which = `Changes ${occurrence(existing)}${notice ? `; ${notice}` : ""}`
            if (!input.newDate && !input.newStartTime && !input.newDurationMinutes) return { type: "user-approval" as const, reason: which }
            const start = `${input.newDate ?? existing.start.slice(0, 10)}T${input.newStartTime ?? existing.start.slice(11)}`
            const duration = input.newDurationMinutes ?? minutesBetween(existing.start, existing.end)
            return approvalFor(await calendarCheck(workspace, localNow(), start, duration, { exclude: [existing.id], checkPast: Boolean(input.newDate || input.newStartTime) }), which)
          },
          // Reaching someone: what can't work (no address, a meeting that's over) goes back to the model now, and
          // the card says which number or address will be used when it wasn't in the request, and what won't go.
          call_contact: async (input: CallContactInput) => {
            const r = await opts.toolDeps?.outbound?.check?.(input).catch(() => null)
            if (!r) return "user-approval" as const
            if (r.problem) return { type: "denied" as const, reason: `${r.problem} Ask the user, then call call_contact again.` }
            // The time the user wants: a passed one goes back to the model; a clash in their own calendar is on the card.
            const wanted = input.wantedTime ? parseProposedTime(input.wantedTime) : null
            if (input.wantedTime && !wanted) return { type: "denied" as const, reason: `wantedTime must be "YYYY-MM-DD HH:MM". Call call_contact again.` }
            let timeWarnings: string[] = []
            if (wanted) {
              const meeting = input.meetingId ? await workspace.getEvent(input.meetingId).catch(() => null) : null
              const check = await calendarCheck(workspace, localNow(), wanted, meeting ? minutesBetween(meeting.start, meeting.end) : (input.durationMinutes ?? 30), { exclude: meeting ? [meeting.id] : [] })
              if (check.denied) return { type: "denied" as const, reason: `${check.denied} Then call call_contact again.` }
              timeWarnings = check.warnings
            }
            const filled = [r.email && r.email !== input.email?.trim().toLowerCase() && `email ${r.email}`, r.phone && !input.phone && `WhatsApp ${r.phone}`].filter(Boolean)
            const reasons = [filled.length && `From your contacts: ${filled.join(", ")}`, r.note?.replace(/\.$/, ""), ...timeWarnings].filter(Boolean)
            return reasons.length ? { type: "user-approval" as const, reason: reasons.join(". ") } : ("user-approval" as const)
          },
          // The day changed: the plan is worked out by code now and shown on the card; the same plan runs.
          change_day: async (input: DayChangeInput) => {
            const plan = await (opts.toolDeps?.dayPlan ? opts.toolDeps.dayPlan(input) : computeDayPlan(workspace, input, timeZone, opts.toolDeps?.now?.())).catch(() => null)
            if (!plan) return "user-approval" as const
            if (!plan.items.length) return { type: "denied" as const, reason: `There's nothing left on ${input.date}${input.fromTime || input.untilTime ? " in that part of the day" : ""} to ${input.action}. Tell the user.` }
            return { type: "user-approval" as const, reason: planLines(plan) }
          },
          delete_event: async (input: { eventId: string }) => {
            const existing = await workspace.getEvent(input.eventId).catch(() => null)
            const notice = existing ? guestNotice("delete_event", existing) : ""
            return existing ? { type: "user-approval" as const, reason: `Deletes ${occurrence(existing)}${notice ? `; ${notice}` : ""}` } : ("user-approval" as const)
          },
        },
        experimental_toolApprovalSecret: opts.approvalSecret,
        prepareStep: ({ steps }) => ({
          activeTools: (plannedChanges(steps) >= 2 ? offered.filter((n) => !SINGLE_WRITES.has(n)) : offered) as (keyof typeof tools)[],
          // A question about their calendar or mail starts with a look-up: the first step must call a tool.
          ...(steps.length === 0 && mustLookUp && !pre && { toolChoice: "required" as const }),
        }),
        stopWhen: isStepCount(MAX_STEPS),
        abortSignal: opts.abortSignal,
        providerOptions: opts.providerOptions,
        // The fallback chain already routes around 429s; one retry of the whole chain is plenty.
        maxRetries: 1,
        // Mid-stream provider errors (e.g. a small model emitting malformed tool-call JSON)
        // rerun just that step instead of failing the whole turn.
        streamRetries: 1,
        // Voice replies are short. Without a cap Groq assumes a large output and
        // rejects requests up front against small per-minute output limits (Qwen: 1K).
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        onStepStart() {
          stepStarted = Date.now()
        },
        onToolExecutionEnd({ toolCall, toolExecutionMs }) {
          trace.toolMs[toolCall.toolCallId] = Math.round(toolExecutionMs)
        },
        onStepEnd({ toolResults, toolCalls, usage, finishReason }) {
          trace.steps.push({
            model: opts.servedBy?.() ?? opts.modelId,
            ms: Date.now() - stepStarted,
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            finishReason: typeof finishReason === "string" ? finishReason : undefined,
            toolCallIds: toolCalls.map((c) => c.toolCallId),
            ...(trace.steps.length === priorSteps && priorSteps > 0 && { resumed: true }),
          })
          // Push the sandbox to the client as soon as a tool changes it, so the
          // calendar updates while Vaani is still talking, not after.
          if (toolResults.length > 0 && workspace.snapshot) writer.write({ type: "data-workspace", data: workspace.snapshot(), transient: true })
        },
        onEnd() {
          // Approved tools run before the first step of a continuation, so
          // onStepEnd doesn't see them; always send the final state too.
          if (workspace.snapshot) writer.write({ type: "data-workspace", data: workspace.snapshot(), transient: true })
        },
      })

      // Run to the end (or to a deliberate stop) even if nobody reads the stream, so the turn is still saved.
      void result.consumeStream()

      // Pipe the model's stream ourselves (instead of writer.merge) so we know
      // exactly when it ends and can append a correction before "finish".
      const ui = toUIMessageStream<typeof tools, VaaniUIMessage>({
        stream: result.stream,
        sendReasoning: false,
        sendFinish: false,
        onError: onModelError,
        messageMetadata: ({ part }) => (part.type === "start" ? metadata : undefined),
      })
      const reader = ui.getReader()
      // Every text part passes through the leak guard (short hold-back, instruction fingerprints).
      const guards = new Map<string, ReturnType<typeof leakGuard>>()
      let spoke = false
      let preShown = false
      for (let r = await reader.read(); !r.done; r = await reader.read()) {
        const chunk = r.value
        // The prefetched look-up shows as the usual card, before the answer, and is kept in the history.
        if (pre && !preShown && chunk.type !== "start") {
          preShown = true
          writer.write({ type: "tool-input-available", toolCallId: pre.toolCallId, toolName: pre.toolName, input: pre.input })
          writer.write({ type: "tool-output-available", toolCallId: pre.toolCallId, output: pre.output })
        }
        // Every model is rate limited and nothing was said yet: a simple look-up can still be answered offline.
        if (chunk.type === "error" && isBusy(chunk.errorText) && opts.quickAnswers && !spoke && lastText) {
          const q = await quickAnswer({ text: lastText, workspace, timeZone, now: opts.toolDeps?.now?.() }).catch(() => null)
          if (q) {
            failed = false
            // Its look-up is already on screen when it was prefetched: the answer is the next step.
            if (pre && preShown) writer.write({ type: "start-step" })
            writeQuick(pre && preShown ? { ...q, tool: undefined } : q, "rate-limited")
            continue
          }
        }
        if (chunk.type === "text-delta" || chunk.type.startsWith("tool-")) spoke = true
        if (chunk.type === "text-start") guards.set(chunk.id, leakGuard())
        if (chunk.type === "text-delta") {
          const guard = guards.get(chunk.id)
          const delta = guard ? guard.push(chunk.delta) : chunk.delta
          if (delta) writer.write({ ...chunk, delta })
          continue
        }
        if (chunk.type === "text-end") {
          const guard = guards.get(chunk.id)
          const rest = guard?.end()
          if (rest) writer.write({ type: "text-delta", id: chunk.id, delta: rest })
          if (guard?.leaked) console.warn("[vaani] blocked a reply reciting the instructions")
        }
        writer.write(chunk)
      }

      let finishReason: FinishReason | undefined
      try {
        const [steps, usage, finalReason] = await Promise.all([result.steps, result.usage, result.finishReason])
        finishReason = finalReason
        // Honesty guard: a reply claiming a change that no write tool made gets a
        // visible correction, so a hallucinated "done" never stands.
        const lastText = steps.at(-1)?.text ?? ""
        // A write the user just approved runs before the first step, so it never shows up in `steps`.
        const pending = opts.messages.at(-1)
        const approvedWrite =
          pending?.role === "assistant" &&
          pending.parts.some((p) => isToolUIPart(p) && WRITE_TOOLS.has(getToolName(p)) && "approval" in p && p.approval?.approved === true)
        const wrote = approvedWrite || steps.some((st) => st.toolCalls.some((c) => WRITE_TOOLS.has(c.toolName)))
        const hinglish = isHinglish(lastUserText)
        const correction = (text: string) => {
          const id = `vaani-correction-${Math.random().toString(36).slice(2, 8)}`
          writer.write({ type: "text-start", id })
          writer.write({ type: "text-delta", id, delta: text })
          writer.write({ type: "text-end", id })
        }
        const replyText = steps.map((st) => st.text).join(" ")
        if (!wrote && claimsUnperformedAction({ parts: [{ type: "text", text: lastText }] })) {
          correction(hinglish ? CORRECTION_HI : CORRECTION_EN)
        } else {
          // Times of meetings nobody looked up: a model making up the user's day.
          const read = steps.some((st) => st.toolCalls.some((c) => READ_TOOLS.has(c.toolName)))
          const known = JSON.stringify(modelMessages) + JSON.stringify(steps.map((st) => st.toolResults))
          if (ungroundedTimes(replyText, read, known)) correction(hinglish ? UNGROUNDED_HI : UNGROUNDED_EN)
        }
        // An email in its undo window isn't "sent" yet.
        const scheduledNow =
          steps.some((st) => st.toolResults.some((r) => (r.output as { scheduled?: unknown; results?: { result?: { scheduled?: unknown } }[] } | undefined)?.scheduled || (r.output as { results?: { result?: { scheduled?: unknown } }[] } | undefined)?.results?.some((x) => x.result?.scheduled))) ||
          (pending?.role === "assistant" && pending.parts.some((p) => isToolUIPart(p) && getToolName(p) === "send_email" && "approval" in p && p.approval?.approved === true))
        if (scheduledNow && SAYS_SENT.test(replyText.replace(/[\u2018\u2019\u02BC]/g, "'")) && !/cancel|undo/i.test(replyText)) correction(hinglish ? STILL_SENDING_HI : STILL_SENDING_EN)
        metadata = {
          ...metadata,
          trace: { ...trace, fallbacks: [...trace.fallbacks, ...(opts.hops?.() ?? [])] },
          model: opts.servedBy?.() ?? opts.modelId,
          durationMs: Date.now() - startedAt,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
        }
      } catch {
        // The model call failed; the error was already streamed via onError (or answered offline).
        if (quick) finishReason = "stop"
        else metadata = { ...metadata, durationMs: Date.now() - startedAt }
      }
      writer.write({ type: "finish", finishReason, messageMetadata: metadata })
    },
  })
}
