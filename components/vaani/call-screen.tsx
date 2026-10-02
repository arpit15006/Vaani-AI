"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { AlertTriangle, ArrowLeftRight, BadgeCheck, CalendarX, Clock, Loader2, Mail, Pause, Phone, PhoneMissed, PhoneOff, Play, ShieldAlert, SkipForward, VolumeX, Zap } from "lucide-react"
import { hdVoice } from "./hd-voice"
import { cn } from "@/lib/utils"

interface Section {
  id: string
  title: string
  text: string
}
interface Attention {
  kind: string
  title: string
  detail: string
}
interface Briefing {
  id: string
  owner: { name: string }
  update: string | null
  sections: Section[]
  attention: Attention[]
}
interface Line {
  section: number
  text: string
}
type Phase = "ringing" | "missed" | "connecting" | "live" | "ended" | "failed"

const ICONS: Record<string, typeof Mail> = { meeting_email: Mail, urgent: Zap, clash: CalendarX, soon: Clock, back_to_back: ArrowLeftRight, approval: BadgeCheck, phishing: ShieldAlert }
const HD_WAIT_MS = 3000
/** How long the screen rings before it becomes a missed call. */
const RING_MS = 45_000

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** A silent utterance spoken inside a tap, so the browser lets the device voice talk later. */
function unlockSpeech() {
  try {
    window.speechSynthesis?.speak(new SpeechSynthesisUtterance(""))
  } catch {
    // No speech synthesis here; the HD voice doesn't need it.
  }
}

function sentences(text: string) {
  return (text.match(/[^.!?]+(?:[.!?]+|$)/g) ?? [text]).map((s) => s.trim()).filter(Boolean)
}

/**
 * The morning call in the browser: rings, then Vaani speaks the briefing in the
 * HD voice (the site's Kokoro model, loaded while it rings), with captions,
 * chapters and an orb that follows the real audio level.
 */
export function CallScreen() {
  const params = useSearchParams()
  const router = useRouter()
  const id = params.get("id")
  const autoAnswer = params.get("answer") === "1"
  // Opened from the missed-call nudge: offer the briefing, don't ring again.
  const missed = params.get("missed") === "1"

  const [phase, setPhase] = useState<Phase>(autoAnswer ? "connecting" : missed ? "missed" : "ringing")
  const [error, setError] = useState<string | null>(null)
  const [briefing, setBriefing] = useState<Briefing | null>(null)
  const [sections, setSections] = useState<Section[]>([])
  const [lines, setLines] = useState<Line[]>([])
  const [index, setIndex] = useState(0)
  const [revealed, setRevealed] = useState(0)
  const [paused, setPaused] = useState(false)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [voice, setVoice] = useState<"hd" | "device" | null>(null)
  const [needsTap, setNeedsTap] = useState(false)
  const [ringMuted, setRingMuted] = useState(false)

  const ctx = useRef<AudioContext | null>(null)
  const analyser = useRef<AnalyserNode | null>(null)
  const source = useRef<AudioBufferSourceNode | null>(null)
  const generation = useRef(0)
  const hdReady = useRef(false)
  const pending = useRef(new Map<number, ReturnType<ReturnType<typeof hdVoice>["synth"]>>())
  const orb = useRef<HTMLDivElement | null>(null)
  const ring = useRef<HTMLAudioElement | null>(null)
  const linesRef = useRef<Line[]>([])
  const reveal = useRef<ReturnType<typeof setInterval> | null>(null)
  const attempt = useRef(0)

  // Load the HD voice while it rings, so she can start the moment you answer.
  useEffect(() => {
    hdVoice()
      .load()
      .then(() => (hdReady.current = true))
      .catch(() => (hdReady.current = false))
  }, [])

  // The orb breathes with the actual audio level.
  useEffect(() => {
    let frame = 0
    const data = new Uint8Array(256)
    const loop = () => {
      frame = requestAnimationFrame(loop)
      let level = 0
      if (analyser.current && phase === "live" && !paused) {
        analyser.current.getByteTimeDomainData(data)
        let sum = 0
        for (const v of data) sum += ((v - 128) / 128) ** 2
        level = Math.min(1, Math.sqrt(sum / data.length) * 4)
      }
      orb.current?.style.setProperty("--level", level.toFixed(3))
    }
    loop()
    return () => cancelAnimationFrame(frame)
  }, [phase, paused])

  useEffect(() => {
    if (!startedAt || phase !== "live") return
    const t = setInterval(() => setElapsed(Math.round((Date.now() - startedAt) / 1000)), 1000)
    return () => clearInterval(t)
  }, [startedAt, phase])

  useEffect(() => {
    if (phase !== "ringing") return
    const audio = new Audio("/sounds/vaani-ring.m4a")
    audio.loop = true
    ring.current = audio
    // Browsers may block sound before a tap; the screen still rings, and says so.
    audio.play().then(
      () => setRingMuted(false),
      () => setRingMuted(true),
    )
    // Nobody picked up: stop ringing and leave the briefing to play later.
    const giveUp = setTimeout(() => setPhase("missed"), RING_MS)
    return () => {
      clearTimeout(giveUp)
      audio.pause()
    }
  }, [phase])

  // Leaving the page hangs up: nothing keeps talking or ringing in the background.
  useEffect(
    () => () => {
      generation.current++
      attempt.current++
      if (reveal.current) clearInterval(reveal.current)
      try {
        source.current?.stop()
      } catch {
        // Already stopped.
      }
      window.speechSynthesis?.cancel()
      ring.current?.pause()
      void ctx.current?.close().catch(() => {})
      ctx.current = null
      analyser.current = null
      source.current = null
    },
    [],
  )

  const audio = () => {
    ctx.current ??= new AudioContext()
    if (!analyser.current) {
      analyser.current = ctx.current.createAnalyser()
      analyser.current.fftSize = 512
      analyser.current.connect(ctx.current.destination)
    }
    return ctx.current
  }

  const synth = (i: number) => {
    const line = linesRef.current[i]
    if (!line) return null
    let p = pending.current.get(i)
    if (!p) {
      p = hdVoice().synth(line.text)
      pending.current.set(i, p)
    }
    return p
  }

  const speakLine = useCallback(async (i: number, gen: number, useHd: boolean): Promise<void> => {
    const line = linesRef.current[i]
    if (!line) return
    setIndex(i)
    setRevealed(0)
    if (useHd) {
      // Render the next two sentences while this one plays.
      synth(i + 1)
      synth(i + 2)
      const { audio: pcm, rate } = await synth(i)!
      if (gen !== generation.current) return
      const c = audio()
      const buffer = c.createBuffer(1, pcm.length, rate)
      buffer.copyToChannel(pcm as Float32Array<ArrayBuffer>, 0)
      const src = c.createBufferSource()
      src.buffer = buffer
      src.connect(analyser.current!)
      source.current = src
      const start = c.currentTime
      const duration = buffer.duration
      await new Promise<void>((resolve) => {
        if (reveal.current) clearInterval(reveal.current)
        const timer = setInterval(() => {
          const progress = (c.currentTime - start) / duration
          setRevealed(Math.round(progress * line.text.length))
        }, 60)
        reveal.current = timer
        src.onended = () => {
          clearInterval(timer)
          setRevealed(line.text.length)
          resolve()
        }
        src.start()
      })
    } else {
      await new Promise<void>((resolve) => {
        const u = new SpeechSynthesisUtterance(line.text)
        const voices = window.speechSynthesis.getVoices()
        u.voice = voices.find((v) => v.lang === "en-IN") ?? voices.find((v) => v.lang.startsWith("en")) ?? null
        u.rate = 1
        u.onboundary = (e) => setRevealed(e.charIndex + (e.charLength || 1))
        u.onend = () => resolve()
        u.onerror = () => resolve()
        window.speechSynthesis.speak(u)
      })
    }
    if (gen === generation.current) await new Promise((r) => setTimeout(r, i + 1 < linesRef.current.length && linesRef.current[i + 1].section !== line.section ? 450 : 90))
  }, [])

  const play = useCallback(
    async (from: number) => {
      const gen = ++generation.current
      try {
        source.current?.stop()
      } catch {
        // Already stopped.
      }
      window.speechSynthesis?.cancel()
      // A paused device voice stays paused after cancel(); new lines would be silent.
      window.speechSynthesis?.resume()
      setPaused(false)
      // Resuming needs a tap; don't wait forever for one (the "Tap to listen" button covers that).
      if (ctx.current?.state === "suspended") await Promise.race([ctx.current.resume().catch(() => {}), sleep(300)])
      if (gen !== generation.current) return
      const useHd = voice === "hd" || (voice === null && hdReady.current)
      for (let i = from; i < linesRef.current.length && gen === generation.current; i++) {
        try {
          await speakLine(i, gen, useHd)
        } catch {
          if (gen === generation.current) await speakLine(i, gen, false)
        }
      }
      if (gen === generation.current) setPhase("ended")
    },
    [speakLine, voice],
  )

  /** Picks up. `tapped` is true when called from a click, which lets the browser play sound (and speech). */
  const answer = useCallback(
    async (tapped: boolean) => {
      const mine = ++attempt.current
      ring.current?.pause()
      setPhase("connecting")
      setError(null)
      setNeedsTap(false)
      // Start the audio now, inside the tap when there is one; never wait on it here:
      // without a tap (answered from the notification) resume() may never settle.
      const c = audio()
      const resumed = c.state === "running" ? Promise.resolve() : c.resume().catch(() => {})
      if (tapped) unlockSpeech()
      try {
        const query = new URLSearchParams({ tz: Intl.DateTimeFormat().resolvedOptions().timeZone })
        if (id) query.set("date", id)
        const res = await fetch(`/api/call/briefing?${query}`)
        const body = await res.json()
        if (mine !== attempt.current) return
        if (!res.ok) throw new Error(body.error ?? "Couldn't get your briefing.")
        const b = body as Briefing
        const spoken = b.update && b.sections[0] ? [b.sections[0], { id: "update", title: "Update", text: b.update }, ...b.sections.slice(1)] : b.sections
        const all = spoken.flatMap((s, section) => sentences(s.text).map((text) => ({ section, text })))
        linesRef.current = all
        setBriefing(b)
        setSections(spoken)
        setLines(all)
        void fetch("/api/call/answered", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: b.id }) }).catch(() => {})
        // Give the HD voice a moment if it's still loading; otherwise start with the device voice.
        const deadline = Date.now() + HD_WAIT_MS
        while (!hdReady.current && Date.now() < deadline) await sleep(100)
        await Promise.race([resumed, sleep(250)])
        if (mine !== attempt.current) return
        // Still no sound allowed: ask for a tap instead of talking to nobody.
        setNeedsTap(c.state !== "running")
        setVoice(hdReady.current ? "hd" : "device")
        setStartedAt(Date.now())
        setPhase("live")
      } catch (err) {
        if (mine !== attempt.current) return
        setError(err instanceof Error ? err.message : "Couldn't get your briefing.")
        setPhase("failed")
      }
    },
    [id],
  )

  /** The tap that unlocks sound after answering from the notification. */
  const listen = () => {
    void audio()
      .resume()
      .catch(() => {})
    unlockSpeech()
    setNeedsTap(false)
  }

  const decline = () => {
    ring.current?.pause()
    // So no "missed call" nudge follows; keepalive lets it finish as the page changes.
    if (id) void fetch("/api/call/answered", { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify({ id, declined: true }) }).catch(() => {})
    router.push("/chat")
  }

  // Start speaking once live (voice decided).
  useEffect(() => {
    if (phase === "live" && voice && !needsTap && lines.length) void play(0)
    // Only when the call goes live.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase === "live" && voice !== null && !needsTap])

  useEffect(() => {
    // Opened from the notification's Answer button.
    if (autoAnswer) void answer(false)
  }, [autoAnswer, answer])

  const togglePause = async () => {
    if (voice === "hd" && ctx.current) {
      if (paused) await ctx.current.resume()
      else await ctx.current.suspend()
    } else if (paused) window.speechSynthesis.resume()
    else window.speechSynthesis.pause()
    setPaused(!paused)
  }

  const jump = (section: number) => {
    const i = lines.findIndex((l) => l.section === section)
    if (i >= 0) void play(i)
    else if (section >= sections.length) end() // Next on the last section: that was the whole briefing
  }

  const end = () => {
    generation.current++
    try {
      source.current?.stop()
    } catch {
      // Already stopped.
    }
    window.speechSynthesis?.cancel()
    window.speechSynthesis?.resume()
    setPaused(false)
    setPhase("ended")
  }

  const current = lines[index]
  const section = current ? sections[current.section] : undefined
  const showAttention = phase === "live" && section?.id === "attention" && (briefing?.attention.length ?? 0) > 0

  return (
    <div className="fixed inset-0 flex flex-col overflow-hidden bg-[#050505] text-[#fafafa]">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(900px_420px_at_50%_-10%,rgba(255,255,255,0.09),transparent_70%)]" />

      <main className="relative mx-auto flex w-full max-w-md flex-1 flex-col items-center px-6 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <p className={cn("text-sm font-medium", phase === "live" ? "text-sky-400" : "text-neutral-400")}>
          {phase === "ringing" ? "Incoming call" : phase === "missed" ? "Missed call" : phase === "connecting" ? "Connecting…" : phase === "live" ? (paused ? "Paused" : (section?.title ?? "")) : phase === "ended" ? "Call ended" : "Couldn't connect"}
        </p>
        <h1 className="mt-1 font-[family-name:var(--font-orbitron)] text-4xl font-extrabold tracking-tight">Vaani</h1>
        <p className="mt-1 text-sm text-neutral-400">
          {id === "test" ? "Test call · " : ""}Morning briefing
          {phase === "live" && ` · ${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`}
        </p>
        {phase === "live" && voice && <p className="mt-1 text-[11px] font-semibold tracking-wide text-neutral-500 uppercase">{voice === "hd" ? "HD voice" : "Device voice"}</p>}
        {phase === "ringing" && ringMuted && (
          <button
            type="button"
            onClick={() => void ring.current?.play().then(() => setRingMuted(false), () => {})}
            className="mt-2 flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 text-xs text-neutral-300"
          >
            <VolumeX className="size-3.5" /> Ringtone blocked by the browser · tap for sound
          </button>
        )}

        <div className={cn("relative my-6 grid place-items-center transition-all duration-500", showAttention ? "size-40" : "size-64")}>
          {(phase === "ringing" || phase === "connecting") &&
            [0, 1, 2].map((i) => <span key={i} className="absolute inset-6 animate-[vaani-ring_2.2s_ease-out_infinite] rounded-full border border-white/30" style={{ animationDelay: `${i * 0.73}s` }} />)}
          <div
            ref={orb}
            className="vaani-orb relative size-[58%] rounded-full transition-transform duration-75 motion-reduce:transition-none"
            style={{
              transform: "scale(calc(1 + var(--level, 0) * 0.12))",
              boxShadow: phase === "live" ? "0 0 calc(40px + var(--level, 0) * 70px) calc(var(--level, 0) * 18px) rgba(25,175,253,0.35), 0 18px 40px -10px rgba(0,0,0,0.8)" : "0 18px 40px -10px rgba(0,0,0,0.8)",
            }}
          />
        </div>

        <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-4">
          {showAttention && (
            <ul className="w-full space-y-2">
              {briefing!.attention.slice(0, 3).map((a, i) => {
                const Icon = ICONS[a.kind] ?? AlertTriangle
                return (
                  <li key={i} className="animate-rise flex gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-3 backdrop-blur" style={{ animationDelay: `${i * 80}ms` }}>
                    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-amber-400/15 text-amber-300">
                      <Icon className="size-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">{a.title}</span>
                      <span className="line-clamp-2 text-xs text-neutral-400">{a.detail}</span>
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
          {phase === "live" && current && (
            <p key={index} className="animate-rise text-center text-2xl leading-snug font-medium tracking-tight text-balance">
              <span>{current.text.slice(0, revealed)}</span>
              <span className="text-white/30">{current.text.slice(revealed)}</span>
            </p>
          )}
          {needsTap && phase === "live" && (
            <button type="button" onClick={listen} className="rounded-full bg-white px-6 py-3 font-medium text-black">
              Tap to listen
            </button>
          )}
          {phase === "connecting" && <Loader2 className="size-5 animate-spin text-neutral-500" />}
          {phase === "failed" && (
            <div className="space-y-3 text-center">
              <p className="text-neutral-300">{error}</p>
              <button type="button" onClick={() => void answer(true)} className="rounded-full border border-white/20 px-5 py-2 text-sm hover:bg-white/10">
                Try again
              </button>
            </div>
          )}
          {phase === "ended" && (
            <div className="w-full space-y-3 text-center">
              <p className="text-sm text-neutral-400">{briefing?.attention.length ? "Here's what to keep in mind today" : "Nothing urgent today. Enjoy your morning."}</p>
              {briefing?.attention.map((a, i) => (
                <p key={i} className="rounded-2xl border border-white/10 bg-white/[0.04] p-3 text-left text-sm">
                  <span className="font-semibold">{a.title}.</span> <span className="text-neutral-400">{a.detail}</span>
                </p>
              ))}
            </div>
          )}
        </div>

        {phase === "live" && (
          <div className="w-full space-y-5">
            <div className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]">
              {sections.map((s, i) => (
                <button
                  key={s.id + i}
                  type="button"
                  onClick={() => jump(i)}
                  className={cn(
                    "h-8 shrink-0 cursor-pointer rounded-full px-3.5 text-xs transition-colors",
                    current?.section === i ? "bg-white font-semibold text-black" : "border border-white/10 bg-white/[0.06] text-neutral-400 hover:text-white",
                  )}
                >
                  {s.title}
                </button>
              ))}
            </div>
            <div className="flex items-center justify-center gap-6">
              <button type="button" onClick={() => void togglePause()} aria-label={paused ? "Resume" : "Pause"} className="grid size-16 cursor-pointer place-items-center rounded-full border border-white/10 bg-white/10 backdrop-blur hover:bg-white/15">
                {paused ? <Play className="size-6 fill-current" /> : <Pause className="size-6 fill-current" />}
              </button>
              <button type="button" onClick={() => jump((current?.section ?? 0) + 1)} aria-label="Next" className="grid size-14 cursor-pointer place-items-center rounded-full border border-white/10 bg-white/10 backdrop-blur hover:bg-white/15">
                <SkipForward className="size-5 fill-current" />
              </button>
              <button type="button" onClick={end} aria-label="End call" className="grid size-16 cursor-pointer place-items-center rounded-full bg-[#ff453a] shadow-[0_8px_24px_-6px_rgba(255,69,58,0.6)] hover:brightness-110">
                <PhoneOff className="size-6" />
              </button>
            </div>
          </div>
        )}
        {phase === "ringing" && (
          <div className="flex w-full justify-between px-6 pb-6">
            <button type="button" onClick={decline} className="flex flex-col items-center gap-2 text-sm text-neutral-400">
              <span className="grid size-18 cursor-pointer place-items-center rounded-full bg-[#ff453a] text-white shadow-[0_8px_24px_-6px_rgba(255,69,58,0.6)]">
                <PhoneOff className="size-7" />
              </span>
              Decline
            </button>
            <button type="button" onClick={() => void answer(true)} className="flex flex-col items-center gap-2 text-sm text-neutral-400">
              <span className="relative grid size-18 cursor-pointer place-items-center rounded-full bg-[#34c759] text-white shadow-[0_8px_24px_-6px_rgba(52,199,89,0.6)]">
                <span className="absolute inset-0 animate-ping rounded-full bg-[#34c759]/40" />
                <Phone className="relative size-7" />
              </span>
              Answer
            </button>
          </div>
        )}
        {phase === "missed" && (
          <div className="w-full space-y-3">
            <p className="flex items-center justify-center gap-2 text-sm text-neutral-400">
              <PhoneMissed className="size-4 text-[#ff453a]" /> Your briefing is ready whenever you are.
            </p>
            <button type="button" onClick={() => void answer(true)} className="flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-white font-medium text-black hover:bg-neutral-200">
              <Play className="size-4 fill-current" /> Play briefing
            </button>
            <button type="button" onClick={() => router.push("/chat")} className="h-12 w-full cursor-pointer rounded-full border border-white/20 font-medium hover:bg-white/10">
              Open Vaani
            </button>
          </div>
        )}
        {(phase === "ended" || phase === "failed") && (
          <button type="button" onClick={() => router.push("/chat")} className="h-12 w-full cursor-pointer rounded-full bg-white font-medium text-black hover:bg-neutral-200">
            Open Vaani
          </button>
        )}
      </main>
    </div>
  )
}
