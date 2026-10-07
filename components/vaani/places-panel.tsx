"use client"

import { useCallback, useEffect, useState } from "react"
import { Loader2, MapPin, X } from "lucide-react"
import { Skeleton } from "./skeleton"

interface PlaceReminder {
  id: string
  place: string
  text: string
  on: "arrive" | "leave"
  status: "waiting" | "armed" | "done" | "cancelled"
}

/**
 * Reminders for a place ("buy milk when I get home"): the iPhone app reminds you there. A place it
 * hasn't saved yet waits until you save it in the app (Settings › Places).
 */
export function PlacesPanel({ version }: { version: number }) {
  const [data, setData] = useState<{ places: string[]; reminders: PlaceReminder[] } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const res = await fetch("/api/places").catch(() => null)
    setData(res?.ok ? await res.json() : { places: [], reminders: [] })
  }, [])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount / after each turn
    void load()
  }, [load, version])

  async function cancel(r: PlaceReminder) {
    setBusy(r.id)
    setError(null)
    const res = await fetch("/api/places", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: r.id, status: "cancelled" }) }).catch(() => null)
    setBusy(null)
    if (res?.ok) setData((d) => (d ? { ...d, reminders: d.reminders.filter((x) => x.id !== r.id) } : d))
    else setError("Couldn't cancel that. Try again.")
  }

  if (!data) return <Skeleton rows={2} />
  return (
    <div className="space-y-2 text-sm">
      <p className="text-xs text-muted-foreground">
        {data.places.length ? `Places on your iPhone: ${data.places.join(", ")}.` : "No places saved yet: save them in the iPhone app (Settings › Places)."}
      </p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {data.reminders.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border/80 px-4 py-4 text-center text-xs leading-relaxed text-muted-foreground">Try: &ldquo;Remind me to buy milk when I get home.&rdquo;</p>
      ) : (
        <ul className="space-y-1.5">
          {data.reminders.map((r) => (
            <li key={r.id} className="flex items-center gap-2.5 rounded-2xl border border-border/60 bg-background/70 py-1.5 pr-1.5 pl-3.5">
              <MapPin className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{r.text}</span>
                <span className="block text-xs text-muted-foreground">
                  {r.on === "leave" ? "When you leave" : "When you reach"} {r.place}
                  {r.status === "waiting" ? " · waiting for your iPhone" : ""}
                </span>
              </span>
              <button
                type="button"
                disabled={busy === r.id}
                onClick={() => void cancel(r)}
                aria-label={`Cancel: ${r.text}`}
                title="Cancel"
                className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50"
              >
                {busy === r.id ? <Loader2 className="size-4 animate-spin" /> : <X className="size-4" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
