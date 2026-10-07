// Meetings to travel to: today's and tomorrow morning's, with a real address (not a Meet or Zoom link).
// The iPhone works out the drive with Apple Maps (traffic included, on the phone) and says when to leave.

import { isAllDay } from "@/lib/scheduling"
import { addMinutes, nowLocal } from "@/lib/time"
import type { Workspace } from "@/lib/workspace/types"

const ONLINE = /\b(google meet|meet\.google|zoom|teams|webex|skype|hangouts?|online|virtual|video call|phone call|call|whatsapp|slack|discord|tbd|tba|n\/a)\b/i

/** A place someone can drive to: not a link, not "Zoom" or "online", more than a couple of letters. */
export function isPhysicalPlace(location: string | undefined): boolean {
  const l = location?.trim() ?? ""
  if (l.length < 3 || /https?:\/\/|www\.|\.(com|io|us)\//i.test(l) || ONLINE.test(l)) return false
  return /[a-z]{3,}/i.test(l)
}

/** The next places to be, up to noon tomorrow (soonest first, at most five). */
export async function placesToGo(workspace: Workspace, timeZone: string, now = new Date()): Promise<{ id: string; title: string; start: string; location: string }[]> {
  const local = nowLocal(timeZone, now)
  const until = `${addMinutes(local, 24 * 60).slice(0, 10)}T12:00`
  const events = await workspace.listEvents({ from: local, to: until })
  return events
    .filter((e) => e.start > local && !isAllDay(e) && isPhysicalPlace(e.location))
    .sort((a, b) => a.start.localeCompare(b.start))
    .slice(0, 5)
    .map((e) => ({ id: e.id, title: e.title.slice(0, 120), start: e.start, location: e.location!.trim().slice(0, 200) }))
}
