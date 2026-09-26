"use client"

import { useCallback, useEffect, useState } from "react"

export type ReminderState = "checking" | "unsupported" | "install" | "unavailable" | "denied" | "off" | "on" | "busy"

function urlBase64ToUint8Array(base64: string) {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/")
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0))
}

const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent)
const isStandalone = () => matchMedia("(display-mode: standalone)").matches

/**
 * Web Push reminders: registers the service worker, subscribes this browser
 * and tells the server. iPhones only allow push once Vaani is installed.
 */
export function useReminders(timeZone: string, language: string, sessionReady: boolean) {
  const [state, setState] = useState<ReminderState>("checking")
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!sessionReady) return // /api/push needs the session cookie, set on first visit
    if (!("serviceWorker" in navigator)) {
      setState("unsupported")
      return
    }
    let cancelled = false
    ;(async () => {
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" })
      if (!("PushManager" in window)) return setState(isIos() && !isStandalone() ? "install" : "unsupported")
      const server = await fetch("/api/push").then((r) => (r.ok ? r.json() : { configured: false }))
      if (cancelled) return
      if (!server.configured) return setState("unavailable")
      if (Notification.permission === "denied") return setState("denied")
      const sub = await reg.pushManager.getSubscription()
      setState(sub && server.subscribed ? "on" : "off")
    })().catch(() => !cancelled && setState("unsupported"))
    return () => {
      cancelled = true
    }
  }, [sessionReady])

  /** Returns true once this browser is subscribed. */
  const enable = useCallback(async (): Promise<boolean> => {
    setError(null)
    setState("busy")
    try {
      if ((await Notification.requestPermission()) !== "granted") {
        setState("denied")
        return false
      }
      const reg = await navigator.serviceWorker.ready
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager
          .subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!) })
          .catch(() => {
            throw new Error("This browser couldn't register for notifications. Try Chrome, Edge, Firefox or Safari (not private mode).")
          }))
      const res = await fetch("/api/push", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ subscription: sub.toJSON(), timezone: timeZone, language: language === "hi" ? "hi" : "en" }),
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Couldn't turn on reminders.")
      setState("on")
      // A sample notification right away, so the user sees what they signed up for.
      await fetch("/api/push/test", { method: "POST" })
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't turn on reminders.")
      setState("off")
      return false
    }
  }, [timeZone, language])

  const disable = useCallback(async () => {
    setError(null)
    setState("busy")
    try {
      const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription()
      if (sub) {
        await fetch("/api/push", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) })
        await sub.unsubscribe()
      }
    } finally {
      setState("off")
    }
  }, [])

  return { state, error, enable, disable }
}
