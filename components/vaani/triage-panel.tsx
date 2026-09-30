"use client"

import { useCallback, useEffect, useState } from "react"
import { CalendarClock, Loader2, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

export type Category = "urgent" | "needs_reply" | "fyi" | "newsletter" | "phishing"

export interface TriageData {
  triage: { emailId: string; from: string; subject: string; category: Category; summary: string; by: "code" | "model"; hasDraft: boolean }[]
  briefs: { id: string; title: string; start: string; bullets: string[] }[]
}

export const CATEGORY: Record<Category, { label: string; tone: string }> = {
  urgent: { label: "Urgent", tone: "bg-red-500/10 text-red-700 dark:text-red-400" },
  needs_reply: { label: "Needs reply", tone: "bg-amber-500/10 text-amber-700 dark:text-amber-400" },
  fyi: { label: "FYI", tone: "bg-muted text-muted-foreground" },
  newsletter: { label: "Newsletter", tone: "bg-muted text-muted-foreground" },
  phishing: { label: "Phishing", tone: "bg-red-600 text-white" },
}

export function CategoryChip({ category }: { category: Category }) {
  const c = CATEGORY[category]
  return <span className={cn("shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium", c.tone)}>{c.label}</span>
}

/** "at 15:00" today, "on Thu at 15:00" on another day (the start is wall time, "YYYY-MM-DDTHH:mm"). */
function briefWhen(start: string) {
  const [date, time] = start.split("T")
  if (date === new Date().toLocaleDateString("en-CA")) return `at ${time}`
  return `on ${new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" })} at ${time}`
}

export function useTriage(version: number) {
  const [data, setData] = useState<TriageData | null>(null)
  const load = useCallback(async () => {
    const res = await fetch("/api/triage").catch(() => null)
    if (res?.ok) setData(await res.json())
  }, [])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount / after each turn
    void load()
  }, [load, version])
  return { data, setData, load }
}

/**
 * The background agent's work: every new email sorted (with a draft reply in
 * Requests when one is needed) and briefs for meetings starting soon.
 */
export function TriagePanel({ state, onDone }: { state: ReturnType<typeof useTriage>; onDone?: () => void }) {
  const { data, setData } = state
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch("/api/triage", { method: "POST" })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) return setError(body.error ?? "Triage failed.")
      setData({ triage: body.triage, briefs: body.briefs })
      onDone?.()
    } catch {
      setError("Triage failed. Check your connection and try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2">
      <Button size="sm" variant="outline" className="rounded-full" onClick={() => void run()} disabled={busy}>
        {busy ? <Loader2 className="animate-spin" /> : <Sparkles />} {busy ? "Reading your inbox…" : "Triage my inbox"}
      </Button>
      {error && <p className="text-xs text-destructive">{error}</p>}
      {data?.triage.map((t) => (
        <div key={t.emailId} data-triage={t.category} className="space-y-0.5 rounded-2xl border border-border/60 bg-background/70 px-3.5 py-3 text-sm">
          <div className="flex items-center gap-2">
            <CategoryChip category={t.category} />
            <p className="truncate font-medium">{t.subject}</p>
          </div>
          <p className="text-xs text-muted-foreground">{t.summary}</p>
          {t.hasDraft && <p className="text-xs text-amber-700 dark:text-amber-400">Reply drafted, waiting for your OK above</p>}
        </div>
      ))}
      {data?.briefs.map((b) => (
        <div key={b.id} className="space-y-1 rounded-2xl border border-border/60 bg-background/70 px-3.5 py-3 text-sm">
          <p className="flex items-center gap-1.5 font-medium">
            <CalendarClock className="size-3.5 text-muted-foreground" />
            Prep: {b.title} {briefWhen(b.start)}
          </p>
          <ul className="list-inside list-disc text-xs text-muted-foreground">
            {b.bullets.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}
