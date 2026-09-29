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

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  // Declining a call just dismisses it; the briefing stays in the app to play later.
  if (event.action === "decline") return
  const target = new URL(event.notification.data?.url || "/chat", self.location.origin)
  if (event.notification.data?.call && event.action === "answer") target.searchParams.set("answer", "1")
  const url = target.href
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin)
      if (open) return open.navigate(url).then((w) => (w || open).focus())
      return self.clients.openWindow(url)
    }),
  )
})
