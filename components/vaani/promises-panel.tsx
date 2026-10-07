"use client"

import { useCallback, useEffect, useState } from "react"
import { Check, Loader2, RotateCcw, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { Skeleton } from "./skeleton"

interface PublicPromise {
  id: string
  who: "me" | "them"
  person: string | null
  what: string
  due: string | null
  source: "chat" | "email" | "conversation"
  status: "open" | "done" | "dropped"
  nudgeWaiting: boolean
  /** A bill or deadline from email. */
  bill?: boolean
}

const today = () => new Date().toLocaleDateString("en-CA")
/** "Due today", "Was due Fri 2 Oct", "Due Mon 5 Oct". */
function dueLine(due: string | null): { text: string; late: boolean } | null {
  if (!due) return null
  const t = today()
  const label = due === t ? "today" : new Date(`${due}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })
  return due < t ? { text: `Was due ${label}`, late: true } : { text: `Due ${label}`, late: due === t }
}
const FROM: Record<PublicPromise["source"], string> = { chat: "you told Vaani", email: "from an email", conversation: "said to Vaani" }

/**
 * Who promised what: yours and other people's. Vaani reminds you on the day, and when someone else's
 * is late a nudge waits for your OK. Noted from chat, from emails and from conversations.
 */
export function PromisesPanel({ version }: { version: number }) {
  const [items, setItems] = useState<PublicPromise[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const res = await fetch("/api/promises").catch(() => null)
    setItems(res?.ok ? ((await res.json()) as { promises: PublicPromise[] }).promises : [])
  }, [])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount / after each turn
    void load()
  }, [load, version])

  async function set(p: PublicPromise, status: PublicPromise["status"]) {
    setBusy(p.id)
    setError(null)
    const res = await fetch("/api/promises", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: p.id, status }) }).catch(() => null)
    setBusy(null)
    if (res?.ok) {
      const fresh = (await res.json()) as PublicPromise
      setItems((prev) => prev?.map((x) => (x.id === fresh.id ? fresh : x)) ?? null)
    } else setError("Couldn't update that. Try again.")
  }

  if (!items) return <Skeleton rows={2} />
  if (!items.length)
    return (
      <p className="rounded-2xl border border-dashed border-border/80 px-4 py-4 text-center text-xs leading-relaxed text-muted-foreground">
        Nothing yet. Try: &ldquo;I promised Rahul the deck by Friday&rdquo;. Promises in emails and conversations show up here too.
      </p>
    )
  const button = "grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50"
  return (
    <div className="space-y-2 text-sm">
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <ul className="space-y-1.5">
        {items.map((p) => {
          const due = dueLine(p.due)
          const open = p.status === "open"
          return (
            <li key={p.id} className={cn("flex items-start gap-2 rounded-2xl border border-border/60 bg-background/70 py-2 pr-1.5 pl-3.5", !open && "opacity-60")}>
              <span className="min-w-0 flex-1">
                <span className={cn("block font-medium", !open && "line-through")}>
                  {p.who === "me" ? "You" : (p.person ?? "Someone")}: {p.what}
                  {p.who === "me" && p.person && !p.bill ? ` (for ${p.person})` : ""}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {due && open && <span className={cn(due.late && "font-medium text-amber-700 dark:text-amber-300")}>{due.text} · </span>}
                  {p.bill ? `from ${p.person ?? "an email"}` : FROM[p.source]}
                  {p.nudgeWaiting && open ? " · a nudge is waiting for your OK" : ""}
                </span>
              </span>
              {open ? (
                <>
                  <button type="button" className={button} disabled={busy === p.id} onClick={() => void set(p, "done")} aria-label={`Mark done: ${p.what}`} title="Done">
                    {busy === p.id ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
                  </button>
                  <button type="button" className={button} disabled={busy === p.id} onClick={() => void set(p, "dropped")} aria-label={`Drop: ${p.what}`} title="Drop">
                    <X className="size-4" />
                  </button>
                </>
              ) : (
                <button type="button" className={button} disabled={busy === p.id} onClick={() => void set(p, "open")} aria-label={`Open again: ${p.what}`} title="Open again">
                  <RotateCcw className="size-4" />
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
