"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import type { LangCode } from "@/lib/voice/languages"
import { isEcho } from "@/lib/voice/speech"
import { createEndpointer, pickAlternative, RECOGNIZER_LANG } from "@/lib/voice/streaming"
import type { ListenState } from "./use-voice"

// The Web Speech API isn't in TypeScript's DOM lib yet; this is the part we use.
interface RecognitionResult {
  isFinal: boolean
  length: number
  [index: number]: { transcript: string }
}
interface RecognitionEvent {
  resultIndex: number
  results: ArrayLike<RecognitionResult>
}
interface Recognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  onresult: ((e: RecognitionEvent) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  onstart: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type RecognitionCtor = new () => Recognition

const Ctor = (): RecognitionCtor | undefined =>
  typeof window === "undefined" ? undefined : ((window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }).SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: RecognitionCtor }).webkitSpeechRecognition)

/** Chrome, Edge and Safari stream speech recognition for free; Firefox doesn't. */
export const streamingSupported = () => Boolean(Ctor())

// How long after the last word (final or interim) before the utterance is sent. The recogniser
// already waits for a short pause before finalising, so this can be tight...
const END_OF_TURN_MS = 600
// ...unless the words so far stop mid-sentence ("send it to", "aur"): then give the user time.
const UNFINISHED_HOLD_MS = 900
// Guesses per phrase; the one naming people Vaani knows wins.
const ALTERNATIVES = 5
// Speech heard by the mic with no words from the recogniser for this long means it isn't working.
const SILENT_RECOGNIZER_MS = 2500

/**
 * Real-time listening: the browser's streaming recogniser gives live captions
 * while you speak and a transcript the moment you stop. Same interface as the
 * Whisper listener, plus `interim` (what's being heard right now) and a mic
 * level for the live-mode orb.
 */
export function useStreamingListener(opts: {
  onUserSpeech: () => void
  onTranscript: (text: string) => void
  onError: (message: string) => void
  /** The recogniser can't be used here (e.g. no network access to it): fall back to Whisper. */
  onUnavailable?: () => void
  recentlySpoken: () => string
  /** Names in play (people, places, Vaani), used to pick among the recogniser's guesses. */
  vocabulary?: () => string[]
  language?: LangCode
}) {
  const [state, setState] = useState<ListenState>("off")
  const [interim, setInterim] = useState("")
  const optsRef = useRef(opts)
  useEffect(() => {
    optsRef.current = opts
  })
  const rec = useRef<Recognition | null>(null)
  const active = useRef(false)
  const bargeIn = useRef(false)
  const level = useRef(0)
  // Watchdog for recognisers that exist but silently return nothing (some Chromium
  // builds): if the mic hears speech for a while and no words arrive, give up.
  const gotWords = useRef(false)
  const loudMs = useRef(0)
  const media = useRef<{ stream: MediaStream; ctx: AudioContext; raf: number } | null>(null)
  const restartTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Bumped by stop() and unmount, so a start() still waiting for the mic knows it was cancelled.
  const starts = useRef(0)

  // Joins phrases into one utterance and sends it once you stop talking. Made in an
  // effect so its callback only ever runs from recogniser events.
  const endpointer = useRef<ReturnType<typeof createEndpointer> | null>(null)
  useEffect(() => {
    const ep = createEndpointer({
      silenceMs: END_OF_TURN_MS,
      holdMs: UNFINISHED_HOLD_MS,
      onUtterance: (text) => {
        setInterim("")
        // Without headphones the recogniser can hear Vaani; drop her own words.
        if (isEcho(text, optsRef.current.recentlySpoken())) return
        optsRef.current.onTranscript(text)
      },
    })
    endpointer.current = ep
    return () => ep.reset()
  }, [])

  const stopMeter = useCallback(() => {
    const m = media.current
    media.current = null
    if (!m) return
    cancelAnimationFrame(m.raf)
    m.stream.getTracks().forEach((t) => t.stop())
    void m.ctx.close().catch(() => {})
    level.current = 0
  }, [])

  /** Mic level for the orb, from our own audio graph (echo cancelled). */
  const startMeter = useCallback(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    const ctx = new AudioContext()
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 512
    ctx.createMediaStreamSource(stream).connect(analyser)
    const data = new Float32Array(analyser.fftSize)
    let last = performance.now()
    const tick = () => {
      analyser.getFloatTimeDomainData(data)
      let sum = 0
      for (const x of data) sum += x * x
      level.current = Math.min(1, Math.sqrt(sum / data.length) * 8)
      const now = performance.now()
      if (!gotWords.current && active.current && level.current > 0.15) {
        loudMs.current += now - last
        if (loudMs.current > SILENT_RECOGNIZER_MS) {
          active.current = false
          rec.current?.abort()
          // Release the mic before the fallback opens its own.
          stopMeter()
          optsRef.current.onUnavailable?.()
          return
        }
      }
      last = now
      if (media.current) media.current.raf = requestAnimationFrame(tick)
    }
    media.current = { stream, ctx, raf: requestAnimationFrame(tick) }
  }, [stopMeter])

  // Recognition restarts itself when the browser ends it, through this ref.
  const relaunch = useRef<() => void>(() => {})

  const launch = useCallback(() => {
    const R = Ctor()
    if (!R || !active.current) return
    const r = new R()
    r.lang = RECOGNIZER_LANG[optsRef.current.language ?? "auto"]
    r.continuous = true
    r.interimResults = true
    r.maxAlternatives = ALTERNATIVES
    r.onstart = () => setState("listening")
    r.onresult = (e) => {
      let live = ""
      gotWords.current = true
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]
        if (res.isFinal) {
          const guesses = Array.from({ length: res.length }, (_, k) => res[k].transcript)
          endpointer.current?.final(guesses.length > 1 ? pickAlternative(guesses, optsRef.current.vocabulary?.() ?? []) : res[0].transcript)
        } else live += res[0].transcript
      }
      setInterim(live.trim())
      if (live.trim()) {
        endpointer.current?.interim()
        setState("hearing")
        const words = live.trim().split(/\s+/).length
        // Barge-in: real words that aren't Vaani's own. While she talks, wait for three words,
        // enough to tell the user apart from her voice coming back through the speakers.
        if (words >= (bargeIn.current ? 3 : 1) && !isEcho(live, optsRef.current.recentlySpoken())) optsRef.current.onUserSpeech()
      } else {
        setState("listening")
      }
    }
    r.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") return
      if (e.error === "not-allowed") {
        active.current = false
        stopMeter()
        optsRef.current.onError("Microphone access was blocked. Allow it in the address bar to talk to Vaani.")
        return
      }
      // "service-not-allowed": the mic works but the recogniser may not be used (Safari with
      // Siri & Dictation off, some managed Chromes). Whisper only needs the mic.
      if (e.error === "network" || e.error === "language-not-supported" || e.error === "service-not-allowed") {
        active.current = false
        stopMeter()
        optsRef.current.onUnavailable?.()
      }
    }
    // Recognition stops after long silences or ~60 s; keep it running while live.
    r.onend = () => {
      if (rec.current !== r) return // an older recogniser, already replaced
      rec.current = null
      if (!active.current) return setState("off")
      if (restartTimer.current) clearTimeout(restartTimer.current)
      restartTimer.current = setTimeout(() => {
        restartTimer.current = null
        if (active.current && !rec.current) relaunch.current()
      }, 150)
    }
    rec.current = r
    try {
      r.start()
    } catch {
      // "already started": the next onend restarts it.
    }
  }, [stopMeter])

  useEffect(() => {
    relaunch.current = launch
  }, [launch])

  // A new language while listening: end this recogniser; onend starts one in the new language.
  useEffect(() => {
    if (active.current) rec.current?.stop()
  }, [opts.language])

  const start = useCallback(async (): Promise<boolean> => {
    if (active.current) return true
    if (!Ctor()) return false
    const gen = ++starts.current
    setState("loading")
    try {
      await startMeter()
      if (gen !== starts.current) {
        // Turned off while the mic permission prompt was up: never leave the mic open.
        stopMeter()
        return false
      }
    } catch (err) {
      if (gen !== starts.current) return false
      setState("off")
      const denied = err instanceof Error && /permission|notallowed|denied/i.test(err.name + err.message)
      optsRef.current.onError(denied ? "Microphone access was blocked. Allow it in the address bar to talk to Vaani." : "Couldn't start the microphone.")
      return false
    }
    active.current = true
    loudMs.current = 0
    launch()
    return true
  }, [launch, startMeter, stopMeter])

  const stop = useCallback(async () => {
    starts.current++
    active.current = false
    if (restartTimer.current) clearTimeout(restartTimer.current)
    restartTimer.current = null
    endpointer.current?.reset()
    setInterim("")
    rec.current?.abort()
    rec.current = null
    stopMeter()
    setState("off")
  }, [stopMeter])

  const setBargeInMode = useCallback((vaaniSpeaking: boolean) => {
    bargeIn.current = vaaniSpeaking
  }, [])

  useEffect(
    () => () => {
      starts.current++
      active.current = false
      if (restartTimer.current) clearTimeout(restartTimer.current)
      rec.current?.abort()
      stopMeter()
    },
    [stopMeter],
  )

  const getLevel = useCallback(() => level.current, [])
  return { state, start, stop, setBargeInMode, interim, getLevel }
}
