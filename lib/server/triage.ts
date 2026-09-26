import type { LanguageModel } from "ai"
import type { Db } from "mongodb"
import { getModel } from "@/lib/agent/model"
import { senderAddress, triageEmail } from "@/lib/agent/triage"
import { collections } from "@/lib/db/mongo"
import type { SessionDoc, TriageDoc } from "@/lib/db/schema"
import { SESSION_TTL_MS } from "@/lib/db/sessions"
import { agentContext } from "./agent-context"
import { propose } from "./proposals"
import { backgroundBudget } from "./routines"

const MAX_PER_RUN = 5

/**
 * Triages this session's unread mail that hasn't been triaged yet: one
 * tool-less model call per email. Replies are drafted into Requests, addressed
 * by code to the original sender; nothing is sent without approval.
 */
export async function triageSession(db: Db, session: SessionDoc, opts: { model?: LanguageModel; now?: Date } = {}) {
  const now = opts.now ?? new Date()
  const { workspace } = agentContext(db, session)
  const unread = await workspace.listEmails({ unreadOnly: true, limit: 10 })
  const done = new Set((await collections(db).triage.find({ sessionId: session._id, emailId: { $in: unread.map((m) => m.id) } }, { projection: { emailId: 1 } }).toArray()).map((t) => t.emailId))
  const todo = unread.filter((m) => !done.has(m.id)).slice(0, MAX_PER_RUN)
  const model = opts.model ?? getModel({ privateData: Boolean(session.google), route: "light" })
  const owner = workspace.owner()
  const stats = { triaged: 0, drafts: 0, urgent: 0, phishing: 0, skipped: 0 }

  for (const summary of todo) {
    if (!(await backgroundBudget(db, session._id))) {
      stats.skipped = todo.length - stats.triaged
      break
    }
    // Claim the email first (atomic upsert): overlapping runs can't draft twice.
    const _id = `${session._id}:${summary.id}`
    const claim = await collections(db).triage.updateOne(
      { _id },
      { $setOnInsert: { _id, sessionId: session._id, emailId: summary.id, from: summary.from, subject: summary.subject, category: "fyi", summary: "", by: "model", createdAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) } satisfies TriageDoc },
      { upsert: true },
    )
    if (claim.upsertedCount === 0) continue
    try {
      const email = await workspace.readEmail(summary.id)
      const t = await triageEmail(model, email, owner)
      let proposalId: string | undefined
      const to = senderAddress(email.from)
      if (t.reply && to && to !== owner.email.toLowerCase()) {
        const p = await propose(db, session, {
          source: "triage",
          sourceLabel: "Inbox triage",
          tool: "send_email",
          input: { to, subject: /^re:/i.test(email.subject) ? email.subject : `Re: ${email.subject}`, body: t.reply },
          warning: `Drafted by Vaani from ${to}'s email. Read it before sending.`,
          notify: false,
        })
        proposalId = p._id
        stats.drafts++
      }
      await collections(db).triage.updateOne({ _id }, { $set: { category: t.category, summary: t.summary, by: t.by, ...(proposalId && { proposalId }) } })
      stats.triaged++
      if (t.category === "urgent") stats.urgent++
      if (t.category === "phishing") stats.phishing++
    } catch (err) {
      // Release the claim so the next run retries this email.
      await collections(db).triage.deleteOne({ _id })
      throw err
    }
  }
  return stats
}

export async function listTriage(db: Db, sessionId: string) {
  return collections(db).triage.find({ sessionId }).sort({ createdAt: -1 }).limit(20).toArray()
}
