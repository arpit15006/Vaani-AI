"use client"

import { useEffect, useState } from "react"
import { cn } from "@/lib/utils"
import { Skeleton } from "./skeleton"

/** The evening wrap-up: on or off, and when. */
export function WrapUpSetting() {
  const [state, setState] = useState<{ enabled: boolean; time: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    void fetch("/api/wrapup")
      .then((r) => (r.ok ? (r.json() as Promise<{ enabled: boolean; time: string }>) : null))
      .catch(() => null)
      .then((d) => setState(d ?? { enabled: true, time: "21:00" }))
  }, [])
  async function save(next: { enabled: boolean; time: string }) {
    const before = state
    setState(next)
    setError(null)
    const res = await fetch("/api/wrapup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(next) }).catch(() => null)
    if (!res?.ok) {
      setState(before)
      setError(((await res?.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn't change that. Try again.")
    }
  }
  if (!state) return <Skeleton rows={1} />
  return (
    <div className="space-y-2 text-sm">
      <p className="text-xs text-muted-foreground">A minute each evening: what happened today, what&apos;s still waiting, and how tomorrow starts. Answer it to move things.</p>
      <div className="flex items-center gap-3">
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          At
          <input type="time" min="17:00" max="23:30" value={state.time} disabled={!state.enabled} onChange={(e) => e.target.value && void save({ ...state, time: e.target.value })} className="h-11 rounded-xl border border-border/70 bg-background px-2 text-sm text-foreground disabled:opacity-50" />
        </label>
        <button
          type="button"
          role="switch"
          aria-checked={state.enabled}
          aria-label="Evening wrap-up"
          onClick={() => void save({ ...state, enabled: !state.enabled })}
          className="ml-auto inline-flex min-h-11 min-w-14 cursor-pointer items-center justify-center rounded-full focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <span className={cn("relative h-6 w-11 rounded-full transition-colors", state.enabled ? "bg-brand" : "bg-muted-foreground/30")}>
            <span className={cn("absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform motion-reduce:transition-none", state.enabled && "translate-x-5")} />
          </span>
        </button>
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
