// Everyone the user can email, in one place: Google contacts, people they've
// emailed ("Other contacts"), the inbox, event attendees, facts they asked
// Vaani to remember ("Utkarsh's email is ..."), and names the recogniser
// keeps mishearing. Pure, so it's easy to test and cheap to rebuild per turn.

import { parseAddress } from "@/lib/email/recipients"
import { soundsAlike } from "@/lib/voice/names"
import type { Contact } from "@/lib/workspace/types"

export interface Person {
  name: string
  emails: string[]
  /** Where we know them from, best first. */
  sources: string[]
  /** Other spellings heard for them ("uttarj"). */
  aliases: string[]
}

export interface PersonMatch {
  name: string
  email: string
  /** How the name matched: "name", "first name", "alias", "sounds like"... */
  via: string
  score: number
}

/** Automated senders nobody reads replies to. */
export const isNoReply = (email: string) => /no-?reply|notifications?@|mailer-daemon/i.test(email)

// A saved contact's name beats one guessed from an address.
const RANK: Record<string, number> = { memory: 0, contacts: 1, other: 2, sent: 3, calendar: 4, inbox: 5 }

/** "Remember that Utkarsh's email is u@x.com" -> Utkarsh, u@x.com. */
export function contactsFromMemories(memories: string[]): Contact[] {
  const out: Contact[] = []
  const re = /([A-Z][\w.'’-]*(?:\s+[A-Z][\w.'’-]*){0,3}?)(?:['’]s)?\s+(?:personal\s+|work\s+|official\s+)?(?:e-?mail(?:\s+(?:id|address))?|mail\s+id|address)\s*(?:is|:|=|-)?\s*([^\s,;<>()]+@[^\s,;<>()]+\.[a-z]{2,})/gi
  for (const text of memories)
    for (const m of text.matchAll(re)) {
      const name = m[1].replace(/^(?:(?:remember|note|save|that|my|friend|colleague)\s+)+/i, "").replace(/['’]s$/, "").trim()
      const addr = parseAddress(m[2].replace(/[.)]+$/, ""))
      if (name && addr) out.push({ name, email: addr.email, source: "memory" })
    }
  return out
}

export function buildDirectory(input: {
  contacts: Contact[]
  memories?: string[]
  aliases?: { heard: string; name: string; email: string }[]
  ownerEmail?: string
}): Person[] {
  const byEmail = new Map<string, { name: string; rank: number; sources: Set<string>; aliases: Set<string> }>()
  const owner = input.ownerEmail?.toLowerCase()
  for (const c of [...contactsFromMemories(input.memories ?? []), ...input.contacts]) {
    const email = c.email.toLowerCase()
    if (!email || email === owner || isNoReply(email)) continue
    // A name only guessed from the address ("rahul@..." -> "Rahul") loses to any real display name.
    const guessed = c.name.toLowerCase().replace(/[^a-z]/g, "") === email.split("@")[0].replace(/[^a-z]/g, "")
    const rank = (RANK[c.source] ?? 9) + (guessed ? 10 : 0)
    const entry = byEmail.get(email)
    if (!entry) byEmail.set(email, { name: c.name, rank, sources: new Set([c.source]), aliases: new Set() })
    else {
      entry.sources.add(c.source)
      if (rank < entry.rank && c.name) Object.assign(entry, { name: c.name, rank })
    }
  }
  for (const a of input.aliases ?? []) byEmail.get(a.email.toLowerCase())?.aliases.add(a.heard.toLowerCase())

  // One person per name: the same "Priya Sharma" at two addresses is one person with two emails.
  const people = new Map<string, Person & { rank: number }>()
  for (const [email, e] of byEmail) {
    const key = e.name.toLowerCase()
    const p = people.get(key)
    if (!p) people.set(key, { name: e.name, emails: [email], sources: [...e.sources], aliases: [...e.aliases], rank: e.rank })
    else {
      // The better-known address first.
      if (e.rank < p.rank) p.emails.unshift(email)
      else p.emails.push(email)
      p.sources = [...new Set([...p.sources, ...e.sources])]
      p.aliases = [...new Set([...p.aliases, ...e.aliases])]
      p.rank = Math.min(p.rank, e.rank)
    }
  }
  return [...people.values()].sort((a, b) => a.rank - b.rank).map((p) => ({ name: p.name, emails: p.emails, sources: p.sources, aliases: p.aliases }))
}

const words = (s: string): string[] => s.toLowerCase().match(/[a-z]+/g) ?? []

/**
 * People matching a spoken or typed name, best first: exact name or learned
 * alias, then first/last name, then prefix, then names that sound alike
 * ("Udkars" -> Utkarsh). An address matches itself. One match per address:
 * two "Priya Sharma"s (or one with two addresses) both show, so the caller
 * can see the choice instead of silently getting the first.
 */
export function findPeople(directory: Person[], query: string, limit = 5): PersonMatch[] {
  const q = query.trim().toLowerCase().replace(/['’]s\b/g, "")
  if (!q) return []
  const qWords = words(q)
  const matches: PersonMatch[] = []
  for (const p of directory) {
    const name = p.name.toLowerCase()
    const nameWords = words(name)
    let best: { score: number; via: string } = { score: 0, via: "" }
    const consider = (score: number, via: string) => {
      if (score > best.score) best = { score, via }
    }
    if (q.includes("@")) {
      if (p.emails.includes(q)) consider(1, "address")
    } else {
      if (name === q) consider(1, "name")
      if (p.aliases.includes(q)) consider(0.98, "learned spelling")
      if (qWords.length && qWords.every((w) => nameWords.includes(w))) consider(qWords.length > 1 ? 0.97 : 0.93, "name")
      if (q.length >= 3 && nameWords.some((w) => w.startsWith(q))) consider(0.8, "start of name")
      if (p.emails.some((e) => e.split("@")[0].includes(q.replace(/\s+/g, "")))) consider(0.75, "address")
      // Sound: whole query against each name word and the full name.
      for (const w of [...nameWords, name]) {
        const s = Math.max(...qWords.map((qw) => soundsAlike(qw, w)), soundsAlike(q, w))
        if (s >= 0.75) consider(0.6 + 0.3 * s, "sounds like")
      }
    }
    if (best.score < 0.6) continue
    for (const email of q.includes("@") ? [q] : p.emails) matches.push({ name: p.name, email, via: best.via, score: Math.round(best.score * 100) / 100 })
  }
  return matches.sort((a, b) => b.score - a.score).slice(0, limit)
}

/** Every name worth listening for: full names, first and last names, learned spellings. */
export function directoryNames(directory: Person[]): string[] {
  const names = new Set<string>()
  for (const p of directory) {
    names.add(p.name)
    for (const w of p.name.match(/[A-Za-z]{3,}/g) ?? []) names.add(w)
  }
  return [...names]
}

/** Learned mishearings: heard spelling -> the person's name. */
export function directoryAliases(directory: Person[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const p of directory) for (const a of p.aliases) out[a] = p.name
  return out
}
