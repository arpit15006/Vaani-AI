"use client"

// Main-thread client for the Kokoro worker: one worker per page, promises per sentence.

export type HdStatus = "off" | "loading" | "ready" | "error"

type Audio = { audio: Float32Array; rate: number; ms: number }

class HdVoice {
  private worker: Worker | null = null
  private nextId = 0
  private pending = new Map<number, { resolve: (a: Audio) => void; reject: (e: Error) => void }>()
  private ready: Promise<void> | null = null
  onProgress: (pct: number) => void = () => {}

  private ensureWorker() {
    if (this.worker) return this.worker
    const w = new Worker(new URL("./kokoro.worker.ts", import.meta.url), { type: "module" })
    w.onmessage = (e) => {
      const m = e.data
      if (m.type === "progress") this.onProgress(m.pct)
      if (m.type === "audio") {
        this.pending.get(m.id)?.resolve({ audio: m.audio, rate: m.rate, ms: m.ms })
        this.pending.delete(m.id)
      }
      if (m.type === "error") {
        for (const p of this.pending.values()) p.reject(new Error(m.message))
        this.pending.clear()
      }
    }
    this.worker = w
    return w
  }

  load(): Promise<void> {
    this.ready ??= new Promise<void>((resolve, reject) => {
      const w = this.ensureWorker()
      const onMsg = (e: MessageEvent) => {
        if (e.data.type === "ready") {
          w.removeEventListener("message", onMsg)
          resolve()
        } else if (e.data.type === "error") {
          w.removeEventListener("message", onMsg)
          this.ready = null
          reject(new Error(e.data.message))
        }
      }
      w.addEventListener("message", onMsg)
      w.postMessage({ type: "load" })
    })
    return this.ready
  }

  /** Starts synthesis immediately; resolves when this sentence's audio is ready. */
  synth(text: string): Promise<Audio> {
    const id = this.nextId++
    const done = new Promise<Audio>((resolve, reject) => this.pending.set(id, { resolve, reject }))
    // Queued sentences get rejected on barge-in before anyone awaits them; that's expected, not an error.
    done.catch(() => {})
    this.ensureWorker().postMessage({ type: "speak", id, text })
    return done
  }

  /** Drops everything queued so far (barge-in). */
  cancel() {
    this.worker?.postMessage({ type: "cancel", upTo: this.nextId - 1 })
    for (const p of this.pending.values()) p.reject(new Error("cancelled"))
    this.pending.clear()
  }
}

let instance: HdVoice | null = null
export function hdVoice(): HdVoice {
  instance ??= new HdVoice()
  return instance
}
