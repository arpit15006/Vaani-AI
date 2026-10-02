"use client"

import { useEffect, useRef, useState } from "react"
import { Check, Copy, Square, Volume2 } from "lucide-react"
import { cn } from "@/lib/utils"
import type { VaaniMetadata } from "@/lib/agent/types"

/**
 * Under each reply: copy, read aloud and "Why?", with the model and timing in
 * small print. Shown on hover (always on the latest reply, and on touch screens).
 */
export function MessageActions({
  text,
  metadata,
  latest,
  traceOpen,
  onTrace,
  reading,
  onSpeak,
  onStopSpeaking,
}: {
  text: string
  metadata?: VaaniMetadata
  latest: boolean
  traceOpen: boolean
  onTrace?: () => void
  /** This reply is being read aloud right now. */
  reading: boolean
  onSpeak: (text: string) => void
  onStopSpeaking: () => void
}) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), [])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard blocked (permissions, insecure page): nothing was copied, so don't say it was.
    }
  }
  const isReading = reading
  const iconButton = "flex size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
  return (
    <div
      className={cn(
        "-ml-1.5 flex flex-wrap items-center gap-0.5 text-[11px] text-muted-foreground transition-opacity duration-200",
        !latest && !traceOpen && "[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:focus-within:opacity-100",
      )}
    >
      {text && (
        <>
          <button type="button" className={iconButton} onClick={copy} aria-label={copied ? "Copied" : "Copy reply"} title={copied ? "Copied" : "Copy"}>
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          </button>
          <button
            type="button"
            className={iconButton}
            onClick={() => {
              if (isReading) return onStopSpeaking()
              onSpeak(text)
            }}
            aria-label={isReading ? "Stop reading" : "Read aloud"}
            title={isReading ? "Stop" : "Read aloud"}
          >
            {isReading ? <Square className="size-3 fill-current" /> : <Volume2 className="size-3.5" />}
          </button>
        </>
      )}
      {onTrace && (
        <button
          type="button"
          className="ml-0.5 cursor-pointer rounded-full px-2.5 py-1.5 font-medium transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          aria-expanded={traceOpen}
          onClick={onTrace}
        >
          {traceOpen ? "Hide" : "Why?"}
        </button>
      )}
      {metadata?.durationMs !== undefined && (
        <span className="ml-1 tabular-nums">
          {metadata.model?.split("/").pop()} · {(metadata.durationMs / 1000).toFixed(1)}s
          {metadata.inputTokens !== undefined && ` · ${((metadata.inputTokens ?? 0) + (metadata.outputTokens ?? 0)).toLocaleString()} tokens`}
        </span>
      )}
    </div>
  )
}
