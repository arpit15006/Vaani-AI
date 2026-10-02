"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { cleanForSpeech, isEcho, isHinglish, pickVoice, splitForSynthesis } from "@/lib/voice/speech"
import { detectLang, LANGS, type LangCode } from "@/lib/voice/languages"
import { hdVoice, type HdStatus } from "./hd-voice"
import { realisticClip, realisticPref, RealisticRefused, realisticStatus, setRealisticPref, type RealisticStatus } from "./realistic-voice"

// Pinned to the installed package versions (a test keeps them in sync).
export const VAD_ASSETS = "https://cdn.jsdelivr.net/npm/@ricky0123/vad-web@0.0.31/dist/"
export const ORT_ASSETS = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.30.0/dist/"

const ECHO_WINDOW_MS = 8000

type SpeechItem = { text: string; hd: Promise<{ audio: Float32Array; rate: number }> | null; real?: Promise<AudioBuffer> | null }

const HD_PREF = "vaani_hd_voice"

/**
 * Speaks sentence by sentence, so the first sentence plays while the rest of
 * the reply is still streaming. English can use Kokoro ("HD voice", neural,
 * in-browser); Hinglish and Hindi always use the browser's Indian voice, since
 * Kokoro can't pronounce them. The realistic voice (ElevenLabs, when this
 * account may use it) speaks every language and comes first; if it's refused
 * or fails, that sentence and the rest fall back to HD or the browser voice.
 * One queue for all engines keeps them in order.
 */
export function useSpeaker(language: LangCode = "auto") {
  const [speaking, setSpeaking] = useState(false)
  const [missingVoice, setMissingVoice] = useState<string | null>(null)
  const langRef = useRef(language)
  useEffect(() => {
    langRef.current = language
  }, [language])
  const [hdStatus, setHdStatus] = useState<HdStatus>("off")
  const [hdProgress, setHdProgress] = useState(0)
  const queue = useRef<SpeechItem[]>([])
  const playing = useRef(false)
  const generation = useRef(0)
  const source = useRef<AudioBufferSourceNode | null>(null)
  const audioCtx = useRef<AudioContext | null>(null)
  const recent = useRef<{ text: string; at: number }[]>([])
  const hdReady = useRef(false)
  const [realistic, setRealistic] = useState<{ status: RealisticStatus | null; voice: string | null; note: string | null }>({ status: null, voice: null, note: null })
  const realVoice = useRef<string | null>(null)

  const speakBrowser = (text: string) =>
    new Promise<void>((resolve) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) return resolve()
      const voice = pickVoice(window.speechSynthesis.getVoices(), text, langRef.current)
      if (!voice && detectLang(text, langRef.current) !== "en") {
        // No voice for this script on the device: show the reply, don't mangle it aloud.
        setMissingVoice(LANGS[detectLang(text, langRef.current)].label)
        return resolve()
      }
      const u = new SpeechSynthesisUtterance(text)
      if (voice) {
        u.voice = voice
        u.lang = voice.lang
      }
      u.rate = 1.05
      u.onend = () => resolve()
      u.onerror = () => resolve()
      window.speechSynthesis.speak(u)
    })

  const playBuffer = (audio: Float32Array, rate: number) =>
    new Promise<void>((resolve) => {
      audioCtx.current ??= new AudioContext()
      const ctx = audioCtx.current
      void ctx.resume()
      const buffer = ctx.createBuffer(1, audio.length, rate)
      buffer.copyToChannel(audio as Float32Array<ArrayBuffer>, 0)
      const src = ctx.createBufferSource()
      src.buffer = buffer
      src.connect(ctx.destination)
      src.onended = () => resolve()
      source.current = src
      src.start()
    })

  const playAudioBuffer = (buffer: AudioBuffer) =>
    new Promise<void>((resolve) => {
      const ctx = audioCtx.current!
      void ctx.resume()
      const src = ctx.createBufferSource()
      src.buffer = buffer
      src.connect(ctx.destination)
      src.onended = () => resolve()
      source.current = src
      src.start()
    })

  const pump = useCallback(async () => {
    if (playing.current) return
    playing.current = true
    const gen = generation.current
    while (queue.current.length && gen === generation.current) {
      const item = queue.current.shift()!
      try {
        if (item.real) {
          const buffer = await item.real
          if (gen !== generation.current) break
          await playAudioBuffer(buffer)
        } else if (item.hd) {
          const { audio, rate } = await item.hd
          if (gen !== generation.current) break
          await playBuffer(audio, rate)
        } else {
          await speakBrowser(item.text)
        }
      } catch (err) {
        // Refused (no credits, not allowed): the realistic voice is off for the rest of this page.
        if (err instanceof RealisticRefused && realVoice.current) {
          realVoice.current = null
          setRealistic((r) => ({ ...r, note: err.message }))
        }
        // Synthesis failed or was cancelled: say it with the next voice down instead.
        if (gen === generation.current) {
          if (item.real && hdReady.current && detectLang(item.text) === "en" && !isHinglish(item.text)) {
            try {
              const { audio, rate } = await hdVoice().synth(item.text)
              if (gen === generation.current) await playBuffer(audio, rate)
              continue
            } catch {}
          }
          await speakBrowser(item.text)
        }
      }
    }
    // A stop() (barge-in) during this run already reset the flag, and a newer run may be
    // playing now: only the current run may clear it, or the next speak() starts a second,
    // overlapping run.
    if (gen === generation.current) {
      playing.current = false
      setSpeaking(false)
    }
  }, [])

  const speak = useCallback(
    (raw: string) => {
      const text = cleanForSpeech(raw)
      if (!text) return
      // Kokoro only speaks English: Hinglish and Indian scripts use the browser voice.
      const useHd = hdReady.current && detectLang(text) === "en" && !isHinglish(text)
      const voice = realVoice.current
      // Synthesis starts now, so later chunks render while earlier ones play.
      if (voice) {
        audioCtx.current ??= new AudioContext()
        const ctx = audioCtx.current
        for (const chunk of splitForSynthesis(text)) {
          const real = realisticClip(chunk, "chat", voice).then((c) => ctx.decodeAudioData(c.audio))
          real.catch(() => {}) // handled when it's its turn
          queue.current.push({ text: chunk, hd: null, real })
        }
      } else if (useHd) for (const chunk of splitForSynthesis(text)) queue.current.push({ text: chunk, hd: hdVoice().synth(chunk) })
      else queue.current.push({ text, hd: null })
      recent.current = [...recent.current.filter((r) => Date.now() - r.at < ECHO_WINDOW_MS), { text, at: Date.now() }]
      setSpeaking(true)
      void pump()
    },
    [pump],
  )

  const stop = useCallback(() => {
    generation.current++
    queue.current = []
    playing.current = false
    setSpeaking(false)
    if (hdReady.current) hdVoice().cancel()
    try {
      source.current?.stop()
    } catch {}
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel()
  }, [])

  /** Turn HD voice on or off; the first time downloads the model (~92 MB, then cached). */
  const setHd = useCallback(async (on: boolean) => {
    try {
      localStorage.setItem(HD_PREF, on ? "1" : "0")
    } catch {}
    if (!on) {
      hdReady.current = false
      setHdStatus("off")
      return
    }
    setHdStatus("loading")
    const hd = hdVoice()
    hd.onProgress = setHdProgress
    try {
      await hd.load()
      hdReady.current = true
      setHdStatus("ready")
    } catch {
      hdReady.current = false
      setHdStatus("error")
    }
  }, [])

  /** Turn the realistic voice on (with a voice) or off. Only offered when this account may use it for chat. */
  const setRealisticVoice = useCallback((voice: string | null) => {
    setRealisticPref(voice)
    realVoice.current = voice
    setRealistic((r) => ({ ...r, voice, note: null }))
  }, [])

  /**
   * Browsers only let audio start from a user gesture. Call this from a click
   * (turning voice on) so HD playback later isn't silently blocked.
   */
  const speechUnlocked = useRef(false)
  const unlockAudio = useCallback(() => {
    audioCtx.current ??= new AudioContext()
    void audioCtx.current.resume().catch(() => {})
    // iOS Safari only lets speechSynthesis talk after it was first used inside a tap.
    if (!speechUnlocked.current && typeof window !== "undefined" && "speechSynthesis" in window) {
      speechUnlocked.current = true
      try {
        window.speechSynthesis.speak(new SpeechSynthesisUtterance(""))
      } catch {}
    }
  }, [])

  /** What Vaani said in the last few seconds, for echo filtering. */
  const recentlySpoken = useCallback(
    () =>
      recent.current
        .filter((r) => Date.now() - r.at < ECHO_WINDOW_MS)
        .map((r) => r.text)
        .join(" "),
    [],
  )

  useEffect(() => {
    // Chrome loads voices asynchronously; touching the list starts that early.
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.getVoices()
    let wantsHd = false
    try {
      wantsHd = localStorage.getItem(HD_PREF) === "1"
    } catch {}
    if (wantsHd) void setHd(true) // model is cached after the first time
    // The realistic voice, if this account may use it for chat and it was left on.
    let live = true
    void realisticStatus().then((status) => {
      if (!live) return
      const saved = realisticPref()
      const voice = status?.forChat && saved && status.voices.some((v) => v.id === saved) ? saved : null
      realVoice.current = voice
      setRealistic({ status, voice, note: null })
    })
    return () => {
      live = false
      stop()
    }
  }, [setHd, stop])

  // Leaving the chat (new chat, reset, another page) releases the audio device.
  useEffect(
    () => () => {
      const ctx = audioCtx.current
      audioCtx.current = null
      void ctx?.close().catch(() => {})
    },
    [],
  )

  return {
    speaking,
    speak,
    stop,
    recentlySpoken,
    unlockAudio,
    missingVoice,
    hd: { status: hdStatus, progress: hdProgress, set: setHd },
    realistic: { ...realistic, available: Boolean(realistic.status?.forChat) && realistic.status!.voices.length > 0, set: setRealisticVoice },
  }
}

export type ListenState = "off" | "loading" | "listening" | "hearing" | "transcribing"

type MicVADInstance = { start: () => Promise<void>; destroy: () => Promise<void>; setOptions: (o: Record<string, number>) => void }

/**
 * Hands-free input: Silero VAD (in the browser) finds where speech starts and
 * ends, and each utterance is sent to Whisper. No push-to-talk.
 */
export function useListener(opts: {
  onUserSpeech: () => void
  onTranscript: (text: string) => void
  onError: (message: string) => void
  recentlySpoken: () => string
  language?: LangCode
}) {
  const [state, setState] = useState<ListenState>("off")
  const vadRef = useRef<MicVADInstance | null>(null)
  // Bumped by stop() and unmount, so a start() still loading can tell it was cancelled.
  const generation = useRef(0)
  const optsRef = useRef(opts)
  useEffect(() => {
    optsRef.current = opts
  })

  const transcribe = useCallback(async (audio: Float32Array, encodeWAV: (a: Float32Array) => ArrayBuffer) => {
    setState("transcribing")
    try {
      const form = new FormData()
      form.append("audio", new Blob([encodeWAV(audio)], { type: "audio/wav" }), "speech.wav")
      form.append("language", optsRef.current.language ?? "auto")
      const res = await fetch("/api/transcribe", { method: "POST", body: form })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? "Couldn't transcribe that.")
      const text = String(data.text ?? "").trim()
      // Without headphones the mic hears Vaani too; drop what is just her own voice.
      if (text && !isEcho(text, optsRef.current.recentlySpoken())) {
        optsRef.current.onTranscript(text)
      }
    } catch (err) {
      optsRef.current.onError(err instanceof Error ? err.message : "Voice error")
    } finally {
      setState((s) => (s === "off" ? s : "listening"))
    }
  }, [])

  /** Resolves true once the mic is live, false if it couldn't start. */
  const start = useCallback(async (): Promise<boolean> => {
    if (vadRef.current) return true
    const gen = ++generation.current
    setState("loading")
    try {
      const { MicVAD, utils } = await import("@ricky0123/vad-web")
      const vad = await MicVAD.new({
        model: "v5",
        baseAssetPath: VAD_ASSETS,
        onnxWASMBasePath: ORT_ASSETS,
        positiveSpeechThreshold: 0.6,
        negativeSpeechThreshold: 0.4,
        minSpeechMs: 300,
        redemptionMs: 700,
        preSpeechPadMs: 300,
        onSpeechStart: () => setState("hearing"),
        // Fires once speech has lasted minSpeechMs: a real interruption, not a cough.
        onSpeechRealStart: () => optsRef.current.onUserSpeech(),
        onVADMisfire: () => setState("listening"),
        // 16-bit PCM: half the size of the default float WAV, and the server can gate silence on it.
        onSpeechEnd: (audio: Float32Array) => void transcribe(audio, (a) => utils.encodeWAV(a, 1, 16000, 1, 16)),
      })
      if (gen !== generation.current) {
        // Stopped or unmounted while the model loaded: never leave the mic open.
        await vad.destroy()
        return false
      }
      vadRef.current = vad
      await vad.start()
      setState("listening")
      return true
    } catch (err) {
      vadRef.current = null
      setState("off")
      const denied = err instanceof Error && /permission|notallowed|denied/i.test(err.name + err.message)
      optsRef.current.onError(denied ? "Microphone access was blocked. Allow it in the address bar to talk to Vaani." : "Couldn't start the microphone.")
      return false
    }
  }, [transcribe])

  const stop = useCallback(async () => {
    generation.current++
    const vad = vadRef.current
    vadRef.current = null
    setState("off")
    await vad?.destroy()
  }, [])

  /** While Vaani talks, demand clearer, longer speech before treating it as an interruption. */
  const setBargeInMode = useCallback((vaaniSpeaking: boolean) => {
    vadRef.current?.setOptions(vaaniSpeaking ? { positiveSpeechThreshold: 0.8, minSpeechMs: 500 } : { positiveSpeechThreshold: 0.6, minSpeechMs: 300 })
  }, [])

  useEffect(
    () => () => {
      generation.current++
      void vadRef.current?.destroy()
      vadRef.current = null
    },
    [],
  )

  return { state, start, stop, setBargeInMode }
}
