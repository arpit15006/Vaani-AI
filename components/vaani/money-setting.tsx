"use client"

import { useEffect, useState } from "react"
import { cn } from "@/lib/utils"
import { Skeleton } from "./skeleton"

/** The weekly spending summary from bank and UPI alerts: off unless turned on. */
export function MoneySetting() {
  const [state, setState] = useState<{ enabled: boolean; connected: boolean } | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    void fetch("/api/money")
      .then((r) => (r.ok ? (r.json() as Promise<{ enabled: boolean; connected: boolean }>) : null))
      .catch(() => null)
      .then((d) => setState(d ?? { enabled: false, connected: false }))
  }, [])
  async function flip() {
    if (!state) return
    const next = !state.enabled
    setState({ ...state, enabled: next })
    setError(false)
    const res = await fetch("/api/money", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: next }) }).catch(() => null)
    if (!res?.ok) {
      setState({ ...state, enabled: !next })
      setError(true)
    }
  }
  if (!state) return <Skeleton rows={1} />
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <p className="text-xs text-muted-foreground">
        Every Sunday evening, what you spent that week, from your bank and UPI alert emails (read by code, never stored). You can also just ask: &ldquo;How much did I spend this week?&rdquo;
        {!state.connected && <span className="block">Needs a connected Google account.</span>}
        {error && <span role="alert" className="block text-destructive">Couldn&apos;t change that. Try again.</span>}
      </p>
      <button
        type="button"
        role="switch"
        aria-checked={state.enabled}
        aria-label="Weekly spending summary"
        disabled={!state.connected}
        onClick={() => void flip()}
        className="inline-flex min-h-11 min-w-14 shrink-0 cursor-pointer items-center justify-center rounded-full focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50"
      >
        <span className={cn("relative h-6 w-11 rounded-full transition-colors", state.enabled ? "bg-brand" : "bg-muted-foreground/30")}>
          <span className={cn("absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform motion-reduce:transition-none", state.enabled && "translate-x-5")} />
        </span>
      </button>
    </div>
  )
}
