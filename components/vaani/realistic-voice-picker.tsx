"use client"

import { AudioLines } from "lucide-react"
import { cn } from "@/lib/utils"
import type { RealisticStatus } from "./realistic-voice"

/**
 * The realistic voice as a pill: off, or one of the ElevenLabs voices. Shown
 * only when this account may use it; says whose voice it is (the free plan asks
 * for the credit) and how many credits are left.
 */
export function RealisticVoicePicker({
  status,
  voice,
  note,
  onChange,
  onGesture,
  className,
}: {
  status: RealisticStatus | null
  voice: string | null
  note: string | null
  onChange: (voice: string | null) => void
  /** Called on interaction, so audio can start from this user gesture. */
  onGesture?: () => void
  className?: string
}) {
  if (!status?.forChat || status.voices.length === 0) return null
  const left = status.credits ? Math.max(0, status.credits.limit - status.credits.used) : null
  const title = [left !== null && `${left.toLocaleString()} of ${status.credits!.limit.toLocaleString()} credits left this month`, status.attribution].filter(Boolean).join(" · ")
  return (
    <span className={cn("inline-flex items-center gap-1", className)}>
      <label
        title={title}
        className={cn("relative flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 transition-colors hover:bg-muted", voice && "border-sky-500/40 text-foreground")}
      >
        <AudioLines className={cn("size-3", voice && "text-sky-500")} />
        <span>{voice ? `Realistic · ${status.voices.find((v) => v.id === voice)?.name ?? "voice"}` : "Realistic voice"}</span>
        <select
          aria-label="Realistic voice"
          value={voice ?? ""}
          onPointerDown={onGesture}
          onChange={(e) => {
            onGesture?.()
            onChange(e.target.value || null)
          }}
          className="absolute inset-0 cursor-pointer opacity-0"
        >
          <option value="">Off (use the HD or device voice)</option>
          {status.voices.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
              {v.style ? `: ${v.style}` : ""}
              {v.id === status.defaultVoice ? " (default)" : ""}
            </option>
          ))}
        </select>
      </label>
      {voice && <span className="text-[10px] text-muted-foreground">{status.attribution}</span>}
      {note && <span className="text-[10px] text-amber-700 dark:text-amber-300">{note}</span>}
    </span>
  )
}
