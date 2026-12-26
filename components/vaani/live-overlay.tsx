"use client"

import { useEffect, useRef } from "react"
import { Check, PhoneOff, Sparkles, X } from "lucide-react"
import { cn } from "@/lib/utils"

export type LivePhase = "starting" | "listening" | "hearing" | "thinking" | "speaking"

const LABEL: Record<LivePhase, string> = {
  starting: "Starting…",
  listening: "Listening",
  hearing: "Listening",
  thinking: "Thinking…",
  speaking: "Speaking · talk or tap to interrupt",
}

/** The orb: scales with your voice while listening, breathes while Vaani talks. */
function Orb({ phase, getLevel, onTap }: { phase: LivePhase; getLevel: () => number; onTap: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    let raf = 0
    let smooth = 0
    const tick = () => {
      const el = ref.current
      if (el) {
        const target = phase === "listening" || phase === "hearing" ? getLevel() : 0
        smooth += (target - smooth) * 0.25
        el.style.setProperty("--level", smooth.toFixed(3))
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [phase, getLevel])
  return (
    <button
      ref={ref}
      onClick={onTap}
      aria-label={phase === "speaking" ? "Interrupt Vaani" : "Voice orb"}
      data-phase={phase}
      className={cn(
        "relative size-40 rounded-full transition-[filter] duration-500 [--level:0] sm:size-48",
        "bg-[radial-gradient(circle_at_30%_30%,#fafafa,#a3a3a3_40%,#262626_76%,#0a0a0a)]",
        "[transform:scale(calc(1+var(--level)*0.35))] transition-transform",
        // Glow as a gradient layer, not a shadow + filter (Chromium tiles those while animating).
        "before:absolute before:-inset-16 before:-z-10 before:rounded-full before:bg-[radial-gradient(circle,rgba(163,163,163,0.3),transparent_65%)]",
        phase === "speaking" && "animate-[vaani-breathe_1.6s_ease-in-out_infinite]",
        phase === "thinking" && "animate-[vaani-think_1.8s_ease-in-out_infinite]",
        phase === "starting" && "opacity-50",
      )}
    >
      <span className="absolute inset-3 rounded-full bg-[radial-gradient(circle_at_60%_70%,rgba(255,255,255,0.25),transparent_60%)]" />
    </button>
  )
}

export interface LiveApproval {
  id: string
  summary: string
  warning?: string
}

/**
 * Full-screen live conversation, like a phone call with Vaani: live captions
 * both ways, approvals by voice ("haan" / "nahi") or tap, barge-in anytime.
 */
export function LiveOverlay({
  phase,
  heard,
  reply,
  approvals,
  onApprove,
  getLevel,
  onInterrupt,
  onEnd,
  hd,
  realistic,
  note,
}: {
  phase: LivePhase
  /** What the user is saying right now (live), or their last message. */
  heard: string
  /** Vaani's reply as it streams. */
  reply: string
  approvals: LiveApproval[]
  onApprove: (approved: boolean) => void
  getLevel: () => number
  onInterrupt: () => void
  onEnd: () => void
  hd: { label: string; active: boolean; busy: boolean; toggle: () => void }
  /** The realistic voice picker, when this account may use it. */
  realistic?: React.ReactNode
  note?: string | null
}) {
  // Keyboard: focus starts on End, and Escape ends the conversation.
  const endRef = useRef<HTMLButtonElement>(null)
  const onEndRef = useRef(onEnd)
  useEffect(() => {
    onEndRef.current = onEnd
  })
  useEffect(() => {
    endRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onEndRef.current()
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
  return (
    <div
      data-snow-cover
      className="absolute inset-0 z-30 flex flex-col items-center justify-between bg-background px-5 pt-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      role="dialog"
      aria-modal="true"
      aria-label="Live conversation"
    >
      <p className="text-xs uppercase tracking-[0.2em] text-muted-foreground" aria-live="polite" data-testid="live-phase">
        {LABEL[phase]}
      </p>

      <div className="flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-8">
        <Orb phase={phase} getLevel={getLevel} onTap={onInterrupt} />
        <div className="min-h-24 w-full space-y-3 text-center">
          {heard && (
            <p className="text-lg text-muted-foreground" data-testid="live-heard">
              {heard}
            </p>
          )}
          {reply && (
            <p className="line-clamp-5 text-xl font-medium leading-relaxed" data-testid="live-reply">
              {reply}
            </p>
          )}
        </div>
        {approvals.length > 0 && (
          <div className="w-full space-y-2 rounded-2xl border border-amber-500/40 bg-amber-500/5 p-4" data-testid="live-approval">
            {approvals.map((a) => (
              <div key={a.id} className="text-sm">
                <p className="font-medium">{a.summary}</p>
                {a.warning && <p className="text-xs text-amber-700 dark:text-amber-400">{a.warning}</p>}
              </div>
            ))}
            <p className="text-xs text-muted-foreground">Say &ldquo;haan&rdquo; or &ldquo;nahi&rdquo;, or tap.</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => onApprove(true)} className="flex min-h-9 items-center gap-1 rounded-full bg-primary px-4 py-1.5 text-sm text-primary-foreground">
                <Check className="size-4" /> Approve
              </button>
              <button type="button" onClick={() => onApprove(false)} className="flex min-h-9 items-center gap-1 rounded-full border px-4 py-1.5 text-sm">
                <X className="size-4" /> Reject
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="flex flex-col items-center gap-3">
        {note && <p className="max-w-md text-center text-xs text-muted-foreground">{note}</p>}
        <div className="flex items-center gap-3">
          <button
            onClick={hd.toggle}
            disabled={hd.busy}
            aria-pressed={hd.active}
            className={cn("flex items-center gap-1.5 rounded-full border px-3 py-2 text-xs", hd.active && "border-foreground/30")}
          >
            <Sparkles className="size-3.5" /> {hd.label}
          </button>
          {realistic}
          <button ref={endRef} type="button" onClick={onEnd} aria-label="End conversation" className="flex size-14 items-center justify-center rounded-full bg-red-600 text-white shadow-lg hover:bg-red-700">
            <PhoneOff className="size-6" />
          </button>
        </div>
      </div>
    </div>
  )
}
