"use client"

import { useCallback, useEffect, useState } from "react"
import { Bell, Loader2, X } from "lucide-react"

interface Reminder {
  id: string
  text: string
  when: string
}

/** Repeating reminders ("tablet at 9 pm every day"): set by asking Vaani; stopped here. */
export function RemindersPanel({ version }: { version: number }) {
  const [list, setList] = useState<Reminder[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState(false)
  const load = useCallback(async () => {
    const res = await fetch("/api/reminders").catch(() => null)
    setList(res?.ok ? ((await res.json()) as { reminders: Reminder[] }).reminders : [])
  }, [])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount / after each turn
    void load()
  }, [load, version])
  async function cancel(r: Reminder) {
    setBusy(r.id)
    setError(false)
    const res = await fetch("/api/reminders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: r.id, cancel: true }) }).catch(() => null)
    setBusy(null)
    if (res?.ok) setList((l) => l?.filter((x) => x.id !== r.id) ?? null)
    else setError(true)
  }
  if (!list) return <div className="h-12 animate-pulse rounded-2xl bg-muted/60 motion-reduce:animate-none" aria-label="Loading" />
  if (!list.length) return <p className="rounded-2xl border border-dashed border-border/80 px-4 py-4 text-center text-xs text-muted-foreground">Try: &ldquo;Remind me to take my tablet at 9 PM every day.&rdquo;</p>
  return (
    <ul className="space-y-1.5 text-sm">
      {error && <li role="alert" className="text-xs text-destructive">Couldn&apos;t stop that. Try again.</li>}
      {list.map((r) => (
        <li key={r.id} className="flex items-center gap-2.5 rounded-2xl border border-border/60 bg-background/70 py-1.5 pr-1.5 pl-3.5">
          <Bell className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block font-medium">{r.text}</span>
            <span className="block text-xs text-muted-foreground">{r.when}</span>
          </span>
          <button type="button" disabled={busy === r.id} onClick={() => void cancel(r)} aria-label={`Stop reminder: ${r.text}`} className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
            {busy === r.id ? <Loader2 className="size-4 animate-spin" /> : <X className="size-4" />}
          </button>
        </li>
      ))}
    </ul>
  )
}
