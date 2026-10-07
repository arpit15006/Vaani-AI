"use client"

import { useCallback, useEffect, useState } from "react"
import { X } from "lucide-react"

interface Person {
  id: string
  name: string
  everyDays: number
  whatsappUrl?: string
}

/** People you want to stay in touch with: a nudge when it's been a while, and a hello ready to send. */
export function TouchPanel({ version }: { version: number }) {
  const [people, setPeople] = useState<Person[] | null>(null)
  const load = useCallback(async () => {
    const res = await fetch("/api/touch").catch(() => null)
    setPeople(res?.ok ? ((await res.json()) as { people: Person[] }).people : [])
  }, [])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount / after each turn
    void load()
  }, [load, version])
  async function stop(p: Person) {
    const res = await fetch("/api/touch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: p.id, stop: true }) }).catch(() => null)
    if (res?.ok) setPeople((l) => l?.filter((x) => x.id !== p.id) ?? null)
  }
  if (!people) return <div className="h-12 animate-pulse rounded-2xl bg-muted/60 motion-reduce:animate-none" aria-label="Loading" />
  if (!people.length) return <p className="rounded-2xl border border-dashed border-border/80 px-4 py-4 text-center text-xs text-muted-foreground">Try: &ldquo;Keep in touch with Mom every two weeks.&rdquo;</p>
  return (
    <ul className="space-y-1.5 text-sm">
      {people.map((p) => (
        <li key={p.id} className="flex items-center gap-2 rounded-2xl border border-border/60 bg-background/70 py-1.5 pr-1.5 pl-3.5">
          <span className="min-w-0 flex-1">
            <span className="block font-medium">{p.name}</span>
            <span className="block text-xs text-muted-foreground">Every {p.everyDays % 7 === 0 ? `${p.everyDays / 7} week${p.everyDays === 7 ? "" : "s"}` : `${p.everyDays} days`}</span>
          </span>
          {p.whatsappUrl && (
            <a href={p.whatsappUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center rounded-full bg-[#25d366] px-3 text-xs font-semibold text-[#0b2e17] focus-visible:ring-2 focus-visible:ring-[#25d366]/50 focus-visible:outline-none">
              Say hi
            </a>
          )}
          <button type="button" onClick={() => void stop(p)} aria-label={`Stop for ${p.name}`} className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
            <X className="size-4" />
          </button>
        </li>
      ))}
    </ul>
  )
}
