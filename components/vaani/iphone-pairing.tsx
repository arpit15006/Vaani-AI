"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import QRCode from "qrcode"
import { Loader2, Smartphone, X } from "lucide-react"
import { Button } from "@/components/ui/button"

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

/** Pairing the iPhone app (a QR code, or a 6-digit code to type) and the iPhones already paired. */
export function IphonePairing({ hint = false, onPaired, startNow = false }: { hint?: boolean; onPaired?: () => void; startNow?: boolean }) {
  const [devices, setDevices] = useState<Device[] | null>(null)
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const loadDevices = useCallback(async () => {
    const d = await fetch("/api/device")
      .then((r) => (r.ok ? (r.json() as Promise<Device[]>) : null))
      .catch(() => null)
    if (d) setDevices(d)
    return d
  }, [])
  useEffect(() => {
    void loadDevices()
  }, [loadDevices])

  // While a code is showing: count down, notice when the phone has paired, and when the code runs out.
  const paired = devices?.length ?? 0
  useEffect(() => {
    if (!pairing) return
    const expiresAt = new Date(pairing.expiresAt).getTime()
    const tick = setInterval(() => {
      setNow(Date.now())
      if (Date.now() >= expiresAt) {
        setPairing(null)
        setError("Code expired. Tap Connect iPhone for a new one.")
      }
    }, 1000)
    const poll = setInterval(async () => {
      const d = await fetch("/api/device")
        .then((r) => (r.ok ? (r.json() as Promise<Device[]>) : null))
        .catch(() => null)
      if (d && d.length > paired) {
        setDevices(d)
        setPairing(null)
        onPaired?.()
      }
    }, 3000)
    return () => {
      clearInterval(tick)
      clearInterval(poll)
    }
  }, [pairing, paired, onPaired])

  const pair = async () => {
    setBusy(true)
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
      setBusy(false)
    }
  }

  const unpair = async (id: string) => {
    setError(null)
    const res = await fetch(`/api/device/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null)
    // 404: it was already unpaired.
    if (!res || (!res.ok && res.status !== 404)) return setError("Couldn't remove that iPhone. Try again.")
    setDevices((d) => (d ?? []).filter((x) => x.id !== id))
  }

  // Opened from a "Connect iPhone" button elsewhere: the code at once, not a second button.
  const started = useRef(false)
  useEffect(() => {
    if (!startNow || started.current) return
    started.current = true
    void pair()
  }, [startNow])

  const left = pairing ? Math.max(0, Math.round((new Date(pairing.expiresAt).getTime() - now) / 1000)) : 0
  return (
    <div className="space-y-3 text-sm">
      {hint && <p className="text-xs text-muted-foreground">The Vaani iPhone app rings you for the morning call, reminds you on time and at places, and has the chat and Talk.</p>}
      {!(pairing && left > 0) && (
        <Button size="sm" variant="outline" className="rounded-full" onClick={() => void pair()} disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <Smartphone />} {paired ? "Connect another iPhone" : "Connect iPhone"}
        </Button>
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
          <button type="button" onClick={() => setPairing(null)} className="-m-1 self-start rounded-full p-1 text-muted-foreground hover:bg-muted" aria-label="Close the code">
            <X className="size-4" />
          </button>
        </div>
      )}

      {devices && devices.length > 0 && (
        <ul className="space-y-1.5">
          {devices.map((d) => (
            <li key={d.id} className="flex items-center gap-2 text-xs text-muted-foreground">
              <Smartphone className="size-3.5" />
              <span className="flex-1 truncate text-foreground">{d.name}</span>
              {d.lastUsedAt && <span>seen {new Date(d.lastUsedAt).toLocaleDateString()}</span>}
              <button type="button" onClick={() => void unpair(d.id)} className="min-h-8 rounded-full px-2 py-0.5 hover:bg-muted hover:text-foreground">
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  )
}

/**
 * Above the Agent tabs until an iPhone is paired: the app's pairing in plain view (not inside a
 * section). Gone once a phone is paired, or when closed.
 */
export function ConnectIphoneCard() {
  const [show, setShow] = useState(false)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let dismissed = false
    try {
      dismissed = localStorage.getItem("vaani_iphone_card") === "closed"
    } catch {}
    if (dismissed) return
    void fetch("/api/device")
      .then((r) => (r.ok ? (r.json() as Promise<Device[]>) : null))
      .catch(() => null)
      .then((d) => d && d.length === 0 && setShow(true))
  }, [])
  const close = () => {
    setShow(false)
    try {
      localStorage.setItem("vaani_iphone_card", "closed")
    } catch {}
  }
  if (!show) return null
  return (
    <section aria-label="Connect your iPhone" className="animate-rise rounded-2xl border border-brand/30 bg-brand/5 p-3.5">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand/15 text-brand">
          <Smartphone className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">Have the Vaani iPhone app?</p>
          <p className="text-xs text-muted-foreground">Connect it: the morning call rings your phone, and reminders, check-ins and trips come on time.</p>
        </div>
        <button type="button" onClick={close} aria-label="Hide this card" className="-m-1 grid size-8 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground">
          <X className="size-4" />
        </button>
      </div>
      <div className="mt-3">
        {open ? (
          <IphonePairing startNow onPaired={() => setShow(false)} />
        ) : (
          <Button size="sm" className="rounded-full" onClick={() => setOpen(true)}>
            <Smartphone /> Connect iPhone
          </Button>
        )}
      </div>
    </section>
  )
}
