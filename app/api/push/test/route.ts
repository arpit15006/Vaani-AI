import { hitLimit } from "@/lib/db/rate-limit"
import { jsonError } from "@/lib/server/http"
import { pushConfigured, sendToSession } from "@/lib/server/push"
import { requireSession } from "@/lib/server/require-session"

/** POST /api/push/test: send a sample reminder so the user can see it works. */
export async function POST(req: Request) {
  const ctx = await requireSession(req)
  if (ctx instanceof Response) return ctx
  if (!pushConfigured()) return jsonError(503, "Reminders aren't set up on this server.")
  if (!(await hitLimit(ctx.db, "push-test", ctx.session._id, 5, 60 * 60_000)).ok) return jsonError(429, "That's enough test notifications for now.")
  try {
    const sent = await sendToSession(ctx.db, ctx.session._id, {
      title: "Daily standup",
      body: "In 10 min, at 10:00 · Google Meet (this is a test reminder)",
      url: "/chat",
      tag: "test",
    })
    if (sent === 0) return jsonError(404, "Reminders are off in this browser. Turn them on first.")
    return Response.json({ sent })
  } catch (err) {
    console.error("[vaani] test push failed:", err instanceof Error ? err.message : err)
    return jsonError(502, "The push service didn't accept the notification. Try turning reminders off and on.")
  }
}
