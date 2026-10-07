// Unsubscribing for the user, with their OK: by the sender's own List-Unsubscribe header. One click
// (an RFC 8058 POST) when offered; else an "unsubscribe" email from the user's Gmail; else the link is
// handed to the user (a page may need a click we can't make). The URL comes from an email, so it's
// only ever a public https host, with no redirects followed.

import type { BulkSender, Workspace } from "@/lib/workspace/types"

/** A public https address (never localhost, a bare IP, or a private name). */
export function safeUrl(raw: string): URL | null {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (u.protocol !== "https:" || u.username || u.password) return null
  const host = u.hostname.toLowerCase()
  if (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/.test(host) || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(":") || !host.includes(".")) return null
  return u
}

export type UnsubscribeResult = { sender: string; how: "one-click" | "email" | "link" | "none"; ok: boolean; link?: string }

export async function unsubscribeFrom(workspace: Workspace, s: BulkSender, fetchImpl: typeof fetch = fetch): Promise<UnsubscribeResult> {
  const url = s.unsubscribe.url ? safeUrl(s.unsubscribe.url) : null
  if (url && s.unsubscribe.oneClick) {
    const res = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click", redirect: "manual", signal: AbortSignal.timeout(8000) }).catch(() => null)
    if (res && res.status < 400) return { sender: s.name, how: "one-click", ok: true }
  }
  if (s.unsubscribe.mailto) {
    const m = /^mailto:([^?]+)(?:\?(.*))?$/i.exec(s.unsubscribe.mailto)
    const to = m ? decodeURIComponent(m[1]) : ""
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      const params = new URLSearchParams(m?.[2] ?? "")
      await workspace.sendEmail({ to, subject: (params.get("subject") ?? "unsubscribe").slice(0, 200), body: (params.get("body") ?? "Please unsubscribe me from this list.").slice(0, 500) })
      return { sender: s.name, how: "email", ok: true }
    }
  }
  if (url) return { sender: s.name, how: "link", ok: false, link: url.toString() }
  return { sender: s.name, how: "none", ok: false }
}
