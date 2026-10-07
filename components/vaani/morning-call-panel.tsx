"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Loader2, PhoneCall } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { PUSH_CHANGED_EVENT } from "./use-reminders"
import { Skeleton } from "./skeleton"
import { IphonePairing } from "./iphone-pairing"

interface Settings {
  enabled: boolean
  time: string
  days: number[]
  webPush: boolean
  /** The zone the call follows; `time` and `next` are wall times in it. */
  timeZone?: string
  /** The next ring, "YYYY-MM-DDTHH:mm" in `timeZone`. */
  next: string | null
  /** Whose data the call reads: the connected Google account, or the demo workspace. */
  mode?: "google" | "demo"
}

const DAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"]
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** "YYYY-MM-DDTHH:mm" for `at` on the wall clock in `timeZone`. */
function wallTime(at: number, timeZone?: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  )
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`
}

/** "Today at 6:30 AM", judged by the calendar in the zone the call follows, not this browser's. */
function describeNext(next: string | null, timeZone: string | undefined, now: number) {
  if (!next) return null
  const [date, time] = next.split("T")
  const today = wallTime(now, timeZone).slice(0, 10)
  const [y, mo, d] = today.split("-").map(Number)
  const tomorrow = new Date(Date.UTC(y, mo - 1, d + 1)).toISOString().slice(0, 10)
  const day = date === today ? "Today" : date === tomorrow ? "Tomorrow" : new Date(`${date}T12:00:00Z`).toLocaleDateString(undefined, { weekday: "long", timeZone: "UTC" })
  const [h, m] = time.split(":").map(Number)
  return `${day} at ${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`
}

const SAVE_DELAY_MS = 600

/**
 * The morning call: when Vaani rings, on the iPhone app (a real alarm) and
 * optionally this browser, plus pairing the iPhone app with a QR code.
 */
export function MorningCallPanel() {
  const router = useRouter()
  const [settings, setSettings] = useState<Settings | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [pushOn, setPushOn] = useState<boolean | null>(null)
  const [busy, setBusy] = useState<"test" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())

  // Saving: the UI changes at once; one request at a time goes out with the latest
  // settings, and a failure puts back what the server last confirmed.
  const latest = useRef<Settings | null>(null)
  const confirmed = useRef<Settings | null>(null)
  const inFlight = useRef(false)
  const dirty = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const applyServer = useCallback((s: Settings) => {
    confirmed.current = s
    latest.current = s
    setSettings(s)
  }, [])

  const loadSettings = useCallback(async () => {
    const s = await fetch("/api/call/settings")
      .then((r) => (r.ok ? (r.json() as Promise<Settings>) : null))
      .catch(() => null)
    // Don't clobber a change that's still on its way to the server.
    if (s && !inFlight.current && !timer.current) applyServer(s)
    return s
  }, [applyServer])

  const loadPush = useCallback(async () => {
    const p = await fetch("/api/push")
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
    if (p) setPushOn(Boolean(p.subscribed))
  }, [])

  const load = useCallback(async () => {
    setLoadError(false)
    const [s] = await Promise.all([loadSettings(), loadPush()])
    if (!s) setLoadError(true)
  }, [loadSettings, loadPush])

  useEffect(() => {
    void load()
  }, [load])

  // Whether this browser can ring changes when the bell is used, or elsewhere while the page is hidden.
  useEffect(() => {
    const refresh = () => document.visibilityState === "visible" && void loadPush()
    window.addEventListener(PUSH_CHANGED_EVENT, refresh)
    window.addEventListener("focus", refresh)
    document.addEventListener("visibilitychange", refresh)
    return () => {
      window.removeEventListener(PUSH_CHANGED_EVENT, refresh)
      window.removeEventListener("focus", refresh)
      document.removeEventListener("visibilitychange", refresh)
    }
  }, [loadPush])

  // Keep "Today at …" honest: recompute each minute, and once the call has passed, ask for the next one.
  useEffect(() => {
    const t = setInterval(() => {
      setNow(Date.now())
      const s = latest.current
      if (s?.enabled && s.next && s.next <= wallTime(Date.now(), s.timeZone)) void loadSettings()
    }, 60_000)
    return () => clearInterval(t)
  }, [loadSettings])

  const flush = useCallback(async () => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
    if (inFlight.current) {
      dirty.current = true // sent with the newest settings once this request is back
      return
    }
    inFlight.current = true
    try {
      do {
        dirty.current = false
        const want = latest.current
        if (!want) return
        const before = confirmed.current
        // Only move the call to another zone when there isn't one yet or you chose to.
        const sendZone = !before?.timeZone || want.timeZone !== before.timeZone
        let failure: string | null = null
        try {
          const res = await fetch("/api/call/settings", {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ enabled: want.enabled, time: want.time, days: want.days, webPush: want.webPush, ...(sendZone && { timeZone: want.timeZone ?? browserZone() }) }),
          })
          const body = await res.json().catch(() => ({}))
          if (res.ok) {
            confirmed.current = body as Settings
            // A newer change is waiting; its response has the last word.
            if (!dirty.current && !timer.current) applyServer(body as Settings)
          } else failure = body.error ?? "Couldn't save."
        } catch {
          failure = "Couldn't save. Check your connection."
        }
        if (failure && !dirty.current && !timer.current) {
          setError(failure)
          if (confirmed.current) applyServer(confirmed.current)
        }
      } while (dirty.current)
    } finally {
      inFlight.current = false
    }
  }, [applyServer])

  // Unmounting with a time change still waiting: send it now.
  useEffect(
    () => () => {
      if (timer.current) void flush()
    },
    [flush],
  )

  /** Changes the settings now and saves them; `debounce` waits for typing to settle (the time field). */
  const save = (patch: Partial<Settings>, debounce = false) => {
    if (!latest.current) return
    const next = { ...latest.current, ...patch }
    latest.current = next
    setSettings(next)
    setError(null)
    if (!debounce) return void flush()
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = null
      void flush()
    }, SAVE_DELAY_MS)
  }

  const test = async () => {
    setBusy("test")
    setError(null)
    try {
      const res = await fetch("/api/call/test", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }) })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error ?? "Couldn't start a test call.")
      // No notifications on this browser: open the call screen right here instead.
      if (!body.rung) router.push("/call?id=test")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't start a test call.")
    } finally {
      setBusy(null)
    }
  }

  if (!settings) {
    if (!loadError) return <Skeleton rows={1} />
    return (
      <div className="flex items-center gap-3 text-sm">
        <p className="text-destructive">Couldn&apos;t load your morning call settings.</p>
        <Button size="sm" variant="outline" className="rounded-full" onClick={() => void load()}>
          Retry
        </Button>
      </div>
    )
  }
  // Settings are only shown after they load in the browser, so this reads the device's zone, never the server's.
  const zone = browserZone()
  const otherZone = settings.timeZone && settings.timeZone !== zone ? settings.timeZone : null

  return (
    <div className="space-y-4 rounded-2xl border border-border/60 bg-background/60 p-4 text-sm">
      <div className="flex items-center gap-3">
        <input
          type="time"
          value={settings.time}
          onChange={(e) => e.target.value && save({ time: e.target.value, enabled: true }, true)}
          aria-label="Call time"
          className="h-11 rounded-xl border border-border/70 bg-background px-3 font-mono text-lg tabular-nums focus-visible:outline-2 focus-visible:outline-brand"
        />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{settings.enabled ? "Vaani will call you" : "Morning call is off"}</p>
          <p className="line-clamp-2 text-xs text-muted-foreground">{settings.enabled ? (describeNext(settings.next, settings.timeZone, now) ?? "") : "Turn it on to be called with your briefing."}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={settings.enabled}
          aria-label="Morning call"
          onClick={() => save({ enabled: !settings.enabled })}
          className={cn("relative h-7 w-12 shrink-0 cursor-pointer rounded-full transition-colors duration-200", settings.enabled ? "bg-emerald-500" : "bg-muted-foreground/30")}
        >
          <span className="absolute top-0.5 left-0 size-6 rounded-full bg-white shadow transition-transform duration-200" style={{ transform: `translateX(${settings.enabled ? 22 : 2}px)` }} />
        </button>
      </div>

      {otherZone && (
        <p className="text-xs text-muted-foreground">
          Calls follow {otherZone.replace(/_/g, " ")} time.{" "}
          <button type="button" onClick={() => save({ timeZone: zone })} className="font-medium text-foreground underline-offset-2 hover:underline">
            Use {zone.replace(/_/g, " ")}
          </button>
        </p>
      )}

      <div className="flex gap-1.5" role="group" aria-label="Days">
        {DAY_LETTERS.map((letter, d) => {
          const on = settings.days.includes(d)
          return (
            <button
              key={d}
              type="button"
              aria-pressed={on}
              aria-label={DAY_NAMES[d]}
              onClick={() => {
                const days = on ? settings.days.filter((x) => x !== d) : [...settings.days, d].sort()
                if (days.length) save({ days })
              }}
              className={cn(
                "h-9 flex-1 cursor-pointer rounded-full text-xs font-medium transition-colors",
                on ? "bg-foreground text-background" : "border border-border/70 text-muted-foreground hover:bg-muted",
              )}
            >
              {letter}
            </button>
          )
        })}
      </div>

      <label className="flex cursor-pointer items-start gap-2.5">
        <input type="checkbox" checked={settings.webPush} onChange={(e) => save({ webPush: e.target.checked })} className="mt-0.5 size-4 accent-foreground" />
        <span>
          Ring this browser too
          {settings.webPush && pushOn === false && <span className="block text-xs text-amber-700 dark:text-amber-300">Turn on notifications with the bell at the top first.</span>}
        </span>
      </label>

      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="rounded-full" onClick={() => void test()} disabled={busy !== null}>
          {busy === "test" ? <Loader2 className="animate-spin" /> : <PhoneCall />} Test call
        </Button>
      </div>

      {settings.mode === "demo" && (
        <p className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
          Calls now read the demo calendar and inbox. Connect Google (the button at the top) and they use your real day, on this browser and any paired iPhone.
        </p>
      )}

      <IphonePairing />

      {error && <p className="text-xs text-destructive">{error}</p>}
      <p className="text-xs text-muted-foreground">Vaani prepares your briefing a few minutes before the call: inbox sorted, the day checked, what needs attention first.</p>
    </div>
  )
}
