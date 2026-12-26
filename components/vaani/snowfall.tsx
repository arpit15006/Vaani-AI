"use client"

import { useEffect, useId, useRef, useSyncExternalStore } from "react"
import { Snowflake } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { SnowEngine, type Buzz, type Ledge, type LedgeKind, type Zone } from "./snow/engine"

/** The holiday season the snowfall shows in: December 1 to January 6, every year (the visitor's own date). */
export function isSnowSeason(date = new Date()): boolean {
  const month = date.getMonth() + 1
  return month === 12 || (month === 1 && date.getDate() <= 6)
}

// On unless switched off: a per-browser choice, like the theme.
const KEY = "vaaniai_snow"
const HINT_KEY = "vaaniai_snow_hint"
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

/** The header's snowflake: only in season, turns the snow (and its visitors) off and on. */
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

/** In season, Vaani's orb wears a Santa hat: placed over `VaaniHeroOrb` (its sphere is 62% of the box). It sways a little. */
export function SantaHat() {
  const on = useSnow()
  const id = useId()
  if (!on) return null
  return (
    <span aria-hidden className="pointer-events-none absolute top-[-4.9%] left-1/2 block w-[62%] -translate-x-1/2">
      <svg viewBox="0 0 100 100" className="block w-full origin-[47%_47%] animate-[snow-hat_5.2s_ease-in-out_infinite] overflow-visible motion-reduce:animate-none">
        <defs>
          <linearGradient id={`${id}-felt`} x1="0.25" y1="0" x2="0.75" y2="1">
            <stop offset="0" stopColor="#eb2e33" />
            <stop offset="1" stopColor="#ad141f" />
          </linearGradient>
          <linearGradient id={`${id}-fur`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0.5" stopColor="#fafafa" />
            <stop offset="1" stopColor="#d6deed" />
          </linearGradient>
        </defs>
        <g transform="translate(47 47) rotate(-13) scale(0.86)">
          <path d="M -27 2 C -25 -20 -13 -38 4 -40 C 20 -42 34 -32 40 -15 C 30 -21 24 -14 27 2 Z" fill={`url(#${id}-felt)`} />
          <g style={{ filter: "drop-shadow(0 1px 1.5px rgba(0,0,0,0.35))" }}>
            <rect x="-31" y="-4.5" width="62" height="13" rx="6.5" fill={`url(#${id}-fur)`} />
            <circle cx="39.75" cy="-14.75" r="6.75" fill={`url(#${id}-fur)`} />
          </g>
        </g>
      </svg>
    </span>
  )
}

/** The page's own controls: a tap on one is the control's, even with a line of snow lying over it. */
const INTERACTIVE =
  'a[href],button,input,textarea,select,summary,label,[role="button"],[role="switch"],[role="tab"],[role="menuitem"],[role="option"],[role="link"],[role="slider"],[contenteditable]:not([contenteditable="false"])'

const VIBRATION: Record<Buzz, number | number[]> = { tick: 5, soft: 8, light: 10, rigid: 14, medium: 20, success: [12, 40, 18] }

interface LedgeInfo {
  id: string
  radius: number
  covered: boolean
  checkedAt: number
  fade: number
}

/**
 * Holiday snow over the chat (December 1 to January 6): flakes and ice crystals fall and settle on the
 * ledges marked `data-snow-ledge` (cards, the message box). Drag the snow into a snowball, put two
 * together for a snowman, throw them; a robin, penguins, a gingerbread man and an owl visit, and Santa's
 * sleigh drops presents to open.
 *
 * What you see is what a tap gets: a present, a visitor or a snowball takes the tap itself, while a tap on
 * a line of snow lying over a button is the button's (a mouse drag there still picks the snow up). A ledge
 * that something covers (a menu, the voice overlay) loses its snow until it shows again. Hidden from
 * screen readers; stops for reduced motion, a hidden tab, or the header's switch.
 */
export function Snowfall() {
  const on = useSnow()
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!on || !canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    const stage: HTMLElement = canvas.closest<HTMLElement>("[data-snow-stage]") ?? document.body
    const reduce = matchMedia("(prefers-reduced-motion: reduce)")
    const dev = process.env.NODE_ENV !== "production"
    const params = dev ? new URLSearchParams(location.search) : null
    const forcedHour = params?.get("snowHour")

    let touched = false
    const engine = new SnowEngine({
      hurry: params?.get("snow") === "fast",
      hour: forcedHour ? () => Number(forcedHour) : undefined,
      buzz: (kind) => {
        // Only after a touch: browsers ignore (and complain about) vibration before one.
        if (touched && "vibrate" in navigator) navigator.vibrate(VIBRATION[kind])
      },
      hintSeen: () => {
        try {
          return localStorage.getItem(HINT_KEY) === "1"
        } catch {
          return true
        }
      },
      markHintSeen: () => {
        try {
          localStorage.setItem(HINT_KEY, "1")
        } catch {}
      },
    })
    // For tests and the console, outside production.
    if (dev) (window as unknown as { __vaaniSnow?: SnowEngine }).__vaaniSnow = engine

    let width = 0
    let height = 0
    let frame = 0
    let last = 0
    let nextLedge = 1
    const info = new WeakMap<Element, LedgeInfo>()
    const font = `600 12px ${getComputedStyle(document.body).fontFamily || "system-ui, sans-serif"}`

    const resize = () => {
      const dpr = Math.min(devicePixelRatio || 1, 2)
      width = window.innerWidth
      height = window.innerHeight
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    /** Something else is drawn over the ledge's top edge (a menu, an overlay, a dialog). */
    const covered = (el: Element, rect: DOMRect) => {
      const y = rect.top + 3
      if (y < 0 || y >= height) return false
      for (const part of [0.2, 0.5, 0.8]) {
        const x = rect.left + rect.width * part
        if (x < 0 || x >= width) continue
        const top = document.elementFromPoint(x, y)
        if (top && !el.contains(top)) return true
      }
      return false
    }

    /** The ledges as they are on screen now: where, how rounded, and how much of their snow shows. */
    const readLedges = (now: number, topInset: number): Ledge[] => {
      const ledges: Ledge[] = []
      for (const el of stage.querySelectorAll<HTMLElement>("[data-snow-ledge]")) {
        const rect = el.getBoundingClientRect()
        if (rect.width < 60 || rect.height < 16 || rect.top < -20 || rect.top > height + 20) continue
        let meta = info.get(el)
        if (!meta) {
          meta = { id: `ledge-${nextLedge++}`, radius: parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, covered: false, checkedAt: -1, fade: 0 }
          info.set(el, meta)
        }
        // Inside a scrolling area, its snow fades out where the ledge slides under the area's edges.
        const clip = el.closest<HTMLElement>("[data-snow-clip]")?.getBoundingClientRect()
        const top = Math.max(clip?.top ?? 0, topInset)
        const bottom = clip?.bottom ?? height
        let target = Math.min(1, Math.max(0, (rect.top - top) / 24)) * Math.min(1, Math.max(0, (bottom - rect.top) / 24))
        if (now - meta.checkedAt > 0.25) {
          meta.checkedAt = now
          meta.covered = target > 0 && covered(el, rect)
        }
        if (meta.covered) target = 0
        meta.fade += Math.min(0.15, Math.max(-0.15, target - meta.fade))
        const kind = el.dataset.snowLedge
        ledges.push({
          id: meta.id,
          x: rect.left,
          y: rect.top,
          width: rect.width,
          radius: Math.min(meta.radius, rect.height / 2, rect.width / 2),
          fade: meta.fade,
          kind: kind === "ground" || kind === "sill" ? (kind as LedgeKind) : "perch",
        })
      }
      return ledges
    }

    const draw = (stamp: number) => {
      frame = requestAnimationFrame(draw)
      // 30 frames a second, or every frame while something is in hand or in the air.
      if (!engine.lively && stamp - last < 1000 / 30) return
      last = stamp
      const now = stamp / 1000
      const topInset = stage.querySelector("header")?.getBoundingClientRect().bottom ?? 56
      engine.step(now, width, height, readLedges(now, topInset), topInset)
      ctx.clearRect(0, 0, width, height)
      engine.draw(ctx, document.documentElement.classList.contains("dark"), font)
    }

    const start = () => {
      cancelAnimationFrame(frame)
      if (reduce.matches || document.hidden) {
        engine.cancel()
        release()
        ctx.clearRect(0, 0, width, height)
        return
      }
      frame = requestAnimationFrame(draw)
    }

    // Pointers. Menus and dialogs drawn outside the chat, the header and the voice overlay always come first.
    let active: { id: number; samples: { x: number; y: number; t: number }[] } | null = null
    /** A mouse down on snow that lies over a control: the control's if it's a click, ours once it drags. */
    let pending: { id: number; zone: Zone; x: number; y: number; t: number } | null = null
    let endedAt = 0
    const setCursor = (value: string) => {
      if (stage.style.cursor !== value) stage.style.cursor = value
    }
    const take = (id: number, zone: Zone, x: number, y: number, t: number) => {
      active = { id, samples: [{ x, y, t }] }
      engine.press(zone, x, y)
      setCursor(zone.target.type === "actor" ? "pointer" : "grabbing")
      // Nothing on the page gets selected while the snow is being dragged over it.
      stage.style.userSelect = "none"
    }
    const release = () => {
      active = null
      pending = null
      setCursor("")
      stage.style.userSelect = ""
    }
    /** The snow (or visitor) under the pointer, and whether one of the page's controls is under it too. */
    const zoneAt = (e: PointerEvent): { zone: Zone; overControl: boolean } | null => {
      if (reduce.matches) return null
      const target = e.target instanceof Element ? e.target : null
      // The header's buttons always take their own taps, and so does anything marked as covering the snow (the voice overlay).
      if (!target || !stage.contains(target) || target.closest("header,[data-snow-cover]")) return null
      const zone = engine.hit(e.clientX, e.clientY)
      return zone ? { zone, overControl: target.closest(INTERACTIVE) !== null } : null
    }
    const onDown = (e: PointerEvent) => {
      touched = true
      if (active || (e.pointerType === "mouse" && e.button !== 0)) return
      const found = zoneAt(e)
      if (!found) return
      if (found.overControl && found.zone.target.type === "drift") {
        // A line of snow over a button: a tap presses the button. A mouse that drags takes the snow instead.
        if (e.pointerType === "mouse") pending = { id: e.pointerId, zone: found.zone, x: e.clientX, y: e.clientY, t: e.timeStamp }
        return
      }
      take(e.pointerId, found.zone, e.clientX, e.clientY, e.timeStamp)
      e.preventDefault()
      e.stopPropagation()
    }
    const onMove = (e: PointerEvent) => {
      if (pending && e.pointerId === pending.id && !active) {
        if (e.buttons === 0) pending = null
        else if (Math.hypot(e.clientX - pending.x, e.clientY - pending.y) > 6) {
          take(pending.id, pending.zone, pending.x, pending.y, pending.t)
          pending = null
          getSelection()?.removeAllRanges()
        }
      }
      if (!active) {
        // A mouse over the snow: a hand, so it's clear it can be picked up.
        if (e.pointerType === "mouse" && !pending) {
          const found = e.buttons === 0 ? zoneAt(e) : null
          const kind = found?.zone.target.type
          setCursor(kind === "actor" ? "pointer" : kind === "body" || (kind === "drift" && !found?.overControl) ? "grab" : "")
        }
        return
      }
      if (e.pointerId !== active.id) return
      active.samples.push({ x: e.clientX, y: e.clientY, t: e.timeStamp })
      if (active.samples.length > 6) active.samples.shift()
      engine.drag(e.clientX, e.clientY)
      e.preventDefault()
      e.stopPropagation()
    }
    const onUp = (e: PointerEvent) => {
      if (pending && e.pointerId === pending.id) pending = null
      if (!active || e.pointerId !== active.id) return
      // Thrown with the speed of the last tenth of a second.
      const recent = active.samples.filter((s) => e.timeStamp - s.t < 100)
      const first = recent[0]
      const span = first ? (e.timeStamp - first.t) / 1000 : 0
      const vx = first && span > 0.01 ? (e.clientX - first.x) / span : 0
      const vy = first && span > 0.01 ? (e.clientY - first.y) / span : 0
      if (e.type === "pointercancel") engine.cancel()
      else engine.release(e.clientX, e.clientY, vx, vy)
      release()
      endedAt = e.timeStamp
      e.preventDefault()
      e.stopPropagation()
    }
    // A finger on the snow doesn't scroll the page, and the tap that ends a drag isn't also a click.
    const onTouchStart = (e: TouchEvent) => {
      if (active) e.preventDefault()
    }
    const onClick = (e: MouseEvent) => {
      if (e.timeStamp - endedAt < 350) {
        e.preventDefault()
        e.stopPropagation()
      }
    }

    // A shake clears the snow, where the browser reports motion without asking (Android).
    let jolts: number[] = []
    let lastMotion: { x: number; y: number; z: number } | null = null
    let shookAt = 0
    const onMotion = (e: DeviceMotionEvent) => {
      const a = e.accelerationIncludingGravity
      if (!a || a.x === null || a.y === null || a.z === null) return
      const now = e.timeStamp
      if (lastMotion && Math.abs(a.x - lastMotion.x) + Math.abs(a.y - lastMotion.y) + Math.abs(a.z - lastMotion.z) > 28) {
        jolts = [...jolts.filter((t) => now - t < 800), now]
        if (jolts.length >= 2 && now - shookAt > 1500) {
          shookAt = now
          jolts = []
          engine.shake()
        }
      }
      lastMotion = { x: a.x, y: a.y, z: a.z }
    }
    const asksForMotion = typeof DeviceMotionEvent !== "undefined" && typeof (DeviceMotionEvent as unknown as { requestPermission?: unknown }).requestPermission === "function"
    const listensForMotion = typeof DeviceMotionEvent !== "undefined" && !asksForMotion

    resize()
    start()
    const capture = { capture: true } as const
    window.addEventListener("resize", resize)
    document.addEventListener("visibilitychange", start)
    reduce.addEventListener("change", start)
    window.addEventListener("pointerdown", onDown, capture)
    window.addEventListener("pointermove", onMove, capture)
    window.addEventListener("pointerup", onUp, capture)
    window.addEventListener("pointercancel", onUp, capture)
    window.addEventListener("touchstart", onTouchStart, { capture: true, passive: false })
    window.addEventListener("click", onClick, capture)
    if (listensForMotion) window.addEventListener("devicemotion", onMotion)
    return () => {
      cancelAnimationFrame(frame)
      engine.cancel()
      release()
      window.removeEventListener("resize", resize)
      document.removeEventListener("visibilitychange", start)
      reduce.removeEventListener("change", start)
      window.removeEventListener("pointerdown", onDown, capture)
      window.removeEventListener("pointermove", onMove, capture)
      window.removeEventListener("pointerup", onUp, capture)
      window.removeEventListener("pointercancel", onUp, capture)
      window.removeEventListener("touchstart", onTouchStart, capture)
      window.removeEventListener("click", onClick, capture)
      if (listensForMotion) window.removeEventListener("devicemotion", onMotion)
      if (dev) delete (window as unknown as { __vaaniSnow?: SnowEngine }).__vaaniSnow
    }
  }, [on])

  if (!on) return null
  // Over the chat and its header (a snowman on the top card stands up in front of it; the header's buttons
  // still take every tap there), under the voice overlay and anything drawn outside the chat.
  return <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none fixed inset-0 z-20 size-full motion-reduce:hidden" />
}
