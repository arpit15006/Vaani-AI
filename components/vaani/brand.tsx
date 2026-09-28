import type { SVGAttributes } from "react"
import { cn } from "@/lib/utils"

/** Vaani's mark: a "V" whose right stroke becomes sound bars (same as the app icon and the site). */
export function VaaniMark(props: SVGAttributes<SVGElement>) {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden {...props}>
      <rect width="32" height="32" rx="8" fill="var(--foreground)" />
      <path d="M6.6 9.6 L12.4 21.5 L17.1 12.1" stroke="var(--background)" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="19.7" y="12.4" width="2.4" height="6.3" rx="1.2" fill="var(--background)" />
      <rect x="24" y="9" width="2.4" height="13.1" rx="1.2" fill="var(--background)" />
    </svg>
  )
}

/** Vaani's avatar next to her replies: a tiny voice orb that breathes while she's working. */
export function VaaniOrb({ active = false, className }: { active?: boolean; className?: string }) {
  return <span aria-hidden className={cn("vaani-orb inline-block shrink-0 rounded-full", active && "animate-pulse", className)} />
}

/** Initials in a shade picked from the name, for senders and accounts. */
export function Initials({ name, className }: { name: string; className?: string }) {
  const clean = name.replace(/<.*>/, "").replace(/["']/g, "").trim() || name
  const initials = clean
    .split(/[\s._@-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("")
  let hash = 0
  for (const ch of clean) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  // Shades of grey, like the rest of the UI; the name still picks a stable one.
  const light = 0.32 + (hash % 5) * 0.06
  return (
    <span
      aria-hidden
      className={cn("inline-flex shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white", className)}
      style={{ background: `linear-gradient(135deg, oklch(${light + 0.12} 0 0), oklch(${light - 0.1} 0 0))` }}
    >
      {initials || "?"}
    </span>
  )
}
