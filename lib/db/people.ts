import type { Db } from "mongodb"
import type { Contact } from "@/lib/workspace/types"
import { collections } from "./mongo"

const HOUR = 60 * 60 * 1000
// Contacts rarely change; one People API call per few hours is plenty.
export const CONTACTS_FRESH_MS = 6 * HOUR
const CONTACTS_KEEP_MS = 7 * 24 * HOUR
export const MAX_ALIASES = 200

/**
 * The user's contacts, from the cache while fresh. A failed refresh keeps the
 * old copy, so a Google hiccup doesn't make Vaani forget everyone.
 */
export async function cachedContacts(db: Db, owner: string, fetch: () => Promise<Contact[]>, now = new Date()): Promise<Contact[]> {
  const c = collections(db).contacts
  const doc = await c.findOne({ _id: owner })
  if (doc && now.getTime() - doc.fetchedAt.getTime() < CONTACTS_FRESH_MS) return doc.contacts
  try {
    const contacts = await fetch()
    // An empty answer (no permission yet) is cached too, so it isn't retried on every turn.
    await c.updateOne({ _id: owner }, { $set: { contacts, fetchedAt: now, expiresAt: new Date(now.getTime() + CONTACTS_KEEP_MS) } }, { upsert: true })
    return contacts
  } catch {
    return doc?.contacts ?? []
  }
}

export async function forgetContacts(db: Db, owner: string): Promise<void> {
  await collections(db).contacts.deleteOne({ _id: owner })
}

export async function listAliases(db: Db, owner: string): Promise<{ heard: string; name: string; email: string }[]> {
  return (await collections(db).nameAliases.find({ owner }).limit(MAX_ALIASES).toArray()).map(({ heard, name, email }) => ({ heard, name, email }))
}

/** Remembers that the recogniser's "heard" meant this person, for next time. */
export async function learnAlias(db: Db, who: { owner: string; expiresAt?: Date }, alias: { heard: string; name: string; email: string }, now = new Date()): Promise<void> {
  const heard = alias.heard.toLowerCase().trim()
  if (!heard || heard === alias.name.toLowerCase()) return
  const c = collections(db).nameAliases
  if ((await c.countDocuments({ owner: who.owner })) >= MAX_ALIASES) return
  await c.updateOne(
    { _id: `${who.owner}:${heard}` },
    { $set: { owner: who.owner, heard, name: alias.name, email: alias.email, ...(who.expiresAt && { expiresAt: who.expiresAt }) }, $setOnInsert: { createdAt: now } },
    { upsert: true },
  )
}
