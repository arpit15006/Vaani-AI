"use client"

import { useEffect, useState } from "react"
import { cn } from "@/lib/utils"

/** After-meeting check-ins ("How did it go? Any follow-ups?"), on or off. */
export function CheckinsToggle() {
  const [on, setOn] = useState<boolean | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    void fetch("/api/checkins")
      .then((r) => (r.ok ? (r.json() as Promise<{ enabled: boolean }>) : null))
      .catch(() => null)
      .then((d) => setOn(d?.enabled ?? true))
  }, [])
  async function flip() {
    if (on === null) return
    const next = !on
    setOn(next)
    setError(false)
    const res = await fetch("/api/checkins", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: next }) }).catch(() => null)
    if (!res?.ok) {
      setOn(!next)
      setError(true)
    }
  }
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <p className="text-xs text-muted-foreground">
        A few minutes after a meeting with other people, Vaani asks how it went and turns your answer into emails, a next meeting or promises, for your OK.
        {error && <span role="alert" className="block text-destructive">Couldn&apos;t change that. Try again.</span>}
      </p>
      <button
        type="button"
        role="switch"
        aria-checked={on ?? true}
        aria-label="After-meeting check-ins"
        disabled={on === null}
        onClick={() => void flip()}
        className="relative inline-flex min-h-11 min-w-14 shrink-0 cursor-pointer items-center justify-center rounded-full focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50"
      >
        <span className={cn("relative h-6 w-11 rounded-full transition-colors", on === false ? "bg-muted-foreground/30" : "bg-brand")}>
          <span className={cn("absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform motion-reduce:transition-none", on !== false && "translate-x-5")} />
        </span>
      </button>
    </div>
  )
}
