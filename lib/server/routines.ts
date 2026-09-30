import type { LanguageModel } from "ai"
import type { Db } from "mongodb"
import { runHeadless } from "@/lib/agent/headless"
import { describeSchedule } from "@/lib/routines"
import { getModel } from "@/lib/agent/model"
import { proposingTools } from "@/lib/agent/proposals"
import { createTools } from "@/lib/agent/tools"
import { hitLimit } from "@/lib/db/rate-limit"
import { claimDueRoutine, saveRoutineResult } from "@/lib/db/routines"
import { collections } from "@/lib/db/mongo"
import type { RoutineDoc } from "@/lib/db/schema"
import { agentContext, contextNotes } from "./agent-context"
import { propose } from "./proposals"
import { sendToSession, type Sender } from "./push"

const DAY = 24 * 60 * 60_000
// Background work shares the free model quota with live chats, so it's capped hard.
export const BACKGROUND_DAILY_LIMIT = Number(process.env.BACKGROUND_DAILY_LIMIT) || 100
export const BACKGROUND_SESSION_LIMIT = 20

/**
 * Budget check for any background model call (routines, triage, meeting prep).
 * The session's own cap is checked first, so a session over it doesn't use up
 * everyone's shared budget.
 */
export async function backgroundBudget(db: Db, sessionId: string) {
  if (!(await hitLimit(db, "bg-session", sessionId, BACKGROUND_SESSION_LIMIT, DAY)).ok) return false
  return (await hitLimit(db, "bg-global", "all", BACKGROUND_DAILY_LIMIT, DAY)).ok
}

/**
 * Runs one routine: the user's instruction through the agent, headless. Reads
 * happen; writes become proposals for the user to approve. The result is
 * stored on the routine and pushed to their phone.
 */
export async function runRoutine(db: Db, routine: RoutineDoc, opts: { model?: LanguageModel; send?: Sender; now?: Date } = {}) {
  const session = await collections(db).sessions.findOne({ _id: routine.sessionId })
  if (!session) return { ok: false, text: "Session expired." }
  // A routine lives as long as its session.
  await collections(db).routines.updateOne({ _id: routine._id }, { $max: { expiresAt: session.expiresAt } })
  const at = opts.now ?? new Date()
  let text: string
  let ok = true
  let proposals = 0
  try {
    if (!(await backgroundBudget(db, session._id))) throw new Error("Today's background budget is used up; it'll run next time.")
    const ctx = agentContext(db, session, routine.timeZone)
    const tools = proposingTools(createTools(ctx.workspace, ctx.deps), async (tool, input) => {
      const p = await propose(db, session, { source: "routine", sourceLabel: `Routine: ${routine.title}`, tool, input, notify: false })
      proposals++
      return { id: p._id, summary: p.summary }
    })
    const model = opts.model ?? getModel({ privateData: Boolean(session.google) })
    const out = await runHeadless({ model, tools, workspace: ctx.workspace, timeZone: routine.timeZone, task: routine.instruction, notes: await contextNotes(db, session), now: at })
    text = out.text || "Done."
  } catch (err) {
    ok = false
    text = err instanceof Error ? err.message.slice(0, 200) : "The routine failed."
    console.error(`[vaani] routine ${routine._id} failed:`, text)
  }
  await saveRoutineResult(db, routine._id, { text, ok, proposals, at })
  if (opts.send) {
    const body = proposals ? `${text} (${proposals} change${proposals === 1 ? "" : "s"} waiting for your OK)` : text
    await sendToSession(db, session._id, { title: routine.title, body: body.slice(0, 240), url: proposals ? "/chat?review=1" : "/chat", tag: routine._id }, opts.send).catch(() => {})
  }
  return { ok, text, proposals }
}

/** Cron: runs every routine that's due, a few per pass. */
export async function runDueRoutines(db: Db, opts: { model?: LanguageModel; send?: Sender; now?: Date; max?: number; deadline?: number } = {}) {
  let ran = 0
  for (let i = 0; i < (opts.max ?? 5); i++) {
    if (opts.deadline && Date.now() > opts.deadline) break
    const routine = await claimDueRoutine(db, opts.now)
    if (!routine) break
    await runRoutine(db, routine, opts)
    ran++
  }
  return ran
}

/** What the app shows for a routine. */
export const publicRoutine = (r: RoutineDoc) => ({
  id: r._id,
  title: r.title,
  instruction: r.instruction,
  when: describeSchedule(r.schedule),
  enabled: r.enabled,
  nextRunAt: r.enabled ? r.nextRunAt : null,
  lastResult: r.lastResult ?? null,
})
