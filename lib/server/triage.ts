import type { LanguageModel } from "ai"
import type { Db } from "mongodb"
import { rateLimited } from "@/lib/agent/fallback"
import { getModel } from "@/lib/agent/model"
import { senderAddress, triageEmail, triageEmails, type Triage } from "@/lib/agent/triage"
import { collections } from "@/lib/db/mongo"
import type { SessionDoc, TriageDoc } from "@/lib/db/schema"
import { SESSION_TTL_MS } from "@/lib/db/sessions"
import { isNoReply } from "@/lib/people/directory"
import { GoogleAuthExpiredError } from "@/lib/workspace/google"
import type { Workspace } from "@/lib/workspace/types"
import { agentContext } from "./agent-context"
import { dueFrom } from "@/lib/promises"
import { addPromise } from "./promises"
import { propose } from "./proposals"
import { backgroundBudget } from "./routines"

const MAX_PER_RUN = 5
/** Attempts before an email that keeps failing is filed as fyi, so it can't block the rest forever. */
export const MAX_TRIAGE_FAILURES = 3

/**
 * Triages this session's unread mail that hasn't been triaged yet: the new ones
 * together in one tool-less model call, then (for any that didn't come back) one
 * call each. Replies are drafted into Requests, addressed by code to the original
 * sender; nothing is sent without approval.
 */
export async function triageSession(db: Db, session: SessionDoc, opts: { model?: LanguageModel; now?: Date; deadline?: number; max?: number; workspace?: Workspace } = {}) {
  const now = opts.now ?? new Date()
  // The caller's own workspace when it has one (the briefing): Google is asked once for the same unread list.
  const workspace = opts.workspace ?? agentContext(db, session).workspace
  // Only the Primary tab is worth a model's time; promotions and social never need a reply.
  const unread = await workspace.listEmails({ unreadOnly: true, primaryOnly: true, limit: 10 })
  const done = new Set(
    (await collections(db).triage.find({ sessionId: session._id, emailId: { $in: unread.map((m) => m.id) }, retry: { $ne: true } }, { projection: { emailId: 1 } }).toArray()).map((t) => t.emailId),
  )
  const todo = unread.filter((m) => !done.has(m.id)).slice(0, opts.max ?? MAX_PER_RUN)
  const model = opts.model ?? getModel({ privateData: Boolean(session.google), route: "light", background: true })
  const owner = workspace.owner()
  const stats = { triaged: 0, drafts: 0, urgent: 0, phishing: 0, skipped: 0, failed: 0 }

  // All of them in one call when there's time and budget for it; any it can't do go one at a time below.
  const sorted = new Map<string, Triage>()
  if (todo.length >= 2 && !(opts.deadline && Date.now() > opts.deadline) && (await backgroundBudget(db, session._id))) {
    try {
      const emails = await Promise.all(todo.map((m) => workspace.readEmail(m.id)))
      for (const [id, t] of await triageEmails(model, emails, owner)) sorted.set(id, t)
    } catch (err) {
      if (err instanceof GoogleAuthExpiredError) throw err
      console.warn("[vaani] triage batch fell back to one at a time:", err instanceof Error ? err.message : err)
    }
  }

  for (const summary of todo) {
    // Out of time (a briefing waiting on this): the rest are sorted by the code's rules for now, and by the model next run.
    if (opts.deadline && Date.now() > opts.deadline) {
      stats.skipped = todo.length - stats.triaged
      break
    }
    if (!sorted.has(summary.id) && !(await backgroundBudget(db, session._id))) {
      stats.skipped = todo.length - stats.triaged
      break
    }
    // Claim the email first (atomic upsert, or taking over a failed attempt): overlapping runs can't draft twice.
    const _id = `${session._id}:${summary.id}`
    const c = collections(db).triage
    const claim = await c.updateOne(
      { _id },
      { $setOnInsert: { _id, sessionId: session._id, emailId: summary.id, from: summary.from, subject: summary.subject, category: "fyi", summary: "", by: "model", createdAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) } satisfies TriageDoc },
      { upsert: true },
    )
    if (claim.upsertedCount === 0 && (await c.updateOne({ _id, retry: true }, { $unset: { retry: "" } })).modifiedCount === 0) continue
    try {
      const email = await workspace.readEmail(summary.id)
      const t = sorted.get(summary.id) ?? (await triageEmail(model, email, owner))
      let proposalId: string | undefined
      const to = senderAddress(email.from)
      if (t.reply && to && to !== owner.email.toLowerCase() && !isNoReply(to)) {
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
      // A promise in it ("I'll send the report Friday", "can you review it by Monday?"): noted, dated from when it came.
      if (t.promise && to && !isNoReply(to)) {
        const name = email.from.replace(/<[^>]*>/, "").replace(/"/g, "").trim() || to.split("@")[0]
        await addPromise(db, session, { who: t.promise.who, what: t.promise.what, due: dueFrom(t.promise.when ?? "", email.receivedAt.slice(0, 10)), person: { name, email: to }, source: "email", sourceRef: email.id }, now).catch(() => null)
      }
      stats.triaged++
      if (t.category === "urgent") stats.urgent++
      if (t.category === "phishing") stats.phishing++
    } catch (err) {
      // An expired Google connection fails every email alike: release the claim and stop.
      if (err instanceof GoogleAuthExpiredError) {
        await c.deleteOne({ _id })
        throw err
      }
      // Every model busy (the free tier's per-minute budget): the rest wait for the next run, sorted by
      // the code's rules meanwhile. Not this email's fault, so not counted against it.
      if (rateLimited(err)) {
        await c.updateOne({ _id }, { $set: { retry: true } })
        stats.skipped = todo.length - stats.triaged
        break
      }
      // Anything else may be this one email: count it, let the next run retry, and move on.
      stats.failed++
      console.error("[vaani] triage failed for an email:", err instanceof Error ? err.message : err)
      const failed = await c.findOneAndUpdate({ _id }, { $inc: { failures: 1 } }, { returnDocument: "after" })
      await c.updateOne(
        { _id },
        (failed?.failures ?? 0) >= MAX_TRIAGE_FAILURES
          ? { $set: { category: "fyi", summary: "Vaani couldn't sort this email.", by: "code" } }
          : { $set: { retry: true } },
      )
    }
  }
  return stats
}

export async function listTriage(db: Db, sessionId: string) {
  return collections(db).triage.find({ sessionId }).sort({ createdAt: -1 }).limit(20).toArray()
}
