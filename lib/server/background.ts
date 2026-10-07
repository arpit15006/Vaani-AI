import type { LanguageModel } from "ai"
import { deliveryFor } from "./notices"
import type { Db } from "mongodb"
import { getModel } from "@/lib/agent/model"
import { gatherPrep, prepPeople, summarizePrep } from "@/lib/agent/prep"
import { collections } from "@/lib/db/mongo"
import type { BriefDoc, SessionDoc } from "@/lib/db/schema"
import { isAllDay } from "@/lib/scheduling"
import { addMinutes, nowLocal } from "@/lib/time"
import { agentContext } from "./agent-context"
import { sendToSession, type Sender } from "./push"
import { backgroundBudget } from "./routines"
import { triageSession } from "./triage"

// Prep lands 20-45 minutes before a meeting: after the 15-min cron's first
// chance, before the 10-25 min reminder.
const PREP_FROM_MIN = 20
const PREP_UNTIL_MIN = 45

/** Briefs every meeting starting soon, once each (the brief's _id is unique per event start). */
export async function prepSession(db: Db, session: SessionDoc, timeZone: string, opts: { model?: LanguageModel; send?: Sender; now?: Date } = {}) {
  const now = opts.now ?? new Date()
  const ctx = agentContext(db, session, timeZone)
  const local = nowLocal(timeZone, now)
  const events = await ctx.workspace.listEvents({ from: addMinutes(local, PREP_FROM_MIN), to: addMinutes(local, PREP_UNTIL_MIN) })
  const owner = ctx.workspace.owner().email
  // Only meetings with someone: a solo block (gym, focus time) has nothing to prep.
  const soon = events.filter(
    (e) => e.start > addMinutes(local, PREP_FROM_MIN) && e.start <= addMinutes(local, PREP_UNTIL_MIN) && !isAllDay(e) && prepPeople(e, owner).length > 0,
  )
  let briefed = 0
  for (const event of soon) {
    const _id = `${session._id}:${event.id}:${event.start}`
    // Claim first so overlapping cron runs brief a meeting once.
    const claim = await collections(db).briefs.updateOne(
      { _id },
      { $setOnInsert: { _id, sessionId: session._id, eventId: event.id, title: event.title, start: event.start, bullets: [], sources: [], createdAt: now, expiresAt: new Date(now.getTime() + 2 * 24 * 60 * 60_000) } satisfies BriefDoc },
      { upsert: true },
    )
    if (claim.upsertedCount === 0 || !(await backgroundBudget(db, session._id))) continue
    try {
      const prep = await gatherPrep(ctx.workspace, event, ctx.deps.search)
      const bullets = await summarizePrep(opts.model ?? getModel({ privateData: Boolean(session.google), route: "light", background: true }), prep)
      await collections(db).briefs.updateOne({ _id }, { $set: { bullets, sources: prep.web.map((w) => w.url) } })
      // Switched off, or in quiet hours: not sent (a prep held until after the meeting is no use).
      if (opts.send && deliveryFor(session, "prep", now) === "now") await sendToSession(db, session._id, { title: `Prep: ${event.title} at ${event.start.slice(11)}`, body: bullets.map((b) => `• ${b}`).join("\n").slice(0, 300), url: "/chat", tag: `prep-${event.id}` }, opts.send)
      briefed++
    } catch (err) {
      await collections(db).briefs.deleteOne({ _id })
      console.error("[vaani] meeting prep failed:", err instanceof Error ? err.message : err)
    }
  }
  return briefed
}

/**
 * The background agent, per session that turned on notifications: triage new
 * mail (drafting replies into Requests) and brief upcoming meetings.
 */
export async function runBackgroundAgent(db: Db, opts: { send?: Sender; now?: Date; model?: LanguageModel; maxSessions?: number; deadline?: number } = {}) {
  const now = opts.now ?? new Date()
  const stats = { sessions: 0, triaged: 0, drafts: 0, briefs: 0, errors: 0 }
  // The sessions that waited longest first: a pass cut short by the deadline never starves the same ones.
  const subs = await collections(db).pushSubs.aggregate<{ _id: string; timeZone: string }>([
    { $match: { expiresAt: { $gt: now } } },
    { $group: { _id: "$sessionId", timeZone: { $first: "$timeZone" }, last: { $min: { $ifNull: ["$backgroundAt", new Date(0)] } } } },
    { $sort: { last: 1 } },
    { $limit: opts.maxSessions ?? 50 },
  ]).toArray()
  for (const { _id: sessionId, timeZone } of subs) {
    if (opts.deadline && Date.now() > opts.deadline) break // the rest waits for the next tick
    await collections(db).pushSubs.updateMany({ sessionId }, { $set: { backgroundAt: now } })
    const session = await collections(db).sessions.findOne({ _id: sessionId, expiresAt: { $gt: now } })
    if (!session) continue
    stats.sessions++
    // Separately, so a failing inbox never stops meeting prep (or the other way round).
    try {
      const t = await triageSession(db, session, { model: opts.model, now })
      stats.triaged += t.triaged
      stats.drafts += t.drafts
      if (opts.send && (t.drafts || t.urgent)) {
        const parts = [t.urgent && `${t.urgent} urgent`, t.drafts && `${t.drafts} ${t.drafts === 1 ? "reply" : "replies"} drafted for your OK`].filter(Boolean)
        await sendToSession(db, session._id, { title: "Inbox triaged", body: parts.join(", "), url: "/chat?review=1", tag: "triage" }, opts.send)
      }
    } catch (err) {
      stats.errors++
      console.error("[vaani] inbox triage failed for a session:", err instanceof Error ? err.message : err)
    }
    try {
      stats.briefs += await prepSession(db, session, timeZone, { model: opts.model, send: opts.send, now })
    } catch (err) {
      stats.errors++
      console.error("[vaani] meeting prep failed for a session:", err instanceof Error ? err.message : err)
    }
  }
  return stats
}
