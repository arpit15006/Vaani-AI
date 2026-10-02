"use client"

import { useCallback, useEffect, useState } from "react"
import { Loader2, Pause, Play, Repeat, Trash2, Zap } from "lucide-react"
import { cn } from "@/lib/utils"

interface Routine {
  id: string
  title: string
  instruction: string
  when: string
  enabled: boolean
  nextRunAt: string | null
  lastResult: { text: string; ok: boolean; proposals: number; at: string } | null
}

const iconButton = "grid size-8 cursor-pointer place-items-center rounded-full transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-default disabled:opacity-50"

const ago = (iso: string) => {
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  return mins < 1 ? "just now" : mins < 60 ? `${mins} min ago` : mins < 1440 ? `${Math.round(mins / 60)} h ago` : `${Math.round(mins / 1440)} d ago`
}

/**
 * Recurring tasks Vaani runs on its own. Created by asking in chat ("every
 * Friday at 5 summarise my week"); here they can be run now, paused or deleted.
 */
export function RoutinesPanel({ version, onRan }: { version: number; onRan?: () => void }) {
  const [routines, setRoutines] = useState<Routine[] | null>(null)
  const [running, setRunning] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const res = await fetch("/api/routines").catch(() => null)
    setRoutines(res?.ok ? await res.json() : [])
  }, [])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount / after each turn
    void load()
  }, [load, version])

  // A routine whose next run has come round shows as "due" until the scheduler
  // picks it up; look again shortly after each one is due, then every minute while any are.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const times = (routines ?? []).filter((r) => r.enabled && r.nextRunAt).map((r) => Date.parse(r.nextRunAt!))
    if (!times.length) return
    const due = times.some((t) => t <= Date.now())
    const soonest = Math.min(...times.filter((t) => t > Date.now()))
    const wait = due ? 60_000 : Math.min(soonest - Date.now() + 1_000, 2_147_000_000)
    const t = setTimeout(() => {
      setNow(Date.now())
      void load()
    }, wait)
    return () => clearTimeout(t)
  }, [routines, load])

  async function runNow(id: string) {
    setError(null)
    setRunning(id)
    try {
      const res = await fetch(`/api/routines/${id}/run`, { method: "POST" })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) setError(data.error ?? "Couldn't run it.")
    } catch {
      setError("Couldn't run it. Check your connection.")
    }
    setRunning(null)
    await load()
    onRan?.()
  }
  async function toggle(r: Routine) {
    setError(null)
    setRoutines((prev) => prev?.map((x) => (x.id === r.id ? { ...x, enabled: !r.enabled } : x)) ?? null)
    const res = await fetch(`/api/routines/${r.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: !r.enabled }) }).catch(() => null)
    if (!res?.ok) setError(r.enabled ? "Couldn't pause it." : "Couldn't resume it.")
    await load()
  }
  async function remove(id: string) {
    setError(null)
    const before = routines
    setRoutines((prev) => prev?.filter((x) => x.id !== id) ?? null)
    const res = await fetch(`/api/routines/${id}`, { method: "DELETE" }).catch(() => null)
    if (!res?.ok) {
      setRoutines(before)
      setError("Couldn't delete it. Try again.")
    }
  }

  if (routines === null) return <p className="rounded-2xl border border-dashed border-border/80 px-4 py-4 text-center text-xs leading-relaxed text-muted-foreground">Loading…</p>
  if (routines.length === 0) {
    return (
      <p className="rounded-2xl border border-dashed border-border/80 px-4 py-4 text-center text-xs leading-relaxed text-muted-foreground">
        None yet. Try &ldquo;Every Friday at 5 pm, summarise my week and email it to me&rdquo; or &ldquo;Har subah 8 baje weather batao&rdquo;.
      </p>
    )
  }
  return (
    <div className="space-y-2">
      {error && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-1.5 text-xs text-destructive">{error}</p>}
      {routines.map((r) => (
        <div key={r.id} data-routine={r.id} className={cn("space-y-2 rounded-2xl border border-border/60 bg-background/70 p-4 text-sm", !r.enabled && "opacity-60")}>
          <div className="flex items-start justify-between gap-2">
            <p className="flex items-center gap-1.5 font-medium">
              <Repeat className="size-3.5 text-muted-foreground" />
              {r.title}
            </p>
            <div className="-my-1.5 -mr-1.5 flex shrink-0 items-center text-muted-foreground">
              <button type="button" aria-label="Run now" title="Run now" disabled={running !== null} onClick={() => void runNow(r.id)} className={iconButton}>
                {running === r.id ? <Loader2 className="size-3.5 animate-spin" /> : <Zap className="size-3.5" />}
              </button>
              <button type="button" aria-label={r.enabled ? "Pause" : "Resume"} title={r.enabled ? "Pause" : "Resume"} onClick={() => void toggle(r)} className={iconButton}>
                {r.enabled ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
              </button>
              <button type="button" aria-label="Delete routine" title="Delete" onClick={() => void remove(r.id)} className={cn(iconButton, "hover:text-destructive")}>
                <Trash2 className="size-3.5" />
              </button>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {r.when}
            {!r.enabled && " · paused"}
            {r.enabled &&
              r.nextRunAt &&
              (Date.parse(r.nextRunAt) <= now ? " · due now" : ` · next ${new Date(r.nextRunAt).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}`)}
          </p>
          <p className="text-xs">{r.instruction}</p>
          {r.lastResult && (
            <p data-testid="routine-result" className={cn("rounded border bg-muted/40 px-2 py-1.5 text-xs", !r.lastResult.ok && "text-destructive")}>
              <span className="text-muted-foreground">{ago(r.lastResult.at)}: </span>
              {r.lastResult.text}
            </p>
          )}
        </div>
      ))}
    </div>
  )
}
