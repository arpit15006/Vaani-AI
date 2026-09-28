import { cookies } from "next/headers"
import { getDb } from "@/lib/db/mongo"
import { linkGoogle, touchSession } from "@/lib/db/sessions"
import { forgetContacts } from "@/lib/db/people"
import { finishGoogleAuth, OAUTH_COOKIE, redirectUriFor, statesMatch } from "@/lib/google/oauth"
import { readSessionId } from "@/lib/server/http"

/** Google redirects here. Verify state, exchange the code, store the encrypted refresh token. */
export async function GET(req: Request) {
  const back = (reason: string) => Response.redirect(new URL(`/chat?google=${reason}`, req.url), 303)
  const params = new URL(req.url).searchParams
  const jar = await cookies()
  const pending = jar.get(OAUTH_COOKIE)?.value
  jar.delete({ name: OAUTH_COOKIE, path: "/api/google" })

  if (params.get("error")) return back("cancelled") // e.g. access_denied
  const [state, verifier] = pending?.split(".") ?? []
  if (!state || !verifier || !statesMatch(state, params.get("state"))) return back("error")
  const code = params.get("code")
  if (!code) return back("error")

  const sessionId = await readSessionId()
  const db = await getDb()
  if (!sessionId || !(await touchSession(db, sessionId))) return back("no-session")

  try {
    const link = await finishGoogleAuth(code, verifier, redirectUriFor(req))
    await linkGoogle(db, sessionId, link)
    // New permissions (e.g. contacts just allowed): don't serve an address book cached without them.
    await forgetContacts(db, `google:${link.sub}`)
    return back("connected")
  } catch (err) {
    console.error("[vaani] google connect failed:", err instanceof Error ? err.message : err)
    return back("error")
  }
}
