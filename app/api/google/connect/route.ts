import { cookies } from "next/headers"
import { getDb } from "@/lib/db/mongo"
import { touchSession } from "@/lib/db/sessions"
import { googleConfigured, OAUTH_COOKIE, redirectUriFor, startGoogleAuth } from "@/lib/google/oauth"
import { readSessionId } from "@/lib/server/http"

/** Starts "Connect Google": remembers state + PKCE verifier, then sends the user to Google. */
export async function GET(req: Request) {
  const back = (reason: string) => Response.redirect(new URL(`/chat?google=${reason}`, req.url), 303)
  if (!googleConfigured()) return back("unavailable")

  const sessionId = await readSessionId()
  if (!sessionId || !(await touchSession(await getDb(), sessionId))) return back("no-session")

  // ?drive=1: also Google Drive (read-only names and links), for "find the PDF Rahul sent".
  const { url, state, verifier } = await startGoogleAuth(redirectUriFor(req), { drive: new URL(req.url).searchParams.get("drive") === "1" })
  ;(await cookies()).set(OAUTH_COOKIE, `${state}.${verifier}`, {
    httpOnly: true,
    sameSite: "lax", // sent on Google's top-level redirect back to us
    secure: process.env.NODE_ENV === "production",
    path: "/api/google",
    maxAge: 600,
  })
  return Response.redirect(url, 303)
}
