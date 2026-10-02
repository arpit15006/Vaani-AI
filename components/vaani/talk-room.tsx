"use client"

import { useEffect, useRef, useState } from "react"
import { Conversation } from "@elevenlabs/client"
import { Loader2, Mic, MicOff, PhoneOff } from "lucide-react"
import { cn } from "@/lib/utils"

type Phase = "idle" | "connecting" | "live" | "ended" | "error"
type Session = Awaited<ReturnType<typeof Conversation.startSession>>

/**
 * Someone the user asked Vaani to reach opens the WhatsApp link: one tap and
 * they're talking to her in the browser. Same look as the morning call.
 */
export function TalkRoom({
  token,
  userName,
  contactName,
  about,
  state,
}: {
  token: string
  userName: string
  contactName: string
  about: string
  /** "unavailable": the link couldn't be checked right now (not the same as expired). */
  state: "open" | "expired" | "done" | "unavailable"
}) {
  const [phase, setPhase] = useState<Phase>(state === "open" ? "idle" : state === "unavailable" ? "error" : "ended")
  const [speaking, setSpeaking] = useState(false)
  const [muted, setMuted] = useState(false)
  const [error, setError] = useState<string | null>(
    state === "expired" ? "This link has expired or isn't valid." : state === "unavailable" ? "Vaani can't be reached right now. Try again in a minute." : null,
  )
  const [elapsed, setElapsed] = useState(0)
  const session = useRef<Session | null>(null)
  const phaseRef = useRef(phase)
  useEffect(() => {
    phaseRef.current = phase
  })
  const orb = useRef<HTMLDivElement>(null)

  // The orb follows whoever is talking.
  useEffect(() => {
    if (phase !== "live") return
    let raf = 0
    const tick = () => {
      const s = session.current
      const level = s ? Math.min(1, Math.max(s.getOutputVolume(), s.getInputVolume() * 0.6) * 1.8) : 0
      orb.current?.style.setProperty("--level", level.toFixed(3))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    const timer = setInterval(() => setElapsed((e) => e + 1), 1000)
    return () => {
      cancelAnimationFrame(raf)
      clearInterval(timer)
    }
  }, [phase])

  // Leaving the page ends the conversation cleanly, even one still connecting.
  const alive = useRef(true)
  useEffect(
    () => () => {
      alive.current = false
      void session.current?.endSession()
    },
    [],
  )

  async function start() {
    setError(null)
    setPhase("connecting")
    try {
      // Ask for the microphone first, so a refusal gets a clear message instead of a failed connection.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      stream.getTracks().forEach((t) => t.stop())
    } catch {
      setPhase("error")
      setError("Vaani needs your microphone to talk. Allow it in your browser and try again.")
      return
    }
    try {
      const res = await fetch(`/api/talk/${token}`, { method: "POST" })
      const body = (await res.json().catch(() => ({}))) as { signedUrl?: string; dynamicVariables?: Record<string, string>; overrides?: { tts?: { voiceId?: string } }; error?: string }
      if (!res.ok || !body.signedUrl) {
        setPhase(res.status === 410 ? "ended" : "error")
        setError(body.error ?? "Vaani can't talk right now. Try again in a minute.")
        return
      }
      const started = await Conversation.startSession({
        signedUrl: body.signedUrl,
        connectionType: "websocket",
        dynamicVariables: body.dynamicVariables,
        ...(body.overrides && { overrides: body.overrides }),
        onConnect: ({ conversationId }) => {
          setPhase("live")
          void fetch(`/api/talk/${token}/started`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId }) })
        },
        onModeChange: ({ mode }) => setSpeaking(mode === "speaking"),
        onDisconnect: () => {
          session.current = null
          // Dropped before it ever connected: that's a failure to retry, not "Thanks for talking".
          if (phaseRef.current === "connecting") {
            setError((e) => e ?? "Couldn't connect to Vaani. Check your connection and try again.")
            setPhase("error")
          } else setPhase((p) => (p === "error" ? p : "ended"))
        },
        onError: (message) => {
          setError(typeof message === "string" && message.length < 160 ? message : "The connection dropped.")
        },
      })
      if (!alive.current) return void started.endSession()
      session.current = started
    } catch {
      setPhase("error")
      setError("Couldn't connect to Vaani. Check your connection and try again.")
    }
  }

  async function end() {
    await session.current?.endSession()
    session.current = null
    setPhase("ended")
  }

  function toggleMute() {
    const next = !muted
    session.current?.setMicMuted(next)
    setMuted(next)
  }

  const label =
    phase === "idle"
      ? `${userName}'s assistant`
      : phase === "connecting"
        ? "Connecting…"
        : phase === "live"
          ? speaking
            ? "Vaani is speaking"
            : "Listening"
          : phase === "ended"
            ? state === "done"
              ? "All done"
              : state === "expired"
                ? "Link expired"
                : "Conversation ended"
            : "Couldn't connect"

  return (
    <div className="fixed inset-0 flex flex-col overflow-hidden bg-[#050505] text-[#fafafa]">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(900px_420px_at_50%_-10%,rgba(255,255,255,0.09),transparent_70%)]" />

      <main className="relative mx-auto flex w-full max-w-md flex-1 flex-col items-center px-6 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <p className={cn("text-sm font-medium", phase === "live" ? "text-sky-400" : "text-neutral-400")} aria-live="polite">
          {label}
        </p>
        <h1 className="mt-1 font-[family-name:var(--font-orbitron)] text-4xl font-extrabold tracking-tight">Vaani</h1>
        <p className="mt-1 text-sm text-neutral-400">
          {phase === "live" ? `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}` : about ? `About ${about}` : " "}
        </p>

        <div className="relative my-8 grid size-64 place-items-center">
          {phase === "connecting" &&
            [0, 1, 2].map((i) => <span key={i} className="absolute inset-6 animate-[vaani-ring_2.2s_ease-out_infinite] rounded-full border border-white/30" style={{ animationDelay: `${i * 0.73}s` }} />)}
          <div
            ref={orb}
            className={cn("vaani-orb relative size-[58%] rounded-full transition-transform duration-75 motion-reduce:transition-none", phase === "idle" && "animate-[vaani-breathe_4s_ease-in-out_infinite]")}
            style={{
              transform: phase === "live" ? "scale(calc(1 + var(--level, 0) * 0.12))" : undefined,
              boxShadow:
                phase === "live"
                  ? "0 0 calc(40px + var(--level, 0) * 70px) calc(var(--level, 0) * 18px) rgba(25,175,253,0.35), 0 18px 40px -10px rgba(0,0,0,0.8)"
                  : "0 18px 40px -10px rgba(0,0,0,0.8)",
            }}
          />
        </div>

        <div className="flex w-full flex-1 flex-col items-center gap-5 text-center">
          {phase === "idle" && (
            <>
              <p className="text-2xl leading-snug font-medium tracking-tight text-balance">
                Hi {contactName}, {userName} asked me to get in touch.
              </p>
              <p className="text-sm text-neutral-400 text-balance">It takes a minute. I&apos;ll ask to use your microphone, then we just talk, in English or Hindi.</p>
            </>
          )}
          {phase === "live" && <p className="text-sm text-neutral-400">{muted ? "You're muted" : "Speak naturally. You can interrupt me any time."}</p>}
          {phase === "connecting" && <Loader2 className="size-5 animate-spin text-neutral-500" aria-label="Connecting" />}
          {phase === "ended" && (
            <div className="space-y-2">
              <p className="text-2xl font-medium tracking-tight">{error ?? "Thanks for talking."}</p>
              {!error && <p className="text-sm text-neutral-400 text-balance">I&apos;ll pass this on to {userName}. You can close this page.</p>}
              {state === "expired" && <p className="text-sm text-neutral-400 text-balance">Ask the person who sent it for a new one.</p>}
            </div>
          )}
          {phase === "error" && <p className="text-neutral-300 text-balance">{error}</p>}
        </div>

        <div className="mt-6 flex w-full items-center justify-center gap-6">
          {(phase === "idle" || phase === "error") && (
            <button
              type="button"
              onClick={() => void start()}
              className="flex h-14 cursor-pointer items-center gap-2 rounded-full bg-white px-8 text-base font-semibold text-black shadow-[0_8px_30px_-8px_rgba(255,255,255,0.45)] transition hover:brightness-95 focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-none"
            >
              <Mic className="size-5" /> {phase === "error" ? "Try again" : "Tap to talk"}
            </button>
          )}
          {phase === "live" && (
            <>
              <button
                type="button"
                onClick={toggleMute}
                aria-label={muted ? "Unmute" : "Mute"}
                aria-pressed={muted}
                className={cn("grid size-16 cursor-pointer place-items-center rounded-full border border-white/10 backdrop-blur", muted ? "bg-white text-black" : "bg-white/10 hover:bg-white/15")}
              >
                {muted ? <MicOff className="size-6" /> : <Mic className="size-6" />}
              </button>
              <button
                type="button"
                onClick={() => void end()}
                aria-label="End conversation"
                className="grid size-16 cursor-pointer place-items-center rounded-full bg-[#ff453a] shadow-[0_8px_24px_-6px_rgba(255,69,58,0.6)] hover:brightness-110"
              >
                <PhoneOff className="size-6" />
              </button>
            </>
          )}
        </div>

        <p className="mt-6 text-center text-[11px] leading-relaxed text-neutral-500 text-balance">
          Vaani is an AI assistant. {userName} gets a short summary of this conversation. Voice by ElevenLabs.
        </p>
      </main>
    </div>
  )
}
