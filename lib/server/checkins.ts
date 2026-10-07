// After a meeting with other people: "How did the design review go? Any follow-ups?" A notice ten-ish
// minutes after it ends (the web by push, the iPhone schedules its own), and the user's answer, with
// the meeting's details as a note, becomes follow-ups for their OK: emails, a next meeting, promises.

import type { Db } from "mongodb"
import { prepPeople } from "@/lib/agent/prep"
import { collections } from "@/lib/db/mongo"
import type { SessionDoc } from "@/lib/db/schema"
import { isAllDay } from "@/lib/scheduling"
import { addMinutes, nowLocal } from "@/lib/time"
import type { CalendarEvent, Workspace } from "@/lib/workspace/types"
import { notice } from "./notices"
import { addNote } from "./notes"
import { buildWorkspace } from "./workspace"

/** Asked this long after it ends (people need a moment), for meetings that ended within the window. */
export const CHECKIN_AFTER_MIN = 5
const CHECKIN_WINDOW_MIN = 40
/** Only in waking hours. */
const QUIET = { from: 8, to: 22 }

/** A meeting worth asking about: timed, with someone else in it. */
export const worthAsking = (e: CalendarEvent, ownerEmail: string) => !isAllDay(e) && prepPeople(e, ownerEmail).length > 0

/** The question, as it's asked: on the notification, in the chat and on the iPhone. */
export function checkinQuestion(e: Pick<CalendarEvent, "title">): { title: string; body: string } {
  return { title: `How did ${e.title.slice(0, 80)} go?`, body: "Any follow-ups? Tell me and I'll set them up for your OK." }
}

/** Meetings with other people that ended in the last little while (oldest first). */
export function justEnded(events: CalendarEvent[], ownerEmail: string, local: string): CalendarEvent[] {
  return events.filter((e) => worthAsking(e, ownerEmail) && e.end <= addMinutes(local, -CHECKIN_AFTER_MIN) && e.end > addMinutes(local, -CHECKIN_WINDOW_MIN)).sort((a, b) => a.end.localeCompare(b.end))
}

/** Whether the user wants these (on unless turned off). */
export const checkinsOn = (session: Pick<SessionDoc, "checkins">) => session.checkins !== false

/**
 * The sweep: for everyone with a phone or browser to tell, meetings with others that just ended get
 * one question each. One calendar read per user per run.
 */
export async function runCheckins(db: Db, opts: { now?: Date; deadline?: number } = {}): Promise<{ sessions: number; asked: number }> {
  const now = opts.now ?? new Date()
  const stats = { sessions: 0, asked: 0 }
  const [web, phones] = await Promise.all([collections(db).pushSubs.distinct("sessionId", { expiresAt: { $gt: now } }), collections(db).deviceTokens.distinct("sessionId", { expiresAt: { $gt: now } })])
  for (const sessionId of [...new Set([...web, ...phones])].slice(0, 50)) {
    if (opts.deadline && Date.now() > opts.deadline) break
    const session = await collections(db).sessions.findOne({ _id: sessionId, expiresAt: { $gt: now } })
    if (!session || !checkinsOn(session)) continue
    const local = nowLocal(session.timeZone, now)
    const hour = Number(local.slice(11, 13))
    if (hour < QUIET.from || hour >= QUIET.to) continue
    stats.sessions++
    try {
      const ws = buildWorkspace(session, session.timeZone)
      const events = await ws.listEvents({ from: addMinutes(local, -CHECKIN_WINDOW_MIN - 5), to: local })
      for (const e of justEnded(events, ws.owner().email, local)) {
        const q = checkinQuestion(e)
        if (await notice(db, sessionId, { kind: "checkin", key: `${e.id}:${e.end}`, title: q.title, body: q.body, url: `/chat?checkin=${encodeURIComponent(e.id)}` }, now)) stats.asked++
      }
    } catch (err) {
      console.warn("[vaani] check-in failed for a session:", err instanceof Error ? err.message : err)
    }
  }
  return stats
}

/**
 * The note that goes with the user's answer: which meeting, who was in it, and what to do with
 * follow-ups. Null when the meeting can't be found (deleted since): the answer goes as it is.
 */
export async function checkinNote(workspace: Workspace, eventId: string): Promise<string | null> {
  if (!/^[A-Za-z0-9_@.-]{3,200}$/.test(eventId)) return null
  const e = await workspace.getEvent(eventId).catch(() => null)
  if (!e) return null
  const people = prepPeople(e, workspace.owner().email)
  return `[Check-in] You asked the user how ${JSON.stringify(e.title.slice(0, 120))} went (event ${e.id}, ${e.start.replace("T", " ")} to ${e.end.slice(11)}${people.length ? `, with ${people.join(", ")}` : ""}); their message answers that. Turn any follow-ups into changes for their OK: emails to those people (send_email, or propose_changes for several), a next meeting with them (create_event, inviting them), and what someone promised (track_promise, with the day). Their answer is already kept as a note on this meeting (no need to note it). If they only say how it went, acknowledge it in a sentence.`
}

/** The user's answer to "How did it go?", kept as a note about that meeting (for "what did we decide?"). */
export async function keepCheckinAnswer(db: Db, session: SessionDoc, workspace: Workspace, eventId: string, text: string): Promise<void> {
  if (!/^[A-Za-z0-9_@.-]{3,200}$/.test(eventId) || text.trim().length < 3) return
  const e = await workspace.getEvent(eventId).catch(() => null)
  if (!e) return
  await addNote(db, session, { about: e.title, people: prepPeople(e, workspace.owner().email), text, source: "checkin", eventId })
}

/** "How did Design review go? You met priya@acme.example. Any follow-ups?..." as the iPhone asks it: the meeting and people. */
export function askedCheckin(question: string | undefined): { about: string; people: string[] } | null {
  const m = question ? /^How did (.+?) go\?(?: You met (.+?)\.(?= |$))?/.exec(question.trim()) : null
  return m ? { about: m[1], people: m[2] ? m[2].split(/,\s*/) : [] } : null
}

/** Today's meetings with other people still to end, for the iPhone to schedule its own check-ins. */
export async function upcomingCheckins(workspace: Workspace, timeZone: string, now = new Date()): Promise<{ id: string; title: string; end: string; people: string[] }[]> {
  const local = nowLocal(timeZone, now)
  const events = await workspace.listEvents({ from: local, to: `${local.slice(0, 10)}T23:59` })
  const owner = workspace.owner().email
  return events
    .filter((e) => worthAsking(e, owner) && e.end > local)
    .sort((a, b) => a.end.localeCompare(b.end))
    .slice(0, 12)
    .map((e) => ({ id: e.id, title: e.title.slice(0, 120), end: e.end, people: prepPeople(e, owner) }))
}
