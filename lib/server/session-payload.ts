import type { Db } from "mongodb"
import { getLatestChat } from "@/lib/db/chats"
import type { SessionDoc, WorkspaceMode } from "@/lib/db/schema"
import { googleConfigured } from "@/lib/google/oauth"

export const modeOf = (session: SessionDoc): WorkspaceMode => (session.google ? "google" : "demo")

/** What the chat page needs to render: sandbox, Google link, and the latest chat for the active workspace. */
export async function sessionPayload(db: Db, session: SessionDoc) {
  const chat = await getLatestChat(db, session._id, modeOf(session))
  return {
    workspace: session.workspace,
    google: session.google ? { email: session.google.email, name: session.google.name, scopes: session.google.scopes } : null,
    googleAvailable: googleConfigured(),
    chat: chat ? { id: chat._id, messages: chat.messages } : { id: crypto.randomUUID(), messages: [] },
  }
}
