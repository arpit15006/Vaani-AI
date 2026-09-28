import type { Db } from "mongodb"
import { isToolUIPart } from "ai"
import type { VaaniUIMessage } from "@/lib/agent/types"
import { learnAlias } from "@/lib/db/people"
import { memoryOwner } from "@/lib/db/memories"
import type { SessionDoc } from "@/lib/db/schema"
import { splitRecipients } from "@/lib/email/recipients"
import { directoryAliases, directoryNames, type Person } from "@/lib/people/directory"
import { misheardNames } from "@/lib/voice/names"

/** Addresses of emails the user approved in this assistant message (single sends and plan steps). */
export function approvedRecipients(message: VaaniUIMessage | undefined): string[] {
  const out: string[] = []
  for (const p of message?.parts ?? []) {
    if (!isToolUIPart(p) || p.state !== "output-available") continue
    const input = p.input as { to?: string; changes?: { tool: string; input: { to?: string } }[] }
    if (p.type === "tool-send_email" && input?.to) out.push(...splitRecipients(input.to).valid)
    if (p.type === "tool-propose_changes") for (const c of input?.changes ?? []) if (c.tool === "send_email" && c.input?.to) out.push(...splitRecipients(c.input.to).valid)
  }
  return out.map((a) => a.toLowerCase())
}

/**
 * After a spoken turn: if a misheard name ("Uttarj") pointed at someone and the
 * user then approved an email to that person, remember the spelling so it
 * resolves straight away next time. A guess the user rejected is never learned.
 */
export async function learnSpellings(db: Db, session: SessionDoc, spoken: string, directory: Person[], messages: VaaniUIMessage[]): Promise<number> {
  const hints = misheardNames(spoken, directoryNames(directory), directoryAliases(directory))
  if (hints.length === 0) return 0
  const sentTo = new Set(approvedRecipients(messages.at(-1)))
  let learned = 0
  for (const h of hints) {
    const person = directory.find((p) => p.name.toLowerCase() === h.meant.toLowerCase())
    const email = person?.emails.find((e) => sentTo.has(e))
    if (!person || !email || person.aliases.includes(h.heard.toLowerCase())) continue
    await learnAlias(db, memoryOwner(session), { heard: h.heard, name: person.name, email })
    learned++
  }
  return learned
}
