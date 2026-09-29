"use client"

import { useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import QRCode from "qrcode"
import { Loader2, PhoneCall, Smartphone, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

interface Settings {
  enabled: boolean
  time: string
  days: number[]
  webPush: boolean
  next: string | null
  /** Whose data the call reads: the connected Google account, or the demo workspace. */
  mode?: "google" | "demo"
}
interface Device {
  id: string
  name: string
  lastUsedAt: string | null
}
interface Pairing {
  code: string
  link: string
  expiresAt: string
  qr: string
}

const DAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"]
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

function describeNext(next: string | null) {
  if (!next) return null
  const [date, time] = next.split("T")
  const today = new Date().toLocaleDateString("en-CA")
  const tomorrow = new Date(Date.now() + 86_400_000).toLocaleDateString("en-CA")
  const day = date === today ? "Today" : date === tomorrow ? "Tomorrow" : new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "long" })
  const [h, m] = time.split(":").map(Number)
  return `${day} at ${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`
}

/**
 * The morning call: when Vaani rings, on the iPhone app (a real alarm) and
 * optionally this browser, plus pairing the iPhone app with a QR code.
 */
export function MorningCallPanel() {
  const router = useRouter()
  const [settings, setSettings] = useState<Settings | null>(null)
  const [devices, setDevices] = useState<Device[]>([])
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [pushOn, setPushOn] = useState<boolean | null>(null)
  const [busy, setBusy] = useState<"test" | "pair" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const load = useCallback(async () => {
    const [s, d, p] = await Promise.all([
      fetch("/api/call/settings").then((r) => (r.ok ? r.json() : null)),
      fetch("/api/device").then((r) => (r.ok ? r.json() : [])),
      fetch("/api/push").then((r) => (r.ok ? r.json() : null)),
    ])
    if (s) setSettings(s)
    setDevices(d)
    setPushOn(Boolean(p?.subscribed))
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // While a pairing code is showing: count down, and notice when the phone has paired.
  useEffect(() => {
    if (!pairing) return
    const tick = setInterval(() => setNow(Date.now()), 1000)
    const poll = setInterval(async () => {
      const d: Device[] = await fetch("/api/device").then((r) => (r.ok ? r.json() : []))
      if (d.length > devices.length) {
        setDevices(d)
        setPairing(null)
      }
    }, 3000)
    return () => {
      clearInterval(tick)
      clearInterval(poll)
    }
  }, [pairing, devices.length])

  const save = async (patch: Partial<Settings>) => {
    if (!settings) return
    const next = { ...settings, ...patch }
    setSettings(next)
    setError(null)
    const res = await fetch("/api/call/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: next.enabled, time: next.time, days: next.days, webPush: next.webPush, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    })
    const body = await res.json().catch(() => ({}))
    if (res.ok) setSettings(body)
    else setError(body.error ?? "Couldn't save.")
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

  const pair = async () => {
    setBusy("pair")
    setError(null)
    try {
      const res = await fetch("/api/device/code", { method: "POST" })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error ?? "Couldn't make a code.")
      const qr = await QRCode.toString(body.link, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#0a0a0a", light: "#ffffff" } })
      setPairing({ ...body, qr })
      setNow(Date.now())
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't make a code.")
    } finally {
      setBusy(null)
    }
  }

  const unpair = async (id: string) => {
    await fetch(`/api/device/${encodeURIComponent(id)}`, { method: "DELETE" })
    setDevices((d) => d.filter((x) => x.id !== id))
  }

  if (!settings) return <p className="text-sm text-muted-foreground">Loading…</p>
  const left = pairing ? Math.max(0, Math.round((new Date(pairing.expiresAt).getTime() - now) / 1000)) : 0

  return (
    <div className="space-y-4 rounded-2xl border border-border/60 bg-background/60 p-4 text-sm">
      <div className="flex items-center gap-3">
        <input
          type="time"
          value={settings.time}
          onChange={(e) => e.target.value && void save({ time: e.target.value, enabled: true })}
          aria-label="Call time"
          className="h-11 rounded-xl border border-border/70 bg-background px-3 font-mono text-lg tabular-nums focus-visible:outline-2 focus-visible:outline-brand"
        />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{settings.enabled ? "Vaani will call you" : "Morning call is off"}</p>
          <p className="truncate text-xs text-muted-foreground">{settings.enabled ? (describeNext(settings.next) ?? "") : "Turn it on to be called with your briefing."}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={settings.enabled}
          aria-label="Morning call"
          onClick={() => void save({ enabled: !settings.enabled })}
          className={cn("relative h-7 w-12 shrink-0 cursor-pointer rounded-full transition-colors duration-200", settings.enabled ? "bg-emerald-500" : "bg-muted-foreground/30")}
        >
          <span className="absolute top-0.5 left-0 size-6 rounded-full bg-white shadow transition-transform duration-200" style={{ transform: `translateX(${settings.enabled ? 22 : 2}px)` }} />
        </button>
      </div>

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
                if (days.length) void save({ days })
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
        <input type="checkbox" checked={settings.webPush} onChange={(e) => void save({ webPush: e.target.checked })} className="mt-0.5 size-4 accent-foreground" />
        <span>
          Ring this browser too
          {settings.webPush && pushOn === false && <span className="block text-xs text-amber-700 dark:text-amber-300">Turn on notifications with the bell at the top first.</span>}
        </span>
      </label>

      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="rounded-full" onClick={() => void test()} disabled={busy !== null}>
          {busy === "test" ? <Loader2 className="animate-spin" /> : <PhoneCall />} Test call
        </Button>
        <Button size="sm" variant="outline" className="rounded-full" onClick={() => void pair()} disabled={busy !== null}>
          {busy === "pair" ? <Loader2 className="animate-spin" /> : <Smartphone />} Connect iPhone
        </Button>
      </div>

      {settings.mode === "demo" && (
        <p className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
          Calls now read the demo calendar and inbox. Connect Google (the button at the top) and they use your real day, on this browser and any paired iPhone.
        </p>
      )}

      {pairing && left > 0 && (
        <div className="animate-rise flex gap-4 rounded-2xl border border-border/60 bg-muted/30 p-3">
          <div className="size-28 shrink-0 overflow-hidden rounded-xl bg-white p-1.5 [&>svg]:size-full" dangerouslySetInnerHTML={{ __html: pairing.qr }} />
          <div className="min-w-0 space-y-1.5">
            <p className="font-medium">Scan with the Vaani iPhone app</p>
            <p className="font-mono text-xl tracking-[0.15em] whitespace-nowrap tabular-nums">
              {pairing.code.slice(0, 3)} {pairing.code.slice(3)}
            </p>
            <p className="text-xs text-muted-foreground">
              Or type the code. Expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}.
            </p>
          </div>
          <button type="button" onClick={() => setPairing(null)} className="-m-1 self-start rounded-full p-1 text-muted-foreground hover:bg-muted" aria-label="Close">
            <X className="size-4" />
          </button>
        </div>
      )}

      {devices.length > 0 && (
        <ul className="space-y-1.5">
          {devices.map((d) => (
            <li key={d.id} className="flex items-center gap-2 text-xs text-muted-foreground">
              <Smartphone className="size-3.5" />
              <span className="flex-1 truncate text-foreground">{d.name}</span>
              {d.lastUsedAt && <span>seen {new Date(d.lastUsedAt).toLocaleDateString()}</span>}
              <button type="button" onClick={() => void unpair(d.id)} className="rounded-full px-2 py-0.5 hover:bg-muted hover:text-foreground">
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      {error && <p className="text-xs text-destructive">{error}</p>}
      <p className="text-xs text-muted-foreground">Vaani prepares your briefing a few minutes before the call: inbox sorted, the day checked, what needs attention first.</p>
    </div>
  )
}
