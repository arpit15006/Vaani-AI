"use client"

import { useCallback, useEffect, useState, type FormEvent } from "react"
import { Loader2, Plus } from "lucide-react"
import { Skeleton } from "./skeleton"

/** "Mon 5 Oct" from "2026-10-05". */
const dayLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })

/** The user's journal: the last month, by day, and a line for today (or tell Vaani "add to my journal"). */
export function JournalPanel({ version }: { version: number }) {
  const [entries, setEntries] = useState<{ day: string; text: string }[] | null>(null)
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const load = useCallback(async () => {
    const res = await fetch("/api/journal").catch(() => null)
    setEntries(res?.ok ? ((await res.json()) as { entries: { day: string; text: string }[] }).entries : [])
  }, [])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount / after each turn
    void load()
  }, [load, version])
  async function add(e: FormEvent) {
    e.preventDefault()
    if (text.trim().length < 3) return
    setBusy(true)
    setError(false)
    const res = await fetch("/api/journal", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) }).catch(() => null)
    setBusy(false)
    if (!res?.ok) return setError(true)
    setEntries(((await res.json()) as { entries: { day: string; text: string }[] }).entries)
    setText("")
  }
  if (!entries) return <Skeleton rows={2} />
  const days = [...new Set(entries.map((e) => e.day))]
  return (
    <div className="space-y-3 text-sm">
      <form onSubmit={add} className="flex gap-2">
        <label htmlFor="journal-line" className="sr-only">
          A line for today
        </label>
        <input id="journal-line" value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} placeholder="A line for today" className="h-11 min-w-0 flex-1 rounded-xl border border-border/70 bg-background px-3 text-base sm:text-sm" />
        <button type="submit" disabled={busy || text.trim().length < 3} aria-label="Add to journal" className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-xl bg-foreground text-background disabled:opacity-40">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
        </button>
      </form>
      {error && <p role="alert" className="text-xs text-destructive">Couldn&apos;t add that. Try again.</p>}
      {days.length === 0 && <p className="text-xs text-muted-foreground">Nothing yet. At the evening wrap-up, tell Vaani what&apos;s worth keeping.</p>}
      {days.map((d) => (
        <section key={d}>
          <h5 className="text-xs font-semibold text-muted-foreground">{dayLabel(d)}</h5>
          <ul className="mt-1 space-y-1">
            {entries.filter((e) => e.day === d).map((e, i) => (
              <li key={i} className="rounded-xl border border-border/60 bg-background/70 px-3 py-2 whitespace-pre-line">
                {e.text}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
