import { isToolUIPart } from "ai"
import type { Db } from "mongodb"
import { collections } from "./mongo"
import type { ChatDoc, WorkspaceMode } from "./schema"
import { SESSION_TTL_MS } from "./sessions"
import type { VaaniUIMessage } from "@/lib/agent/types"

export class ChatOwnershipError extends Error {}

export async function getLatestChat(db: Db, sessionId: string, mode: WorkspaceMode = "demo"): Promise<ChatDoc | null> {
  // Chats saved before modes existed have no mode and were all demo chats.
  const modeFilter = mode === "demo" ? { mode: { $ne: "google" as const } } : { mode }
  return collections(db).chats.findOne({ sessionId, ...modeFilter }, { sort: { updatedAt: -1 } })
}

/**
 * Loads a chat for this session. A chat id that belongs to another session is
 * treated as an ownership violation, not as "new chat".
 */
export async function getChat(db: Db, sessionId: string, chatId: string): Promise<ChatDoc | null> {
  const chat = await collections(db).chats.findOne({ _id: chatId })
  if (chat && chat.sessionId !== sessionId) throw new ChatOwnershipError("Chat not found")
  return chat
}

export function titleFrom(messages: VaaniUIMessage[]): string {
  const first = messages.find((m) => m.role === "user")
  const text = first?.parts.find((p) => p.type === "text")?.text ?? "New chat"
  return text.length > 60 ? `${text.slice(0, 57)}...` : text
}

/**
 * Records the user's answers to approvals before the approved tools run, but
 * only if those approvals are still waiting in the stored chat. Atomic, so of
 * two requests carrying the same approval (a double tap, a retry) only one
 * gets true and the tool runs once.
 */
export async function claimApprovals(
  db: Db,
  sessionId: string,
  chatId: string,
  messageId: string,
  approvalIds: string[],
  messages: VaaniUIMessage[],
  now = new Date(),
  turnId?: string,
): Promise<boolean> {
  if (approvalIds.length === 0) return false
  const waiting = approvalIds.map((id) => ({ messages: { $elemMatch: { id: messageId, parts: { $elemMatch: { "approval.id": id, state: "approval-requested" } } } } }))
  const res = await collections(db).chats.updateOne({ _id: chatId, sessionId, ...(turnId && { turnId }), $and: waiting }, { $set: { messages: forStorage(messages), updatedAt: now } })
  return res.modifiedCount === 1
}

export async function saveChat(
  db: Db,
  sessionId: string,
  chatId: string,
  messages: VaaniUIMessage[],
  now = new Date(),
  mode: WorkspaceMode = "demo",
): Promise<void> {
  try {
    await collections(db).chats.updateOne(
      // sessionId in the filter: an upsert can never write into someone else's chat.
      { _id: chatId, sessionId },
      {
        $set: { messages: forStorage(messages), updatedAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) },
        $setOnInsert: { title: titleFrom(messages), createdAt: now, mode },
      },
      { upsert: true },
    )
  } catch (err) {
    // E11000: the _id exists under a different session
    if ((err as { code?: number }).code === 11000) throw new ChatOwnershipError("Chat not found")
    throw err
  }
}

/** How long one turn holds a chat: past the route's own time limit, so a crashed turn's hold always runs out. */
export const TURN_LEASE_MS = 75_000

/**
 * Takes the chat for one turn. Turns of one chat run one at a time: a new message waits (up to
 * `waitMs`) for the turn before it to finish or be stopped, then reads the history that turn saved.
 * A turn that is still holding on after that is overtaken: the newest message wins, and the older
 * turn's late save is refused (see saveTurn). Creates the chat if it's new.
 */
export async function claimTurn(
  db: Db,
  p: { sessionId: string; chatId: string; turnId: string; mode: WorkspaceMode; title: string },
  opts: { now?: () => Date; waitMs?: number; pollMs?: number } = {},
): Promise<"claimed" | "overtook"> {
  const c = collections(db).chats
  const now = opts.now ?? (() => new Date())
  const until = () => new Date(now().getTime() + TURN_LEASE_MS)
  const give = () => Date.now() + (opts.waitMs ?? 8_000)
  const stopAt = give()
  for (;;) {
    const t = now()
    try {
      const r = await c.updateOne(
        { _id: p.chatId, sessionId: p.sessionId, $or: [{ turnUntil: { $exists: false } }, { turnUntil: { $lte: t } }] },
        {
          $set: { turnId: p.turnId, turnUntil: until() },
          $setOnInsert: { title: p.title, messages: [], createdAt: t, updatedAt: t, mode: p.mode, expiresAt: new Date(t.getTime() + SESSION_TTL_MS) },
        },
        { upsert: true },
      )
      if (r.matchedCount || r.upsertedCount) return "claimed"
    } catch (err) {
      // The chat exists and another turn holds it (or it's someone else's: getChat checks that first).
      if ((err as { code?: number }).code !== 11000) throw err
    }
    if (Date.now() >= stopAt) break
    await new Promise((r) => setTimeout(r, opts.pollMs ?? 250))
  }
  const r = await c.updateOne({ _id: p.chatId, sessionId: p.sessionId }, { $set: { turnId: p.turnId, turnUntil: until() } })
  if (!r.matchedCount) throw new ChatOwnershipError("Chat not found")
  return "overtook"
}

/**
 * Saves the history for this turn, only if the turn still owns the chat. `done` releases the chat for
 * the next turn. False: a newer turn took over, and this (older) save is dropped.
 */
export async function saveTurn(db: Db, p: { sessionId: string; chatId: string; turnId: string; messages: VaaniUIMessage[]; done: boolean }, now = new Date()): Promise<boolean> {
  const r = await collections(db).chats.updateOne(
    { _id: p.chatId, sessionId: p.sessionId, turnId: p.turnId },
    {
      $set: { messages: forStorage(p.messages), updatedAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) },
      ...(p.done && { $unset: { turnUntil: "" } }),
    },
  )
  return r.matchedCount === 1
}

/** Lets go of the chat without saving (the turn ended before it ran, e.g. a refused message). */
export async function releaseTurn(db: Db, sessionId: string, chatId: string, turnId: string): Promise<void> {
  await collections(db).chats.updateOne({ _id: chatId, sessionId, turnId }, { $unset: { turnUntil: "" } })
}

/** Messages a chat keeps (the model only ever sees the last 20; the rest is for scrolling back). */
export const KEPT_MESSAGES = 300
/** The newest messages keep everything: their "Why?" trace and full tool results. */
const FULL_DETAIL = 20
/** A tool result longer than this, in an older message, keeps what the card and the history need. */
const LONG_OUTPUT = 3_000

/**
 * A chat as it's stored: the newest KEPT_MESSAGES, and in all but the last FULL_DETAIL of them no
 * trace and no long email bodies or search snippets. Every turn reads, validates and writes the whole
 * chat, and a long one (with whole emails in it) grew without end towards MongoDB's 16 MB limit.
 * Action ids stay, so undo and the reversal notes keep working.
 */
export function forStorage(messages: VaaniUIMessage[]): VaaniUIMessage[] {
  const kept = messages.slice(-KEPT_MESSAGES)
  const detailFrom = kept.length - FULL_DETAIL
  return kept.map((m, i) => (i >= detailFrom ? m : lighten(m)))
}

function lighten(m: VaaniUIMessage): VaaniUIMessage {
  const metadata = m.metadata?.trace ? { ...m.metadata, trace: undefined } : m.metadata
  const parts = m.parts.map((part) => {
    if (!isToolUIPart(part) || part.state !== "output-available" || !part.output || typeof part.output !== "object") return part
    if (JSON.stringify(part.output).length <= LONG_OUTPUT) return part
    const out = part.output as Record<string, unknown>
    const email = out.email as Record<string, unknown> | undefined
    if (email && typeof email.body === "string") return { ...part, output: { ...out, email: { ...email, body: `${email.body.slice(0, 600)}…` } } } as typeof part
    if (Array.isArray(out.results)) return { ...part, output: { ...out, results: (out.results as Record<string, unknown>[]).map(({ title, url }) => ({ title, url })) } } as typeof part
    return part
  })
  return { ...m, ...(metadata !== m.metadata && { metadata }), parts }
}
