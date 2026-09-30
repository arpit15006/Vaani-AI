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

function titleFrom(messages: VaaniUIMessage[]): string {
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
): Promise<boolean> {
  if (approvalIds.length === 0) return false
  const waiting = approvalIds.map((id) => ({ messages: { $elemMatch: { id: messageId, parts: { $elemMatch: { "approval.id": id, state: "approval-requested" } } } } }))
  const res = await collections(db).chats.updateOne({ _id: chatId, sessionId, $and: waiting }, { $set: { messages, updatedAt: now } })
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
        $set: { messages, updatedAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) },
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
