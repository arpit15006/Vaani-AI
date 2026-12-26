"use client"

import { useEffect, useRef, useSyncExternalStore } from "react"
import { Snowflake } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** The holiday season the snowfall shows in: December 1 to January 6, every year (the visitor's own date). */
export function isSnowSeason(date = new Date()): boolean {
  const month = date.getMonth() + 1
  return month === 12 || (month === 1 && date.getDate() <= 6)
}

// On unless switched off: a per-browser choice, like the theme.
const KEY = "vaaniai_snow"
const EVENT = "vaani-snow"

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange)
  window.addEventListener(EVENT, onChange)
  return () => {
    window.removeEventListener("storage", onChange)
    window.removeEventListener(EVENT, onChange)
  }
}

function snowOn(): boolean {
  if (!isSnowSeason()) return false
  try {
    return localStorage.getItem(KEY) !== "off"
  } catch {
    return true
  }
}

/** Whether it's snowing: in season and not switched off. False on the server, so the page renders the same there. */
function useSnow() {
  return useSyncExternalStore(subscribe, snowOn, () => false)
}

function setSnow(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "on" : "off")
  } catch {}
  window.dispatchEvent(new Event(EVENT))
}

/** The header's snowflake: only in season, turns the snow off and on. */
export function SnowToggle() {
  const on = useSnow()
  const inSeason = useSyncExternalStore(subscribe, () => isSnowSeason(), () => false)
  if (!inSeason) return null
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      onClick={() => setSnow(!on)}
      className={cn("rounded-full", !on && "text-muted-foreground")}
      aria-pressed={on}
      aria-label="Snowfall"
      title={on ? "Turn off snowfall" : "Turn on snowfall"}
    >
      <Snowflake className="size-4" />
    </Button>
  )
}

type Flake = { x: number; y: number; depth: number; sway: number; swaySpeed: number; phase: number; opacity: number }

/** The same flakes on every visit (a small seeded generator), worked out from the clock alone. */
const FLAKES: Flake[] = (() => {
  let state = 2512
  const next = () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
  return Array.from({ length: 160 }, () => {
    const depth = Math.pow(next(), 1.6) // mostly far, a few near
    return { x: next(), y: next(), depth, sway: 6 + 16 * next(), swaySpeed: 0.3 + 0.6 * next(), phase: next() * Math.PI * 2, opacity: 0.45 + 0.45 * next() }
  })
})()

/** A soft round flake, drawn once per colour and scaled for the near flakes (canvas blur isn't everywhere). */
function softFlake(rgb: string): HTMLCanvasElement {
  const c = document.createElement("canvas")
  c.width = c.height = 32
  const g = c.getContext("2d")!
  const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16)
  grad.addColorStop(0, `rgba(${rgb},1)`)
  grad.addColorStop(0.45, `rgba(${rgb},0.85)`)
  grad.addColorStop(1, `rgba(${rgb},0)`)
  g.fillStyle = grad
  g.fillRect(0, 0, 32, 32)
  return c
}

/**
 * Gentle snow over the chat in the holiday season. Never takes a click, hidden from screen readers,
 * and stops for reduced motion, a hidden tab, or the header's switch. At most 30 frames a second.
 */
export function Snowfall() {
  const on = useSnow()
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!on || !canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    const reduce = matchMedia("(prefers-reduced-motion: reduce)")
    const sprites = { dark: softFlake("255,255,255"), light: softFlake("140,163,199") }
    let width = 0
    let height = 0
    let frame = 0
    let last = 0

    const resize = () => {
      const dpr = Math.min(devicePixelRatio || 1, 2)
      width = window.innerWidth
      height = window.innerHeight
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw)
      if (now - last < 1000 / 30) return
      last = now
      ctx.clearRect(0, 0, width, height)
      const time = now / 1000
      const dark = document.documentElement.classList.contains("dark")
      const rgb = dark ? "255,255,255" : "140,163,199"
      const sprite = dark ? sprites.dark : sprites.light
      const count = Math.min(120, Math.max(24, Math.floor((width * height) / 6000)))
      const margin = 12
      const fall = height + margin * 2
      const across = width + margin * 2
      for (let i = 0; i < count; i++) {
        const f = FLAKES[i]
        const radius = 1.1 + 3.4 * f.depth
        const speed = 16 + 46 * f.depth // pixels a second
        const drift = 4 + 6 * f.depth // a light breeze to the right
        const y = ((f.y * fall + speed * time) % fall) - margin
        const x = ((f.x * across + drift * time) % across) - margin + f.sway * Math.sin(time * f.swaySpeed + f.phase)
        if (f.depth < 0.55) {
          // Far: small, sharp and dim.
          ctx.globalAlpha = f.opacity * (dark ? 0.75 : 0.6)
          ctx.fillStyle = `rgb(${rgb})`
          ctx.beginPath()
          ctx.arc(x, y, radius, 0, Math.PI * 2)
          ctx.fill()
        } else {
          // Near: bigger, brighter, a little out of focus.
          ctx.globalAlpha = f.opacity * (dark ? 0.9 : 0.7)
          const size = radius * 2.6
          ctx.drawImage(sprite, x - size / 2, y - size / 2, size, size)
        }
      }
      ctx.globalAlpha = 1
    }

    const start = () => {
      cancelAnimationFrame(frame)
      if (reduce.matches || document.hidden) {
        ctx.clearRect(0, 0, width, height)
        return
      }
      frame = requestAnimationFrame(draw)
    }

    resize()
    start()
    window.addEventListener("resize", resize)
    document.addEventListener("visibilitychange", start)
    reduce.addEventListener("change", start)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("resize", resize)
      document.removeEventListener("visibilitychange", start)
      reduce.removeEventListener("change", start)
    }
  }, [on])

  if (!on) return null
  return <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none fixed inset-0 z-20 size-full motion-reduce:hidden" />
}
