"use client"

import { useEffect, useState } from "react"
import { Brain, Check, Pencil, Trash2, X } from "lucide-react"

interface Memory {
  id: string
  text: string
}

/** "What Vaani knows about you": every memory visible, editable and deletable. */
export function MemoryPanel({ version }: { version: number }) {
  const [memories, setMemories] = useState<Memory[] | null>(null)
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    fetch("/api/memories")
      .then((r) => (r.ok ? r.json() : []))
      .then((m: Memory[]) => live && setMemories(m))
      .catch(() => live && setMemories([]))
    return () => {
      live = false
    }
  }, [version])

  async function save() {
    if (!editing) return
    if (!editing.text.trim()) return setError("A memory can't be empty. Delete it instead.")
    setError(null)
    const res = await fetch(`/api/memories/${editing.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: editing.text.trim() }),
    }).catch(() => null)
    if (!res?.ok) {
      // Keep the edit open so nothing typed is lost.
      const data = res ? await res.json().catch(() => ({})) : {}
      return setError(data.error ?? "Couldn't save that. Check your connection and try again.")
    }
    const m: Memory = await res.json()
    setMemories((prev) => prev?.map((x) => (x.id === m.id ? m : x)) ?? null)
    setEditing(null)
  }

  async function remove(id: string) {
    setError(null)
    const before = memories
    setMemories((prev) => prev?.filter((m) => m.id !== id) ?? null)
    const res = await fetch(`/api/memories/${id}`, { method: "DELETE" }).catch(() => null)
    // 404: it was already gone.
    if (!res || (!res.ok && res.status !== 404)) {
      setMemories(before)
      setError("Couldn't delete that. Vaani still remembers it; try again.")
    }
  }

  if (memories === null) return <p className="rounded-2xl border border-dashed border-border/80 px-4 py-4 text-center text-xs leading-relaxed text-muted-foreground">Loading…</p>
  if (memories.length === 0) {
    return (
      <p className="rounded-2xl border border-dashed border-border/80 px-4 py-4 text-center text-xs leading-relaxed text-muted-foreground">
        Nothing yet. Try &ldquo;Remember that I don&apos;t take meetings before 10&rdquo;. Everything Vaani remembers shows up here, and you can edit or delete it.
      </p>
    )
  }
  return (
    <div className="space-y-1.5">
    {error && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-1.5 text-xs text-destructive" role="alert">{error}</p>}
    <ul className="space-y-1.5">
      {memories.map((m) => (
        <li key={m.id} className="group flex items-start gap-2 rounded-2xl border border-border/60 bg-background/70 px-3.5 py-3 text-sm">
          <Brain className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
          {editing?.id === m.id ? (
            <form
              className="flex flex-1 items-center gap-1"
              onSubmit={(e) => {
                e.preventDefault()
                void save()
              }}
            >
              <input
                autoFocus
                value={editing.text}
                maxLength={200}
                onChange={(e) => setEditing({ id: m.id, text: e.target.value })}
                onKeyDown={(e) => e.key === "Escape" && setEditing(null)}
                className="min-w-0 flex-1 rounded border bg-background px-1.5 py-0.5 text-base outline-none sm:text-sm"
                aria-label="Edit memory"
              />
              <button type="submit" aria-label="Save" className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground">
                <Check className="size-3.5" />
              </button>
              <button type="button" aria-label="Cancel edit" className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => setEditing(null)}>
                <X className="size-3.5" />
              </button>
            </form>
          ) : (
            <>
              <span className="flex-1">{m.text}</span>
              <button type="button" aria-label="Edit memory" className="-my-1.5 grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => setEditing({ id: m.id, text: m.text })}>
                <Pencil className="size-3.5" />
              </button>
              <button type="button" aria-label="Delete memory" className="-my-1.5 grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-destructive" onClick={() => void remove(m.id)}>
                <Trash2 className="size-3.5" />
              </button>
            </>
          )}
        </li>
      ))}
    </ul>
    </div>
  )
}
