"use client"

import { useState, type KeyboardEvent } from "react"
import { ChevronDown } from "lucide-react"
import { galleryFor } from "@/lib/ask-gallery"
import { cn } from "@/lib/utils"

/** "Things you can ask", by area, under the suggestions on an empty chat. A pick goes into the message box to edit or send. */
export function AskGallery({ google, onPick }: { google: boolean; onPick: (text: string) => void }) {
  const groups = galleryFor(google)
  // Open from the start in the demo: a first-time visitor sees what to try.
  const [open, setOpen] = useState(!google)
  const [group, setGroup] = useState(groups[0]?.id)
  const current = groups.find((g) => g.id === group) ?? groups[0]
  const onKey = (e: KeyboardEvent, i: number) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return
    e.preventDefault()
    const next = groups[(i + (e.key === "ArrowRight" ? 1 : groups.length - 1)) % groups.length]
    setGroup(next.id)
    document.getElementById(`ask-tab-${next.id}`)?.focus()
  }
  if (!current) return null
  return (
    <div className="w-full">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls="ask-gallery"
        className="mx-auto flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full px-4 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand"
      >
        Things you can ask
        <ChevronDown className={cn("size-4 transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div id="ask-gallery" className="animate-rise mt-2 rounded-2xl border border-border/70 bg-background/60 p-3 text-left backdrop-blur">
          <div role="tablist" aria-label="Areas" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-2 [scrollbar-width:none]">
            {groups.map((g, i) => (
              <button
                key={g.id}
                id={`ask-tab-${g.id}`}
                role="tab"
                type="button"
                aria-selected={g.id === current.id}
                aria-controls="ask-panel"
                tabIndex={g.id === current.id ? 0 : -1}
                onClick={() => setGroup(g.id)}
                onKeyDown={(e) => onKey(e, i)}
                className={cn(
                  "min-h-9 shrink-0 cursor-pointer rounded-full px-3 text-xs font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
                  g.id === current.id ? "bg-foreground text-background" : "bg-muted/60 text-muted-foreground hover:text-foreground",
                )}
              >
                {g.label}
              </button>
            ))}
          </div>
          <ul id="ask-panel" role="tabpanel" aria-labelledby={`ask-tab-${current.id}`} className="flex flex-wrap gap-2">
            {current.asks.map((a) => (
              <li key={a.text}>
                <button
                  type="button"
                  onClick={() => onPick(a.text)}
                  className="min-h-10 cursor-pointer rounded-full border border-border/70 bg-background px-3.5 py-2 text-left text-sm transition-colors hover:border-brand/40 hover:bg-brand/5 focus-visible:outline-2 focus-visible:outline-brand"
                >
                  {a.text}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
