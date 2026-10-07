"use client"

import { useEffect, useState, type FormEvent } from "react"
import { X } from "lucide-react"

/** Up to three topics for a headline each on the morning call. */
export function NewsTopics() {
  const [topics, setTopics] = useState<string[] | null>(null)
  const [text, setText] = useState("")
  const [error, setError] = useState(false)
  useEffect(() => {
    void fetch("/api/news")
      .then((r) => (r.ok ? (r.json() as Promise<{ topics: string[] }>) : null))
      .catch(() => null)
      .then((d) => setTopics(d?.topics ?? []))
  }, [])
  async function save(next: string[]) {
    setError(false)
    const res = await fetch("/api/news", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ topics: next }) }).catch(() => null)
    if (res?.ok) setTopics(((await res.json()) as { topics: string[] }).topics)
    else setError(true)
  }
  function add(e: FormEvent) {
    e.preventDefault()
    if (!text.trim() || !topics) return
    void save([...topics, text.trim()])
    setText("")
  }
  if (!topics) return null
  return (
    <div className="space-y-2 text-sm">
      <p className="text-xs text-muted-foreground">Headlines on the morning call, one per topic (up to three).</p>
      <div className="flex flex-wrap gap-1.5">
        {topics.map((t) => (
          <span key={t} className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background py-0.5 pr-0.5 pl-3 text-xs">
            {t}
            <button type="button" onClick={() => void save(topics.filter((x) => x !== t))} aria-label={`Remove ${t}`} className="grid size-8 place-items-center rounded-full hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
              <X className="size-3" />
            </button>
          </span>
        ))}
      </div>
      {topics.length < 3 && (
        <form onSubmit={add} className="flex gap-2">
          <label className="sr-only" htmlFor="news-topic">Add a topic</label>
          <input id="news-topic" value={text} onChange={(e) => setText(e.target.value)} maxLength={40} placeholder="AI, cricket, Bengaluru…" className="h-11 min-w-0 flex-1 rounded-xl border border-border/70 bg-background px-3 text-base sm:text-sm" />
          <button type="submit" disabled={!text.trim()} className="min-h-11 rounded-full border border-border/70 px-4 font-medium disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">Add</button>
        </form>
      )}
      {error && <p role="alert" className="text-xs text-destructive">Couldn&apos;t save that. Try again.</p>}
    </div>
  )
}
