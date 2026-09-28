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
    const res = await fetch(`/api/memories/${editing.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: editing.text }),
    })
    if (res.ok) {
      const m: Memory = await res.json()
      setMemories((prev) => prev?.map((x) => (x.id === m.id ? m : x)) ?? null)
    }
    setEditing(null)
  }

  async function remove(id: string) {
    setMemories((prev) => prev?.filter((m) => m.id !== id) ?? null)
    await fetch(`/api/memories/${id}`, { method: "DELETE" })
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
                className="min-w-0 flex-1 rounded border bg-background px-1.5 py-0.5 text-sm outline-none"
                aria-label="Edit memory"
              />
              <button type="submit" aria-label="Save" className="text-muted-foreground hover:text-foreground">
                <Check className="size-3.5" />
              </button>
              <button type="button" aria-label="Cancel edit" className="text-muted-foreground hover:text-foreground" onClick={() => setEditing(null)}>
                <X className="size-3.5" />
              </button>
            </form>
          ) : (
            <>
              <span className="flex-1">{m.text}</span>
              <button aria-label="Edit memory" className="text-muted-foreground hover:text-foreground" onClick={() => setEditing({ id: m.id, text: m.text })}>
                <Pencil className="size-3.5" />
              </button>
              <button aria-label="Delete memory" className="text-muted-foreground hover:text-destructive" onClick={() => void remove(m.id)}>
                <Trash2 className="size-3.5" />
              </button>
            </>
          )}
        </li>
      ))}
    </ul>
  )
}
