// Browsers only allow a new tab straight from a click. Approving a talk link
// sent by WhatsApp opens a tab at once (saying it's opening WhatsApp), and the
// tab is pointed at WhatsApp when the server answers with the message.

const pending = new Map<string, Window>()

export function openWhatsAppTab(key: string): void {
  if (typeof window === "undefined") return
  const w = window.open("", "_blank")
  if (!w) return
  // The tab is about to leave for another site: it mustn't be able to reach back into Vaani
  // through window.opener (what rel="noopener" does for links).
  try {
    w.opener = null
  } catch {}
  try {
    w.document.title = "Opening WhatsApp…"
    w.document.body.style.cssText = "margin:0;display:grid;place-items:center;height:100vh;background:#050505;color:#a3a3a3;font:15px -apple-system,system-ui,sans-serif"
    w.document.body.textContent = "Opening WhatsApp…"
  } catch {
    // A tab we can't write into still works.
  }
  pending.set(key, w)
}

/** Points the waiting tab at WhatsApp; true if there was one. */
export function sendToWhatsAppTab(key: string, url: string): boolean {
  const w = pending.get(key)
  pending.delete(key)
  if (!w || w.closed) return false
  w.location.href = url
  return true
}

/** The turn failed (offline, server error): close every tab still waiting for WhatsApp. */
export function closeAllWhatsAppTabs(): void {
  for (const key of [...pending.keys()]) closeWhatsAppTab(key)
}

/** Nothing to send after all (refused, failed, email only). */
export function closeWhatsAppTab(key: string): void {
  const w = pending.get(key)
  pending.delete(key)
  if (w && !w.closed) w.close()
}

export const wantsWhatsApp = (input: unknown): boolean => {
  const i = (input ?? {}) as { channels?: unknown; phone?: unknown }
  return Array.isArray(i.channels) ? i.channels.includes("whatsapp") : typeof i.phone === "string" && i.phone.length > 0
}
