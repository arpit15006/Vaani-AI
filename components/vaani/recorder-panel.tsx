"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Loader2, Mic, Square } from "lucide-react"
import { cn } from "@/lib/utils"

interface Recording {
  id: string
  title: string
  status: "recording" | "summarising" | "done" | "failed"
  pieces: number
  summary: string | null
  decisions: string[]
  actions: { who: "me" | "them"; person: string | null; what: string; when: string | null }[]
  error: string | null
  createdAt: string
}

/** Two minutes a piece: each a complete file (a fresh recorder), small enough to send, transcribed as it arrives. */
const PIECE_MS = 120_000
const MAX_MS = 90 * 60_000

const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, "0")}`

/**
 * Record a meeting in the room: Vaani writes the notes (summary, decisions, who does what), keeps
 * them for "what did we decide?", and turns the action items into promises.
 */
export function RecorderPanel() {
  const [title, setTitle] = useState("")
  const [rec, setRec] = useState<Recording | null>(null)
  const [past, setPast] = useState<Recording[]>([])
  const [elapsed, setElapsed] = useState(0)
  const [sent, setSent] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const live = useRef<{ stream: MediaStream; recorder: MediaRecorder | null; n: number; started: number; timer?: ReturnType<typeof setTimeout>; uploads: Promise<void>[]; stopping: boolean } | null>(null)

  const loadPast = useCallback(async () => {
    const res = await fetch("/api/recordings").catch(() => null)
    if (res?.ok) setPast(((await res.json()) as { recordings: Recording[] }).recordings)
  }, [])
  useEffect(() => {
    void loadPast()
  }, [loadPast])

  useEffect(() => {
    if (rec?.status !== "recording") return
    const t = setInterval(() => setElapsed(live.current ? Date.now() - live.current.started : 0), 1000)
    return () => clearInterval(t)
  }, [rec?.status])

  async function upload(id: string, n: number, blob: Blob) {
    const form = new FormData()
    form.append("n", String(n))
    form.append("audio", blob, "piece.webm")
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await fetch(`/api/recordings/${id}`, { method: "POST", body: form }).catch(() => null)
      if (res?.ok) {
        setSent((s) => s + 1)
        return
      }
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)))
    }
    setError("A piece couldn't be sent; the notes may miss a bit.")
  }

  function piece(id: string) {
    const l = live.current
    if (!l) return
    const chunks: Blob[] = []
    const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : ""
    const r = new MediaRecorder(l.stream, { ...(mime && { mimeType: mime }), audioBitsPerSecond: 32_000 })
    l.recorder = r
    const n = l.n++
    r.ondataavailable = (e) => e.data.size && chunks.push(e.data)
    r.onstop = () => {
      l.uploads.push(upload(id, n, new Blob(chunks, { type: r.mimeType || "audio/webm" })))
      if (!l.stopping && Date.now() - l.started < MAX_MS) piece(id)
      else if (!l.stopping) void stop()
    }
    r.start()
    l.timer = setTimeout(() => r.state === "recording" && r.stop(), PIECE_MS)
  }

  async function start() {
    setError(null)
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
    } catch {
      setError("Vaani needs the microphone to record. Allow it in the browser and try again.")
      return
    }
    const res = await fetch("/api/recordings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title }) }).catch(() => null)
    if (!res?.ok) {
      stream.getTracks().forEach((t) => t.stop())
      setError(((await res?.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn't start recording. Try again.")
      return
    }
    const r = (await res.json()) as Recording
    live.current = { stream, recorder: null, n: 0, started: Date.now(), uploads: [], stopping: false }
    setRec(r)
    setSent(0)
    setElapsed(0)
    piece(r.id)
  }

  async function stop() {
    const l = live.current
    if (!l || !rec) return
    l.stopping = true
    clearTimeout(l.timer)
    const last = l.recorder
    await new Promise<void>((done) => {
      if (last && last.state === "recording") {
        last.addEventListener("stop", () => done(), { once: true })
        last.stop()
      } else done()
    })
    l.stream.getTracks().forEach((t) => t.stop())
    await Promise.all(l.uploads)
    live.current = null
    setRec((x) => (x ? { ...x, status: "summarising" } : x))
    await fetch(`/api/recordings/${rec.id}/finish`, { method: "POST" }).catch(() => null)
    // The notes take a little while: asked about every few seconds.
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 3000))
      const res = await fetch(`/api/recordings/${rec.id}`).catch(() => null)
      if (!res?.ok) continue
      const fresh = (await res.json()) as Recording
      if (fresh.status === "done" || fresh.status === "failed") {
        setRec(fresh)
        void loadPast()
        return
      }
    }
  }

  const recording = rec?.status === "recording"
  return (
    <div className="space-y-3 text-sm">
      {!recording && rec?.status !== "summarising" && (
        <div className="flex gap-2">
          <label className="sr-only" htmlFor="rec-title">Meeting name</label>
          <input id="rec-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} placeholder="Meeting name (optional)" className="h-11 min-w-0 flex-1 rounded-xl border border-border/70 bg-background px-3 text-base sm:text-sm" />
          <button type="button" onClick={() => void start()} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-brand px-4 font-medium text-white focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
            <Mic className="size-4" aria-hidden /> Record
          </button>
        </div>
      )}
      {recording && (
        <div className="flex items-center gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 px-3 py-2">
          <span className="size-2.5 animate-pulse rounded-full bg-destructive motion-reduce:animate-none" aria-hidden />
          <span className="flex-1 tabular-nums" aria-live="polite">
            Recording {clock(elapsed)}
            <span className="text-xs text-muted-foreground"> · {sent} piece{sent === 1 ? "" : "s"} sent</span>
          </span>
          <button type="button" onClick={() => void stop()} className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border/70 bg-background px-4 font-medium focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
            <Square className="size-3.5" aria-hidden /> Stop
          </button>
        </div>
      )}
      {rec?.status === "summarising" && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground" aria-live="polite">
          <Loader2 className="size-3.5 animate-spin" aria-hidden /> Writing the notes…
        </p>
      )}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {[...(rec && (rec.status === "done" || rec.status === "failed") ? [rec] : []), ...past.filter((p) => p.id !== rec?.id && p.status === "done").slice(0, 3)].map((r) => (
        <article key={r.id} className={cn("space-y-1.5 rounded-2xl border border-border/60 bg-background/70 p-3")}>
          <h5 className="font-medium">{r.title}</h5>
          {r.status === "failed" ? (
            <p className="text-xs text-destructive">{r.error}</p>
          ) : (
            <>
              <p className="text-xs">{r.summary}</p>
              {r.decisions.length > 0 && (
                <ul className="list-disc space-y-0.5 pl-4 text-xs">
                  {r.decisions.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
              )}
              {r.actions.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  To do: {r.actions.map((a) => `${a.who === "me" ? "You" : (a.person ?? "Someone")}: ${a.what}${a.when ? ` (${a.when})` : ""}`).join("; ")}. Added to your promises.
                </p>
              )}
            </>
          )}
        </article>
      ))}
    </div>
  )
}
