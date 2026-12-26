"use client"

import { useEffect, useState } from "react"
import { Sun, Volume2, X } from "lucide-react"
import type { Briefing } from "@/lib/briefing"

const SEEN_KEY = "vaani_briefing_day"

const today = () => new Date().toLocaleDateString("en-CA") // local YYYY-MM-DD

/**
 * The daily briefing, shown once per day on first open (or when the morning
 * notification is tapped). Built from data on the server, zero LLM tokens.
 */
export function BriefingCard({ timeZone, lang, onListen }: { timeZone: string; lang: "en" | "hi"; onListen: (speech: string) => void }) {
  const [briefing, setBriefing] = useState<Briefing | null>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let show = false
    try {
      const url = new URL(window.location.href)
      show = url.searchParams.has("briefing") || localStorage.getItem(SEEN_KEY) !== today()
      if (url.searchParams.has("briefing")) {
        url.searchParams.delete("briefing")
        window.history.replaceState(null, "", url.pathname + url.search)
      }
    } catch {}
    if (!show) return
    let cancelled = false
    fetch(`/api/briefing?lang=${lang}&tz=${encodeURIComponent(timeZone)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((b: Briefing | null) => {
        if (cancelled || !b) return
        setBriefing(b)
        setOpen(true)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [timeZone, lang])

  if (!open || !briefing) return null

  const dismiss = () => {
    setOpen(false)
    try {
      localStorage.setItem(SEEN_KEY, today())
    } catch {}
  }

  return (
    <section aria-label="Daily briefing" data-snow-ledge="perch" className="animate-rise rounded-3xl border border-border/60 bg-linear-to-br from-brand/12 via-background/70 to-background/70 p-5 shadow-sm backdrop-blur">
      <div className="flex items-start justify-between gap-3">
        <h2 className="flex items-center gap-2 font-semibold">
          <Sun className="size-4 text-amber-500" />
          {briefing.title}
        </h2>
        <button onClick={dismiss} className="text-muted-foreground hover:text-foreground" aria-label="Dismiss briefing">
          <X className="size-4" />
        </button>
      </div>
      <ul className="mt-2 space-y-1.5 text-sm text-muted-foreground">
        {briefing.lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      <button onClick={() => onListen(briefing.speech)} className="mt-3 flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs hover:bg-muted">
        <Volume2 className="size-3.5" />
        Listen
      </button>
    </section>
  )
}
