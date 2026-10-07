"use client"

import { useCallback, useEffect, useState, type FormEvent } from "react"
import { Check, Loader2, Plus, X } from "lucide-react"
import { Skeleton } from "./skeleton"

interface List {
  list: string
  label: string
  items: { id: string; text: string; due?: string }[]
}

/** The user's lists (shopping, to-do, any other): tick things off, add, or just ask Vaani. */
export function ListsPanel({ version }: { version: number }) {
  const [lists, setLists] = useState<List[] | null>(null)
  const [text, setText] = useState("")
  const [target, setTarget] = useState("to-do")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const res = await fetch("/api/lists").catch(() => null)
    setLists(res?.ok ? ((await res.json()) as { lists: List[] }).lists : [])
  }, [])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount / after each turn
    void load()
  }, [load, version])

  async function post(body: object) {
    setBusy(true)
    setError(null)
    const res = await fetch("/api/lists", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null)
    setBusy(false)
    if (res?.ok) setLists(((await res.json()) as { lists: List[] }).lists)
    else setError(((await res?.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn't change the list. Try again.")
    return Boolean(res?.ok)
  }
  async function add(e: FormEvent) {
    e.preventDefault()
    if (text.trim() && (await post({ list: target, text }))) setText("")
  }

  if (!lists) return <Skeleton rows={2} />
  const names = [...new Set(["to-do", "shopping", ...lists.map((l) => l.list)])]
  return (
    <div className="space-y-3 text-sm">
      {lists.length === 0 && <p className="text-xs text-muted-foreground">Nothing on your lists. Try: &ldquo;Add milk and eggs to my shopping list.&rdquo;</p>}
      {lists.map((l) => (
        <section key={l.list} className="space-y-1">
          <h5 className="text-xs font-semibold text-muted-foreground">{l.label}</h5>
          <ul className="space-y-1">
            {l.items.map((i) => (
              <li key={i.id} className="flex items-center gap-1 rounded-xl border border-border/60 bg-background/70 py-0.5 pr-0.5 pl-1">
                <button type="button" disabled={busy} onClick={() => void post({ id: i.id, done: true })} aria-label={`Tick off ${i.text}`} className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-emerald-600 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
                  <Check className="size-4" />
                </button>
                <span className="min-w-0 flex-1">
                  {i.text}
                  {i.due && <span className="text-xs text-muted-foreground"> · {i.due}</span>}
                </span>
                <button type="button" disabled={busy} onClick={() => void post({ id: i.id, remove: true })} aria-label={`Remove ${i.text}`} className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
                  <X className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <form onSubmit={(e) => void add(e)} className="flex gap-2">
        <label className="sr-only" htmlFor="list-target">List</label>
        <select id="list-target" value={target} onChange={(e) => setTarget(e.target.value)} className="h-11 rounded-xl border border-border/70 bg-background px-2 text-sm">
          {names.map((n) => (
            <option key={n} value={n}>
              {n === "to-do" ? "To-do" : n.charAt(0).toUpperCase() + n.slice(1)}
            </option>
          ))}
        </select>
        <label className="sr-only" htmlFor="list-text">Add an item</label>
        <input id="list-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={120} placeholder="Add something" className="h-11 min-w-0 flex-1 rounded-xl border border-border/70 bg-background px-3 text-base sm:text-sm" />
        <button type="submit" disabled={busy || !text.trim()} aria-label="Add" className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full bg-brand text-white disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
        </button>
      </form>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
