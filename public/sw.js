// Vaani service worker: shows Web Push notifications (meeting reminders, the
// morning briefing and the morning call) and focuses the app when one is
// tapped. No offline caching.

self.addEventListener("install", () => self.skipWaiting())
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()))

self.addEventListener("push", (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { body: event.data ? event.data.text() : "" }
  }
  const call = data.kind === "call"
  event.waitUntil(
    self.registration.showNotification(data.title || "Vaani", {
      body: data.body || "",
      icon: "/icon-192.png",
      badge: "/badge-96.png",
      tag: data.tag,
      renotify: Boolean(data.tag),
      // A call rings longer and stays until it's answered or declined.
      vibrate: call ? [700, 300, 700, 300, 700, 300, 700, 1200, 700, 300, 700, 300, 700] : [100, 50, 100],
      requireInteraction: call,
      actions: call
        ? [
            { action: "answer", title: "Answer" },
            { action: "decline", title: "Decline" },
          ]
        : [],
      data: { url: data.url || "/chat", call },
    }),
  )
})

/** Tells the server a call was declined, so no "missed call" nudge follows. */
function decline(url) {
  const id = new URL(url, self.location.origin).searchParams.get("id")
  if (!id) return Promise.resolve()
  return fetch("/api/call/answered", {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id, declined: true }),
  }).catch(() => {})
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const call = Boolean(event.notification.data?.call)
  // Declining a call dismisses it; the briefing stays in the app to play later.
  if (event.action === "decline") {
    if (call) event.waitUntil(decline(event.notification.data?.url || ""))
    return
  }
  const target = new URL(event.notification.data?.url || "/chat", self.location.origin)
  if (call && event.action === "answer") target.searchParams.set("answer", "1")
  const url = target.href
  // Somewhere else (a WhatsApp hello or wish): its own window, never in place of Vaani's.
  if (target.origin !== self.location.origin) {
    event.waitUntil(self.clients.openWindow(url))
    return
  }
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const ours = windows.filter((w) => new URL(w.url).origin === self.location.origin)
      // Reuse a window that's already on the call screen; a call never takes over a
      // tab you're working in (a chat mid-reply), it opens its own.
      const toCall = target.pathname === "/call"
      const onCall = toCall ? ours.find((w) => new URL(w.url).pathname === "/call") : null
      const reuse = onCall ?? (toCall ? null : ours[0])
      if (!reuse) return self.clients.openWindow(url)
      // navigate() rejects for windows this worker doesn't control; open a new one then.
      return reuse
        .navigate(url)
        .then((w) => (w || reuse).focus())
        .catch(() => self.clients.openWindow(url))
    }),
  )
})
