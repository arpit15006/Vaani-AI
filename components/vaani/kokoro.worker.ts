/// <reference lib="webworker" />
// Runs Kokoro (82M-parameter neural TTS) off the main thread so synthesis never
// blocks the UI. The model downloads once from Hugging Face and is then cached
// by the browser.

import { KokoroTTS } from "kokoro-js"

const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX"
const VOICE = "af_heart"

type In = { type: "load" } | { type: "speak"; id: number; text: string } | { type: "cancel"; upTo: number }

let tts: Promise<KokoroTTS> | null = null
let cancelledUpTo = -1
const queue: { id: number; text: string }[] = []
let busy = false
const loaded = new Map<string, { loaded: number; total: number }>()

function load() {
  tts ??= KokoroTTS.from_pretrained(MODEL, {
    dtype: "q8", // 92 MB; runs well on WASM everywhere
    device: "wasm",
    progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
      if (p.status !== "progress" || !p.file || !p.total) return
      loaded.set(p.file, { loaded: p.loaded ?? 0, total: p.total })
      const all = [...loaded.values()]
      const pct = (all.reduce((s, f) => s + f.loaded, 0) / all.reduce((s, f) => s + f.total, 0)) * 100
      postMessage({ type: "progress", pct: Math.min(99, Math.round(pct)) })
    },
  })
  return tts
}

async function pump() {
  if (busy) return
  busy = true
  try {
    const model = await load()
    while (queue.length) {
      const job = queue.shift()!
      if (job.id <= cancelledUpTo) continue // user interrupted; don't waste CPU
      const started = performance.now()
      const out = await model.generate(job.text, { voice: VOICE })
      if (job.id <= cancelledUpTo) continue
      const audio = out.audio as Float32Array
      postMessage({ type: "audio", id: job.id, audio, rate: out.sampling_rate, ms: Math.round(performance.now() - started) }, [audio.buffer])
    }
  } catch (err) {
    postMessage({ type: "error", message: err instanceof Error ? err.message : String(err) })
  } finally {
    busy = false
  }
}

self.onmessage = async (e: MessageEvent<In>) => {
  const msg = e.data
  if (msg.type === "load") {
    try {
      await load()
      postMessage({ type: "ready" })
    } catch (err) {
      tts = null
      postMessage({ type: "error", message: err instanceof Error ? err.message : String(err) })
    }
  } else if (msg.type === "speak") {
    queue.push({ id: msg.id, text: msg.text })
    void pump()
  } else if (msg.type === "cancel") {
    cancelledUpTo = Math.max(cancelledUpTo, msg.upTo)
    queue.length = 0
  }
}
