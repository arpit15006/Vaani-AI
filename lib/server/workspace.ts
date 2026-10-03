import type { SessionDoc } from "@/lib/db/schema"
import { googleAccessToken } from "@/lib/google/oauth"
import { DemoWorkspace } from "@/lib/workspace/demo"
import { GoogleWorkspace } from "@/lib/workspace/google"
import { calendarCache } from "./calendar-cache"

/** The workspace a session acts on: the sandbox, or the connected Google account. */
export function buildWorkspace(session: SessionDoc, timeZone = session.timeZone): DemoWorkspace | GoogleWorkspace {
  const google = session.google
  return google
    ? new GoogleWorkspace({ name: google.name, email: google.email }, timeZone, () => googleAccessToken(session._id, google.refreshToken), fetch, calendarCache(google.sub))
    : new DemoWorkspace(session.workspace, timeZone)
}
