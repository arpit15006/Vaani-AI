// The holiday snow, as on the iPhone: flakes and ice crystals that fall, sway and drift; drifts that build
// up along the tops of ledges (cards, the message box); snowballs rolled from the drifts, snowmen made
// from two of them, and the powder when any of it breaks. The visitors are in cast.ts.
//
// Nothing here touches the page: `step` is given the time, the size and where the ledges are, and `draw`
// a canvas. That keeps it testable, and lets the component decide what counts as a ledge.

import { SnowCast } from "./cast"
import { heart, line, oval, ovalLine, pill, poly, rgb, type Ctx } from "./paint"

/** "perch": visitors may stand on it. "sill": snow only. "ground": the long ledge they walk along. */
export type LedgeKind = "perch" | "sill" | "ground"

/** The top of something snow can lie on, in viewport pixels. `fade` is 0 (hidden or covered) to 1. */
export interface Ledge {
  id: string
  x: number
  y: number
  width: number
  radius: number
  fade: number
  kind: LedgeKind
}

export type ZoneTarget = { type: "drift"; ledge: string } | { type: "body"; id: number } | { type: "actor"; id: number }

/** Something a pointer can take hold of: the snow on a ledge, a snowball or snowman, or a visitor. */
export interface Zone {
  id: string
  target: ZoneTarget
  x: number
  y: number
  width: number
  height: number
  round: boolean
}

export type Buzz = "soft" | "light" | "rigid" | "medium" | "success" | "tick"
export type Tint = "snow" | "sparkle" | "carrot" | "coal" | "scarf" | "heart" | "red" | "green" | "gold" | "blue"

export interface SnowOptions {
  /** A touch of vibration where the device has it. */
  buzz?: (kind: Buzz, strength: number) => void
  /** The one-time "drag the snow" hint: whether it has been shown, and that it now has. */
  hintSeen?: () => boolean
  markHintSeen?: () => void
  /** The hour of the day, 0 to 23 (the owl is awake at night). */
  hour?: () => number
  /** Everyone on at once, for tests and screenshots. */
  hurry?: boolean
  /** False for the snow alone, without its visitors. */
  visitors?: boolean
  seed?: number
}

interface Flake {
  x: number
  y: number
  depth: number // 0 far ... 1 near
  sway: number
  swaySpeed: number
  phase: number
  opacity: number
  /** One of the ice-crystal shapes, or -1 for a soft round flake. */
  crystal: number
  rotation: number
  spin: number
  drawnX: number
}

/** The snow on one ledge: a height every few pixels along its top. */
interface Drift {
  heights: number[]
  /** How deep it can get at each point: in soft mounds, thinning out over the rounded corners. */
  limits: number[]
  width: number
  radius: number
  seed: number
}

type Place = { type: "held" } | { type: "free" } | { type: "resting"; ledge: string; along: number }

/** A snowball, or a snowman (`radius` is his base, `head` his head). */
interface Body {
  id: number
  kind: "ball" | "snowman"
  radius: number
  head: number
  x: number
  y: number
  vx: number
  vy: number
  place: Place
  spin: number
  squash: number
  born: number
  blink: number
  waveUntil: number
  fade: number
  hidden: boolean
}

interface Grain {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  total: number
  size: number
  tint: Tint
}

const STEP = 3 // pixels between drift heights
const MAX_RADIUS = 20 // a snowball's
const CRYSTALS = 3

const flakeRadius = (f: Flake) => 1.1 + 3.4 * f.depth
const flakeSpeed = (f: Flake) => 16 + 46 * f.depth
const flakeDrift = (f: Flake) => 3 + 4 * f.depth
/** The nearer two thirds land on the ledges; the farthest fall past them, behind. */
const settles = (f: Flake) => f.depth >= 0.3

/** How far below the ledge's top its edge is at x: zero along the straight part, dropping round the corners. */
function drop(drift: Drift, x: number): number {
  const r = drift.radius
  const fromEdge = Math.min(x, drift.width - x)
  if (r <= 0 || fromEdge >= r) return 0
  const d = r - Math.max(fromEdge, 0)
  return r - Math.sqrt(Math.max(0, r * r - d * d))
}

function heightAt(drift: Drift, x: number): number {
  const position = Math.min(Math.max(x / STEP, 0), drift.heights.length - 1)
  const i = Math.floor(position)
  const j = Math.min(i + 1, drift.heights.length - 1)
  const t = position - i
  return drift.heights[i] * (1 - t) + drift.heights[j] * t
}

/** The top of the ball, or of the snowman's hat. */
const bodyTop = (b: Body) => (b.kind === "snowman" ? b.y - b.radius - b.head * 2.7 : b.y - b.radius)

/** A small seeded generator, so the snow looks the same on every visit. */
function mulberry(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export class SnowEngine {
  /** The holiday visitors, standing on the same snow. */
  readonly cast: SnowCast
  /** The ledges on screen this frame, top to bottom. */
  ledges: Ledge[] = []
  now = 0
  width = 0
  height = 0
  /** Below the page's header: where its own content starts. */
  topInset = 56
  readonly hurry: boolean
  private readonly visitors: boolean

  private readonly rand: () => number
  private flakes: Flake[] = []
  private drifts = new Map<string, Drift>()
  private byId = new Map<string, Ledge>()
  private lastTops = new Map<string, number>()
  private spilledAt = new Map<string, number>()
  private bodies: Body[] = []
  private grains: Grain[] = []
  private nextId = 1
  private last: number | null = null
  private since: number | null = null
  private zoneList: Zone[] = []

  // The drag in progress.
  private heldId: number | null = null
  private holdDx = 0
  private holdDy = 0
  private pickedFrom: Place = { type: "free" }
  private pressing = false
  private pressedActor: number | null = null
  private pressBegan = 0
  private pressX = 0
  private pressY = 0
  private startedOnDrift = false
  private radiusStep = 0
  private mergeCandidate: number | null = null

  // The one-time hint.
  private hintLedge: string | null = null
  private hintStart: number | null = null

  // Drawn once, used every frame.
  private sprites: { dark: HTMLCanvasElement; light: HTMLCanvasElement } | null = null
  private crystalPaths: Path2D[] | null = null

  constructor(private readonly options: SnowOptions = {}) {
    this.rand = mulberry(options.seed ?? 2512)
    this.hurry = options.hurry ?? false
    this.visitors = options.visitors ?? true
    this.cast = new SnowCast(this)
  }

  // MARK: For the visitors

  random(): number {
    return this.rand()
  }

  buzz(kind: Buzz, strength = 0.6) {
    this.options.buzz?.(kind, strength)
  }

  hour(): number {
    return this.options.hour?.() ?? new Date().getHours()
  }

  /** The top of the snow on a ledge at x, or null off its ends (or if it isn't on screen). */
  snowTop(id: string, x: number): number | null {
    const ledge = this.byId.get(id)
    const drift = this.drifts.get(id)
    if (!ledge || !drift) return null
    const along = x - ledge.x
    if (along < 0 || along > ledge.width) return null
    return ledge.y + drop(drift, along) - heightAt(drift, along)
  }

  sprinkle(x: number, y: number, vx: number, vy: number, life: number, size: number, tint: Tint) {
    if (this.grains.length > 700) this.grains.splice(0, this.grains.length - 700)
    this.grains.push({ x, y, vx, vy, life, total: life, size, tint })
  }

  /** A groove in a ledge's snow (a penguin sliding through it). */
  dig(id: string, x: number, halfWidth: number, amount: number) {
    const ledge = this.byId.get(id)
    if (ledge) this.scoop(id, x - ledge.x, halfWidth, amount)
  }

  /** The tops of the hats of the snowmen standing on screen: somewhere for a robin to perch. */
  snowmanPerches(): { id: number; x: number; y: number }[] {
    const perches: { id: number; x: number; y: number }[] = []
    for (const body of this.bodies) {
      if (body.kind !== "snowman" || body.hidden || body.fade <= 0.9 || body.id === this.heldId || this.now - body.born <= 1) continue
      if (body.place.type === "resting") perches.push({ id: body.id, x: body.x, y: bodyTop(body) })
    }
    return perches
  }

  snowmanPerch(id: number): { x: number; y: number } | null {
    return this.snowmanPerches().find((p) => p.id === id) ?? null
  }

  // MARK: Each frame

  /** `time` in seconds; the ledges as they are on screen now. */
  step(time: number, width: number, height: number, ledges: Ledge[], topInset = 56) {
    if (width <= 0 || height <= 0) return
    // A phone's address bar sliding away changes the height a little: the same flakes carry on.
    if (this.flakes.length === 0 || Math.abs(width - this.width) > 1 || Math.abs(height - this.height) > 160) {
      this.width = width
      this.height = height
      this.makeFlakes()
    }
    this.width = width
    this.height = height
    this.topInset = topInset
    const dt = Math.min(Math.max(time - (this.last ?? time), 0), 1 / 15)
    this.last = time
    this.now = time
    this.since ??= time

    this.ledges = ledges.filter((l) => l.width > 60).sort((a, b) => a.y - b.y)
    this.byId = new Map(this.ledges.map((l) => [l.id, l]))
    for (const ledge of this.ledges) this.prepareDrift(ledge)

    for (const ledge of this.ledges) {
      if (ledge.fade <= 0.5) continue
      // Fine snow settles all the time; the flakes that land add the lumps.
      const drift = this.drifts.get(ledge.id)
      if (drift) {
        for (let i = 0; i < drift.heights.length; i++) drift.heights[i] = Math.min(Math.max(drift.limits[i], drift.heights[i]), drift.heights[i] + 0.09 * dt)
      }
      // A hard scroll throws a little snow off the ledge.
      const before = this.lastTops.get(ledge.id)
      if (before !== undefined && Math.abs(ledge.y - before) > 14 && (this.spilledAt.get(ledge.id) ?? -1) < this.now - 0.12) {
        this.spilledAt.set(ledge.id, this.now)
        this.spill(ledge)
      }
    }

    this.stepFlakes(dt)
    for (const ledge of this.ledges) this.settle(ledge.id)
    this.stepBodies(dt)
    if (this.visitors) this.cast.step(dt)
    this.stepGrains(dt)
    this.stepHint()

    this.lastTops = new Map(this.ledges.map((l) => [l.id, l.y]))
    // Drifts are kept for ledges that scrolled away, within reason.
    if (this.drifts.size > 80) {
      for (const id of [...this.drifts.keys()]) if (!this.byId.has(id)) this.drifts.delete(id)
    }
    this.zoneList = this.buildZones()
  }

  /** Something in hand, in the air or breaking up: worth drawing every frame instead of 30 a second. */
  get lively(): boolean {
    return this.heldId !== null || this.grains.length > 0 || this.bodies.some((b) => b.place.type === "free")
  }

  /** How many snowballs and snowmen there are (for tests). */
  get count(): { balls: number; snowmen: number; grains: number } {
    return {
      balls: this.bodies.filter((b) => b.kind === "ball").length,
      snowmen: this.bodies.filter((b) => b.kind === "snowman").length,
      grains: this.grains.length,
    }
  }

  /** The snow's average depth on a ledge (for tests). */
  depth(id: string): number {
    const drift = this.drifts.get(id)
    if (!drift || drift.heights.length === 0) return 0
    return drift.heights.reduce((a, h) => a + h, 0) / drift.heights.length
  }

  /** Where each snowball and snowman is (for tests). */
  bodyList(): { id: number; kind: "ball" | "snowman"; x: number; y: number; radius: number; resting: boolean }[] {
    return this.bodies.map((b) => ({ id: b.id, kind: b.kind, x: b.x, y: b.y, radius: b.radius, resting: b.place.type === "resting" }))
  }

  // MARK: Touch

  get zones(): Zone[] {
    return this.zoneList
  }

  /** The zone under a point: visitors first, then snowballs and snowmen, then the drifts. */
  hit(x: number, y: number): Zone | null {
    for (let i = this.zoneList.length - 1; i >= 0; i--) {
      const zone = this.zoneList[i]
      if (x < zone.x || x > zone.x + zone.width || y < zone.y || y > zone.y + zone.height) continue
      if (zone.round) {
        const r = zone.width / 2
        if (Math.hypot(x - (zone.x + r), y - (zone.y + zone.height / 2)) > r) continue
      }
      return zone
    }
    return null
  }

  /** A pointer down on a zone: a new snowball from the drift, the body itself, or a visitor (tapped on release). */
  press(zone: Zone, x: number, y: number) {
    if (this.pressing) return
    this.pressing = true
    this.pressBegan = this.now
    this.pressX = x
    this.pressY = y
    this.pressedActor = null
    this.heldId = null
    const target = zone.target
    if (target.type === "actor") {
      this.pressedActor = target.id
      return
    }
    if (target.type === "drift") {
      const ledge = this.byId.get(target.ledge)
      if (!ledge) return
      this.makeRoom()
      const area = this.scoop(ledge.id, x - ledge.x, 12, 3)
      const radius = Math.min(Math.max(7, Math.sqrt(area / Math.PI)), 10)
      this.bodies.push(this.newBody("ball", radius, x, y, { type: "held" }))
      this.heldId = this.nextId - 1
      this.holdDx = 0
      this.holdDy = 0
      this.pickedFrom = { type: "free" }
      this.startedOnDrift = true
      this.radiusStep = Math.floor(radius / 2)
      this.buzz("soft", 0.5)
    } else {
      const body = this.bodies.find((b) => b.id === target.id)
      if (!body) return
      this.heldId = body.id
      this.holdDx = body.x - x
      this.holdDy = body.y - y
      this.pickedFrom = body.place
      body.place = { type: "held" }
      body.vx = 0
      body.vy = 0
      this.startedOnDrift = false
      this.radiusStep = Math.floor(body.radius / 2)
      this.buzz("light", 0.5)
    }
    // Found it: the hint has done its job.
    if (this.hintStart !== null) this.hintStart = Math.min(this.hintStart, this.now - 3.6)
    this.options.markHintSeen?.()
  }

  /** The pointer moved: what's held follows, and a snowball rolled over the snow picks it up and grows. */
  drag(x: number, y: number) {
    const body = this.held()
    if (!body) return
    const tx = x + this.holdDx
    const ty = y + this.holdDy
    const dx = tx - body.x
    const moved = Math.hypot(dx, ty - body.y)
    body.spin += dx / Math.max(body.radius, 1)
    body.x = tx
    body.y = ty
    if (body.kind === "ball" && moved > 0.3) this.gather(body, moved)
    const grown = Math.floor(body.radius / 2)
    if (grown > this.radiusStep) {
      this.radiusStep = grown
      this.buzz("soft", 0.35 + body.radius / 40)
    }
    // Over another snowball: it glows, and a tick says "let go here".
    const near = body.kind === "ball" ? (this.mergeTarget(body)?.id ?? null) : null
    if (near !== this.mergeCandidate) {
      this.mergeCandidate = near
      if (near !== null) this.buzz("tick", 0.4)
    }
  }

  /**
   * The pointer lifted: a tap puffs the snow (or pokes the snowman, or a visitor); a snowball let go over
   * another becomes a snowman; anything else is thrown with the pointer's speed (pixels a second) and falls.
   */
  release(x: number, y: number, vx: number, vy: number) {
    if (!this.pressing) return
    const tapped = Math.hypot(x - this.pressX, y - this.pressY) < 8 && this.now - this.pressBegan < 0.45
    const actor = this.pressedActor
    const body = this.held()
    this.endPress()
    if (actor !== null) {
      if (Math.hypot(x - this.pressX, y - this.pressY) < 16 && this.now - this.pressBegan < 0.7) this.cast.poke(actor, x)
      return
    }
    if (!body) return

    if (tapped) {
      if (this.startedOnDrift) {
        // A tap on the snow: a puff, and the scoop goes back.
        const ledge = this.ledgeUnder(body.x, body.y)
        if (ledge) this.depositArea(ledge.id, body.x - ledge.x, Math.PI * body.radius * body.radius, 10)
        this.puff(body.x, body.y, 12, true)
        this.bodies = this.bodies.filter((b) => b.id !== body.id)
        this.buzz("light", 0.45)
      } else {
        // A poke: a wobble; a snowman blinks and waves.
        body.place = this.pickedFrom
        body.squash = 0.9
        if (body.kind === "snowman") {
          body.waveUntil = this.now + 1.4
          body.blink = -this.now
        } else {
          this.puff(body.x, body.y - body.radius, 4, true)
        }
        this.buzz("soft", 0.6)
      }
      return
    }

    if (body.kind === "ball") {
      const other = this.mergeTarget(body)
      if (other) {
        this.makeSnowman(body, other)
        return
      }
      const man = this.bodies.find((b) => b.kind === "snowman" && b.id !== body.id && this.overlaps(body, b))
      if (man) {
        // Thrown at a snowman: it bursts on him, and he wobbles.
        this.burst(body, true)
        this.bodies = this.bodies.filter((b) => b.id !== body.id)
        man.squash = 1
        this.buzz("rigid", 0.6)
        return
      }
    }
    body.place = { type: "free" }
    body.vx = Math.min(Math.max(vx, -2200), 2200)
    body.vy = Math.min(Math.max(vy, -2200), 2200)
  }

  /** The pointer was taken away (the tab hidden, the snow switched off): let go where it is. */
  cancel() {
    if (!this.pressing) return
    const body = this.held()
    this.pressedActor = null
    this.pressX = -9999 // never a tap
    this.release(body ? body.x - this.holdDx : 0, body ? body.y - this.holdDy : 0, 0, 0)
  }

  /** The phone shaken: all the snow on the ledges on screen, and what's built from it, falls off. */
  shake() {
    let emitted = 0
    for (const ledge of this.ledges) {
      if (ledge.fade <= 0.3) continue
      const drift = this.drifts.get(ledge.id)
      if (!drift) continue
      for (let i = 0; i < drift.heights.length; i++) {
        if (drift.heights[i] <= 0.8) continue
        if (i % 2 === 0 && emitted < 400) {
          const along = i * STEP
          this.sprinkle(ledge.x + along, ledge.y + drop(drift, along) - drift.heights[i], (this.rand() - 0.5) * 180, -40 - this.rand() * 140, 0.9 + this.rand() * 0.8, 0.8 + this.rand() * 1.6, "snow")
          emitted++
        }
        drift.heights[i] = 0
      }
    }
    let broke = false
    for (const body of this.bodies) {
      if (!body.hidden && body.id !== this.heldId && body.place.type === "resting") {
        this.burst(body, false)
        broke = true
      }
    }
    this.bodies = this.bodies.filter((b) => b.hidden || b.id === this.heldId || b.place.type !== "resting")
    this.cast.startle()
    if (emitted > 0 || broke) this.buzz("medium", 0.8)
  }

  private held(): Body | null {
    return this.heldId === null ? null : (this.bodies.find((b) => b.id === this.heldId) ?? null)
  }

  private endPress() {
    this.pressing = false
    this.heldId = null
    this.pressedActor = null
    this.mergeCandidate = null
  }

  private newBody(kind: "ball" | "snowman", radius: number, x: number, y: number, place: Place): Body {
    const body: Body = { id: this.nextId, kind, radius, head: 0, x, y, vx: 0, vy: 0, place, spin: 0, squash: 0, born: this.now, blink: this.rand() * 4, waveUntil: 0, fade: 1, hidden: false }
    this.nextId++
    return body
  }

  /** The ball rolls over a drift it touches, taking snow from under it. */
  private gather(body: Body, moved: number) {
    for (const ledge of this.ledges) {
      if (ledge.fade <= 0.5) continue
      const x = body.x - ledge.x
      const drift = this.drifts.get(ledge.id)
      if (x <= 0 || x >= ledge.width || !drift) continue
      const surface = ledge.y + drop(drift, x) - heightAt(drift, x)
      const gap = body.y + body.radius - surface
      if (gap <= -8 || gap >= body.radius * 2 + 30) continue
      const area = this.scoop(ledge.id, x, body.radius * 0.9, Math.min(2, moved / 4))
      body.radius = Math.min(MAX_RADIUS, Math.sqrt(body.radius * body.radius + (area * 2.6) / Math.PI))
      return
    }
  }

  private mergeTarget(body: Body): Body | null {
    return this.bodies.find((b) => b.id !== body.id && b.kind === "ball" && !b.hidden && this.overlaps(body, b, 1.15)) ?? null
  }

  private overlaps(a: Body, b: Body, slack = 1): boolean {
    if (b.kind === "snowman") {
      // Anywhere on him: base, head or hat.
      return Math.abs(a.x - b.x) < a.radius + b.radius && a.y + a.radius > bodyTop(b) && a.y - a.radius < b.y + b.radius
    }
    return Math.hypot(a.x - b.x, a.y - b.y) < (a.radius + b.radius) * slack
  }

  private makeSnowman(held: Body, other: Body) {
    const base = Math.max(held.radius, other.radius, 12)
    const head = Math.min(Math.max(Math.min(held.radius, other.radius), base * 0.6), base * 0.8)
    const bottom = other.y + other.radius
    const man = this.newBody("snowman", base, other.x, bottom - base, other.place.type === "held" ? { type: "free" } : other.place)
    man.head = head
    man.waveUntil = this.now + 1.8
    this.bodies = this.bodies.filter((b) => b.id !== held.id && b.id !== other.id)
    this.bodies.push(man)
    // A little sparkle as he appears.
    for (let k = 0; k < 18; k++) {
      const angle = this.rand() * Math.PI * 2
      const speed = 60 + this.rand() * 140
      this.sprinkle(man.x, man.y - base - head, Math.cos(angle) * speed, Math.sin(angle) * speed - 40, 0.6 + this.rand() * 0.5, 1 + this.rand() * 1.4, this.rand() < 0.6 ? "sparkle" : "snow")
    }
    this.buzz("success", 1)
  }

  /** At most ten snowballs and snowmen: the oldest one not in hand breaks up for a new one. */
  private makeRoom() {
    if (this.bodies.length < 10) return
    const oldest = this.bodies.find((b) => b.id !== this.heldId)
    if (!oldest) return
    this.burst(oldest, false)
    this.bodies = this.bodies.filter((b) => b.id !== oldest.id)
  }

  // MARK: Snowballs and snowmen

  private stepBodies(dt: number) {
    const gone = new Set<number>()
    for (const body of this.bodies) {
      body.squash = Math.max(0, body.squash - dt * 3.5)
      if (body.place.type === "held") {
        body.hidden = false
        body.fade = 1
      } else if (body.place.type === "resting") {
        // Sitting in the snow on a ledge, moving with it; hidden while the ledge is off screen.
        const ledge = this.byId.get(body.place.ledge)
        const drift = this.drifts.get(body.place.ledge)
        if (!ledge || !drift) {
          body.hidden = true
          continue
        }
        const along = Math.min(Math.max(body.place.along, body.radius * 0.7), ledge.width - body.radius * 0.7)
        const surface = ledge.y + drop(drift, along) - heightAt(drift, along) * 0.5
        body.x = ledge.x + along
        body.y = surface - body.radius * 0.94
        body.fade = ledge.fade
        body.hidden = ledge.fade < 0.02
      } else {
        body.hidden = false
        body.fade = 1
        const before = body.y + body.radius
        body.vy += 1700 * dt
        body.vx *= Math.max(0, 1 - 0.5 * dt)
        body.x += body.vx * dt
        body.y += body.vy * dt
        body.spin += (body.vx * dt) / Math.max(body.radius, 1)
        // The sides of the page bounce it back.
        if (body.x < body.radius) {
          body.x = body.radius
          body.vx = Math.abs(body.vx) * 0.4
        } else if (body.x > this.width - body.radius) {
          body.x = this.width - body.radius
          body.vx = -Math.abs(body.vx) * 0.4
        }
        const after = body.y + body.radius
        const ledge = body.vy > 0 ? this.surfaceHit(body.x, before, after, body.radius * 0.4) : null
        if (ledge) {
          const impact = body.vy
          const along = body.x - ledge.x
          if (impact > (body.kind === "ball" ? 1250 : 950)) {
            // Too hard: it bursts, and its snow joins the drift.
            this.burst(body, true)
            this.depositArea(ledge.id, along, Math.PI * body.radius * body.radius * 0.6, body.radius * 1.6)
            gone.add(body.id)
            this.buzz("rigid", Math.min(1, impact / 1800))
          } else {
            body.place = { type: "resting", ledge: ledge.id, along }
            body.vx = 0
            body.vy = 0
            body.squash = Math.min(1, impact / 700)
            if (impact > 150) {
              this.puff(body.x, after, Math.floor(Math.min(8, impact / 120)), true)
              this.buzz("soft", Math.min(1, 0.25 + impact / 1200))
            }
          }
        } else if (body.y - body.radius > this.height + 10) {
          // Off the ledges and past the bottom of the page: it breaks up and falls away.
          this.burst(body, true)
          gone.add(body.id)
          this.buzz("light", 0.4)
        }
      }
    }
    if (gone.size > 0) this.bodies = this.bodies.filter((b) => !gone.has(b.id))
  }

  /** The first ledge whose snow the falling body reached this frame (or was just inside when let go). */
  private surfaceHit(x: number, before: number, after: number, inset: number): Ledge | null {
    for (const ledge of this.ledges) {
      if (ledge.fade <= 0.5) continue
      const along = x - ledge.x
      const drift = this.drifts.get(ledge.id)
      if (along <= inset || along >= ledge.width - inset || !drift) continue
      const surface = ledge.y + drop(drift, along) - heightAt(drift, along) * 0.5
      if (after >= surface && before <= surface + 24) return ledge
    }
    return null
  }

  private ledgeUnder(x: number, y: number): Ledge | null {
    return this.ledges.find((l) => x >= l.x && x <= l.x + l.width && Math.abs(y - l.y) < 40) ?? null
  }

  // MARK: Powder

  private puff(x: number, y: number, count: number, upward: boolean) {
    for (let k = 0; k < count; k++) {
      const up = upward ? -(40 + this.rand() * 110) : 20 + this.rand() * 60
      this.sprinkle(x, y, (this.rand() - 0.5) * 120, up, 0.45 + this.rand() * 0.45, 0.8 + this.rand() * 1.2, "snow")
    }
  }

  /** A snowball or snowman breaking up: powder, and for a snowman his coal, carrot and scarf. */
  private burst(body: Body, upward: boolean) {
    const cy = body.y - (body.kind === "snowman" ? body.radius * 0.6 : 0)
    const count = Math.floor(Math.min(70, body.radius * 3)) + (body.kind === "snowman" ? 30 : 0)
    for (let k = 0; k < count; k++) {
      const angle = upward ? -Math.PI * this.rand() : this.rand() * Math.PI * 2
      const speed = 60 + this.rand() * (upward ? 260 : 160)
      this.sprinkle(body.x + (this.rand() - 0.5) * body.radius, cy + (this.rand() - 0.5) * body.radius, Math.cos(angle) * speed, Math.sin(angle) * speed + (upward ? 0 : 60), 0.8 + this.rand() * 0.9, 0.8 + this.rand() * 2.2, "snow")
    }
    if (body.kind !== "snowman") return
    const bits: [Tint, number, number][] = [
      ["carrot", 1, 3.2],
      ["coal", 7, 1.8],
      ["scarf", 5, 2.2],
    ]
    for (const [tint, n, size] of bits) {
      for (let k = 0; k < n; k++) this.sprinkle(body.x, cy - body.head, (this.rand() - 0.5) * 220, -60 - this.rand() * 160, 1.2 + this.rand() * 0.6, size, tint)
    }
  }

  /** A hard scroll: a little snow flies off the top of the ledge. */
  private spill(ledge: Ledge) {
    const drift = this.drifts.get(ledge.id)
    if (!drift) return
    for (let i = 0; i < drift.heights.length; i += 2) {
      if (drift.heights[i] <= 1.5) continue
      drift.heights[i] *= 0.9
      if (i + 1 < drift.heights.length) drift.heights[i + 1] *= 0.9
      if (this.rand() < 0.35) {
        const along = i * STEP
        this.sprinkle(ledge.x + along, ledge.y + drop(drift, along) - drift.heights[i], (this.rand() - 0.5) * 80, -30 + this.rand() * 90, 0.8 + this.rand() * 0.6, 0.8 + this.rand() * 1.4, "snow")
      }
    }
  }

  private stepGrains(dt: number) {
    if (this.grains.length === 0) return
    for (const grain of this.grains) {
      grain.life -= dt
      const gravity = grain.tint === "sparkle" ? 120 : grain.tint === "heart" ? -70 : grain.tint === "red" || grain.tint === "green" || grain.tint === "gold" || grain.tint === "blue" ? 520 : 900
      grain.vy += gravity * dt
      grain.vx *= Math.max(0, 1 - 1.8 * dt)
      grain.x += grain.vx * dt
      grain.y += grain.vy * dt
    }
    const bottom = this.height + 20
    this.grains = this.grains.filter((g) => g.life > 0 && g.y <= bottom)
  }

  // MARK: Hint

  /** Once ever: when a ledge has a good drift on it, "Drag the snow" for a few seconds. */
  private stepHint() {
    if (this.hintStart !== null || this.since === null || this.now - this.since <= 6) return
    if (this.options.hintSeen?.() ?? true) return
    const ready = this.ledges.filter((l) => l.kind !== "sill" && l.fade > 0.9 && this.depth(l.id) > 3)
    const ledge = ready.find((l) => l.kind === "perch") ?? ready[0]
    if (!ledge) return
    this.hintLedge = ledge.id
    this.hintStart = this.now
    this.options.markHintSeen?.()
  }

  // MARK: Flakes

  private stepFlakes(dt: number) {
    const across = this.width + 24
    // Gusts that come and go, sometimes back the other way; near flakes feel them most.
    const wind = 9 * Math.sin(this.now * 0.11) + 5 * Math.sin(this.now * 0.37 + 1.3) + 2.5 * Math.sin(this.now * 1.1 + 0.4)
    for (const flake of this.flakes) {
      const r = flakeRadius(flake)
      const before = flake.y + r * 0.6
      // A flake flutters: it slows and quickens a little as it tips.
      const flutter = 1 + 0.18 * Math.sin(this.now * (0.8 + flake.swaySpeed) + flake.phase * 1.7)
      flake.y += flakeSpeed(flake) * flutter * dt
      let x = (flake.x + (flakeDrift(flake) + wind * (0.4 + flake.depth)) * dt) % across
      if (x < 0) x += across
      flake.x = x
      flake.drawnX = flake.x - 12 + flake.sway * Math.sin(this.now * flake.swaySpeed + flake.phase) + flake.sway * 0.35 * Math.sin(this.now * flake.swaySpeed * 2.7 + flake.phase * 1.9)
      flake.rotation += flake.spin * dt
      const after = flake.y + r * 0.6
      const ledge = settles(flake) ? this.landing(flake, before, after) : null
      if (ledge) {
        this.deposit(ledge, flake.drawnX - ledge.x, flake.depth)
        this.respawn(flake)
      } else if (flake.y > this.height + 12) {
        this.respawn(flake)
      }
    }
  }

  private makeFlakes() {
    const count = Math.min(140, Math.max(24, Math.floor((this.width * this.height) / 6000)))
    this.flakes = Array.from({ length: count }, () => {
      const depth = Math.pow(this.rand(), 1.6) // mostly far, a few near
      return {
        x: this.rand() * (this.width + 24),
        y: this.rand() * (this.height + 24) - 12,
        depth,
        sway: 6 + 16 * this.rand(),
        swaySpeed: 0.3 + 0.6 * this.rand(),
        phase: this.rand() * Math.PI * 2,
        opacity: 0.45 + 0.45 * this.rand(),
        crystal: -1,
        rotation: this.rand() * Math.PI,
        spin: (this.rand() - 0.5) * 1.6,
        drawnX: 0,
      }
    })
    // About one in five of the middle and near flakes is an ice crystal.
    for (const flake of this.flakes) {
      if (flake.depth > 0.33 && this.rand() < 0.22) flake.crystal = Math.floor(this.rand() * CRYSTALS) % CRYSTALS
    }
  }

  private respawn(flake: Flake) {
    flake.y = -12 - this.rand() * 60
    flake.x = this.rand() * (this.width + 24)
  }

  // MARK: Drifts

  /** The first ledge the flake reached this frame, if any: it crossed the top of the snow there. */
  private landing(flake: Flake, before: number, after: number): Ledge | null {
    for (const ledge of this.ledges) {
      if (ledge.fade <= 0.5) continue
      // A ledge moving fast (a scroll) doesn't scoop up the flakes it passes.
      const last = this.lastTops.get(ledge.id)
      if (last !== undefined && Math.abs(last - ledge.y) > 4) continue
      const x = flake.drawnX - ledge.x
      const drift = this.drifts.get(ledge.id)
      if (x <= 0 || x >= ledge.width || !drift) continue
      const surface = ledge.y + drop(drift, x) - heightAt(drift, x)
      if (before < surface && after >= surface) return ledge
    }
    return null
  }

  private prepareDrift(ledge: Ledge) {
    const old = this.drifts.get(ledge.id)
    if (old && Math.abs(old.width - ledge.width) < 1) {
      old.radius = ledge.radius
      return
    }
    const count = Math.max(2, Math.floor(ledge.width / STEP) + 1)
    const seed = old?.seed ?? this.rand() * 100
    // Thinner where the corner curves away (snow slides off a slope), none at the very side.
    const edge = Math.max(12, ledge.radius * 0.9)
    const limits = Array.from({ length: count }, (_, i) => {
      const x = i * STEP
      const mounds = 0.6 * Math.sin(x * 0.045 + seed) + 0.4 * Math.sin(x * 0.13 + seed * 1.7)
      const t = Math.min(1, Math.max(0, Math.min(x, ledge.width - x) / edge))
      return (7 + 2.5 * mounds) * (t * t * (3 - 2 * t))
    })
    // A ledge already on screen keeps what it had (resampled); a new one starts with a dusting.
    const heights = limits.map((limit, i) => (old ? Math.min(limit, heightAt(old, (i * STEP * old.width) / Math.max(ledge.width, 1))) : limit * 0.22))
    this.drifts.set(ledge.id, { heights, limits, width: ledge.width, radius: ledge.radius, seed })
  }

  private deposit(ledge: Ledge, x: number, depth: number) {
    const drift = this.drifts.get(ledge.id)
    if (!drift) return
    const center = x / STEP
    const spread = 3.5 + 2 * depth
    const amount = 0.55 + 0.5 * depth
    const from = Math.max(0, Math.floor(center - spread * 3))
    const to = Math.min(drift.heights.length - 1, Math.floor(center + spread * 3))
    for (let i = from; i <= to; i++) {
      const d = (i - center) / spread
      drift.heights[i] = Math.min(Math.max(drift.limits[i], drift.heights[i]), drift.heights[i] + amount * Math.exp((-d * d) / 2))
    }
  }

  /** Snow added back to a drift (a burst snowball, a tap's scoop), spread around x. */
  private depositArea(id: string, x: number, area: number, halfWidth: number) {
    const drift = this.drifts.get(id)
    if (!drift) return
    const from = Math.max(0, Math.floor((x - halfWidth) / STEP))
    const to = Math.min(drift.heights.length - 1, Math.floor((x + halfWidth) / STEP))
    if (from > to) return
    const each = area / ((to - from + 1) * STEP)
    for (let i = from; i <= to; i++) {
      const fall = 1 - Math.abs(i * STEP - x) / Math.max(halfWidth, 1)
      drift.heights[i] = Math.min(drift.limits[i] * 1.2, drift.heights[i] + each * (0.5 + fall))
    }
  }

  /** Takes snow from a drift around x (at most `amount` deep at the middle); returns the area taken. */
  private scoop(id: string, x: number, halfWidth: number, amount: number): number {
    const drift = this.drifts.get(id)
    if (!drift || halfWidth <= 0) return 0
    const from = Math.max(0, Math.floor((x - halfWidth) / STEP))
    const to = Math.min(drift.heights.length - 1, Math.floor((x + halfWidth) / STEP))
    let taken = 0
    for (let i = from; i <= to; i++) {
      const weight = Math.max(0, 1 - Math.abs(i * STEP - x) / halfWidth)
      const take = Math.min(drift.heights[i], amount * weight)
      drift.heights[i] -= take
      taken += take * STEP
    }
    return taken
  }

  /** Steep steps slide down a little, so the drift stays soft and rounded. */
  private settle(id: string) {
    const drift = this.drifts.get(id)
    if (!drift) return
    for (let i = 0; i < drift.heights.length - 1; i++) {
      const difference = drift.heights[i] - drift.heights[i + 1]
      if (Math.abs(difference) <= 0.5) continue
      const move = (Math.abs(difference) - 0.5) * 0.3 * (difference > 0 ? 1 : -1)
      drift.heights[i] -= move
      drift.heights[i + 1] = Math.min(drift.limits[i + 1] * 1.2, drift.heights[i + 1] + move)
    }
  }

  // MARK: Zones

  private buildZones(): Zone[] {
    const zones: Zone[] = []
    for (const ledge of this.ledges) {
      if (ledge.fade <= 0.7) continue
      const drift = this.drifts.get(ledge.id)
      if (!drift) continue
      const deepest = Math.max(...drift.heights)
      if (deepest <= 1.5) continue
      zones.push({ id: `drift-${ledge.id}`, target: { type: "drift", ledge: ledge.id }, x: ledge.x + 10, y: ledge.y - deepest - 12, width: ledge.width - 20, height: deepest + 18, round: false })
    }
    for (const body of this.bodies) {
      if (body.hidden || body.fade <= 0.7) continue
      const top = bodyTop(body) - 6
      const reach = body.radius + 8
      zones.push({ id: `body-${body.id}`, target: { type: "body", id: body.id }, x: body.x - reach, y: top, width: reach * 2, height: body.y + body.radius + 6 - top, round: body.kind === "ball" })
    }
    if (this.visitors) zones.push(...this.cast.zones())
    return zones
  }

  // MARK: Drawing

  draw(c: Ctx, dark: boolean, font = "600 12px system-ui, sans-serif") {
    const color = dark ? "255,255,255" : "140,163,199"
    this.sprites ??= { dark: softFlake("255,255,255"), light: softFlake("140,163,199") }
    const sprite = dark ? this.sprites.dark : this.sprites.light

    // Behind everything: the far flakes, small and dim.
    c.fillStyle = `rgb(${color})`
    for (const flake of this.flakes) {
      if (settles(flake)) continue
      c.globalAlpha = flake.opacity * (dark ? 0.6 : 0.5)
      c.beginPath()
      c.arc(flake.drawnX, flake.y, flakeRadius(flake), 0, Math.PI * 2)
      c.fill()
    }
    c.globalAlpha = 1

    for (const ledge of this.ledges) {
      const drift = this.drifts.get(ledge.id)
      if (drift && ledge.fade > 0) this.drawDrift(c, drift, ledge, dark)
    }
    // The one in hand last, over the others.
    for (const body of this.bodies) if (!body.hidden && body.id !== this.heldId) this.drawBody(c, body, dark)
    const inHand = this.held()
    if (inHand) this.drawBody(c, inHand, dark)
    if (this.visitors) this.cast.draw(c, dark, font)
    this.drawGrains(c, dark)
    this.drawHint(c, dark, font)

    // In front: the flakes that land (soft, the nearest large and out of focus), and the ice crystals.
    for (const flake of this.flakes) {
      if (!settles(flake) || flake.crystal >= 0) continue
      const near = flake.depth >= 0.55
      const size = flakeRadius(flake) * (near ? 3.6 : 2.6)
      c.globalAlpha = flake.opacity * (near ? (dark ? 0.8 : 0.65) : dark ? 0.9 : 0.75)
      c.drawImage(sprite, flake.drawnX - size / 2, flake.y - size / 2, size, size)
    }
    c.globalAlpha = 1
    this.crystalPaths ??= crystalShapes()
    for (const flake of this.flakes) {
      if (flake.crystal < 0) continue
      // A crystal twinkles, and glints when a face catches the light.
      const facing = Math.pow(Math.max(0, Math.sin(flake.rotation * 3 + flake.phase)), 8)
      const twinkle = 0.8 + 0.2 * Math.sin(this.now * 2.6 + flake.phase * 3)
      const size = Math.max(3.4, flakeRadius(flake) * 1.55)
      c.save()
      c.globalAlpha = Math.min(1, (dark ? 0.95 : 0.85) * twinkle + facing * 0.4)
      c.translate(flake.drawnX, flake.y)
      c.rotate(flake.rotation)
      c.scale(size, size)
      c.strokeStyle = `rgb(${color})`
      c.lineWidth = Math.max(0.55, flakeRadius(flake) * 0.17) / size
      c.lineCap = "round"
      c.lineJoin = "round"
      c.shadowColor = `rgba(${color},0.9)`
      c.shadowBlur = 3
      c.stroke(this.crystalPaths[flake.crystal % this.crystalPaths.length])
      c.restore()
    }
  }

  private drawDrift(c: Ctx, drift: Drift, ledge: Ledge, dark: boolean) {
    // Along the ledge's edge (straight, then round the corners), just over its border.
    const n = drift.heights.length
    const xs: number[] = []
    const edge: number[] = []
    const top: number[] = []
    for (let i = 0; i < n; i++) {
      const along = Math.min(i * STEP, ledge.width)
      // Each height averaged with its neighbours, for a soft crest.
      const soft = (drift.heights[Math.max(i - 1, 0)] + 2 * drift.heights[i] + drift.heights[Math.min(i + 1, n - 1)]) / 4
      xs.push(ledge.x + along)
      edge.push(ledge.y + drop(drift, along) + 0.5)
      top.push(ledge.y + drop(drift, along) - soft)
    }
    const crest = () => {
      c.moveTo(xs[0], top[0])
      for (let i = 1; i < n; i++) c.quadraticCurveTo(xs[i - 1], top[i - 1], (xs[i - 1] + xs[i]) / 2, (top[i - 1] + top[i]) / 2)
      c.lineTo(xs[n - 1], top[n - 1])
    }
    const deepest = Math.max(...drift.limits, 8)
    c.save()
    c.globalAlpha = ledge.fade
    c.beginPath()
    crest()
    for (let i = n - 1; i >= 0; i--) c.lineTo(xs[i], edge[i])
    c.closePath()
    const fill = c.createLinearGradient(0, ledge.y - deepest, 0, ledge.y)
    fill.addColorStop(0, "#ffffff")
    fill.addColorStop(0.5, "#ffffff")
    fill.addColorStop(1, dark ? rgb(0.8, 0.85, 0.93) : rgb(0.84, 0.89, 0.97))
    // A soft shadow lifts it off the ledge (on a light page, white on a pale card would vanish without it).
    c.shadowColor = dark ? "rgba(0,0,0,0.35)" : "rgba(0,0,0,0.16)"
    c.shadowBlur = 3
    c.shadowOffsetY = 0.8
    c.fillStyle = fill
    c.fill()
    c.shadowColor = "transparent"
    if (!dark) {
      c.beginPath()
      crest()
      c.strokeStyle = rgb(0.7, 0.77, 0.88, 0.8)
      c.lineWidth = 0.6
      c.stroke()
    }
    // Frost: a few glints along the crest, each catching the light for a moment, then another.
    const glint = dark ? "255,255,255" : "140,178,250"
    for (let k = 0; k < 4; k++) {
      const cycle = 1.6 + k * 0.37
      const slot = Math.floor((this.now + k * 0.53) / cycle)
      const life = (this.now + k * 0.53) / cycle - slot
      const pick = Math.abs(Math.sin(slot * 12.9898 + drift.seed * 78.233 + k * 4.1))
      const i = Math.min(n - 1, Math.max(0, Math.floor(pick * n)))
      if (ledge.y + drop(drift, Math.min(i * STEP, ledge.width)) - top[i] <= 2.5) continue
      const shine = Math.pow(Math.sin(life * Math.PI), 3)
      const arm = 2.2 + 2.2 * shine
      const x = xs[i]
      const y = top[i] + 1.2
      line(c, [[x - arm, y], [x + arm, y]], `rgba(${glint},${0.9 * shine})`, 0.8)
      line(c, [[x, y - arm], [x, y + arm]], `rgba(${glint},${0.9 * shine})`, 0.8)
      oval(c, x, y, 2, 2, `rgba(${glint},${shine})`)
    }
    c.restore()
  }

  private drawBody(c: Ctx, body: Body, dark: boolean) {
    const pop = body.kind === "snowman" ? popIn(this.now - body.born) : 1
    const r = body.radius
    c.save()
    c.globalAlpha = body.fade
    // Scaled about the bottom of the ball, so a landing squashes it into the snow.
    c.translate(body.x, body.y + r)
    c.scale((1 + 0.12 * body.squash) * pop, (1 - 0.16 * body.squash) * pop)
    if (body.id === this.mergeCandidate) {
      const pulse = 0.55 + 0.3 * Math.sin(this.now * 10)
      ovalLine(c, 0, -r, 2 * r + 10, 2 * r + 10, dark ? `rgba(255,255,255,${pulse})` : rgb(0.7, 0.77, 0.88, pulse), 2)
    }
    if (body.kind === "snowman") this.drawSnowman(c, body, dark)
    else drawBall(c, 0, -r, r, body.spin, true, dark)
    c.restore()
  }

  /** Base ball with buttons and twig arms, a red scarf, the head with coal eyes, a carrot and a smile, and a top hat. */
  private drawSnowman(c: Ctx, body: Body, dark: boolean) {
    const r = body.radius
    const h = body.head
    const waving = this.now < body.waveUntil
    const headY = -2 * r - h * 0.8
    const twig = rgb(0.45, 0.3, 0.18)
    const coal = rgb(0.11, 0.11, 0.13)
    const scarf = rgb(0.86, 0.2, 0.22)

    // Arms first, behind the base. The right one waves.
    for (const side of [-1, 1]) {
      const lift = side > 0 && waving ? Math.sin(this.now * 16) * r * 0.35 : 0
      const fromX = side * r * 0.75
      const fromY = -r * 1.45
      const toX = side * r * 1.6
      const toY = -r * 2.05 - lift
      const forkX = fromX + (toX - fromX) * 0.68
      const forkY = fromY + (toY - fromY) * 0.68
      line(c, [[fromX, fromY], [toX, toY]], twig, Math.max(1.4, r * 0.09))
      line(c, [[forkX, forkY], [forkX + side * r * 0.12, forkY - r * 0.32]], twig, Math.max(1.4, r * 0.09))
    }
    drawBall(c, 0, -r, r, 0, false, dark)
    for (const y of [-1.4, -1, -0.6]) oval(c, 0, r * y, Math.max(2, r * 0.15), Math.max(2, r * 0.15), coal)
    drawBall(c, 0, headY, h, 0, false, dark)

    // Scarf: a band at the neck and a tail.
    const neck = -2 * r + h * 0.05
    c.beginPath()
    c.ellipse(0, neck - h * 0.03, h * 0.95, h * 0.17, 0, 0, Math.PI * 2)
    c.fillStyle = scarf
    c.fill()
    poly(c, [[h * 0.35, neck], [h * 0.7, neck], [h * 0.8, neck + h * 0.85], [h * 0.45, neck + h * 0.8]], scarf)

    // Face: rosy cheeks, coal eyes (that blink), a carrot nose and a smile of coal.
    for (const side of [-1, 1]) oval(c, side * h * 0.55, headY + h * 0.22, h * 0.26, h * 0.2, "rgba(255,140,153,0.35)")
    const blinking = (this.now + body.blink) % 3.8 < 0.13 && (this.now + body.blink) % 3.8 >= 0
    const eye = h * 0.1
    for (const side of [-1, 1]) oval(c, side * h * 0.32, headY - h * 0.2, eye * 2, blinking ? eye * 0.35 : eye * 2, coal)
    poly(c, [[h * 0.02, headY - h * 0.11], [h * 0.8, headY + h * 0.02], [h * 0.02, headY + h * 0.09]], rgb(0.98, 0.55, 0.15))
    for (let k = 0; k < 5; k++) {
      const angle = Math.PI * (0.2 + 0.15 * k)
      const s = Math.max(0.7, h * 0.05)
      oval(c, Math.cos(angle) * h * 0.42, headY + h * 0.2 + Math.sin(angle) * h * 0.2, s * 2, s * 2, coal)
    }

    // Top hat, with a red band; a faint rim so it shows on a dark page.
    const brimY = headY - h * 0.78
    const rim = dark ? "rgba(255,255,255,0.25)" : null
    c.fillStyle = coal
    c.fillRect(-h * 0.6, brimY - h, h * 1.2, h * 0.95)
    if (rim) {
      c.strokeStyle = rim
      c.lineWidth = 0.6
      c.strokeRect(-h * 0.6, brimY - h, h * 1.2, h * 0.95)
    }
    c.fillStyle = scarf
    c.fillRect(-h * 0.6, brimY - h * 0.29, h * 1.2, h * 0.16)
    c.fillStyle = coal
    c.fillRect(-h * 0.95, brimY - h * 0.1, h * 1.9, h * 0.2)
    if (rim) {
      c.strokeStyle = rim
      c.strokeRect(-h * 0.95, brimY - h * 0.1, h * 1.9, h * 0.2)
    }
  }

  private drawGrains(c: Ctx, dark: boolean) {
    for (const grain of this.grains) {
      const alpha = Math.min(1, (grain.life / grain.total) * 1.6)
      const s = grain.size
      const color =
        grain.tint === "snow" ? (dark ? "255,255,255" : "184,204,235")
        : grain.tint === "sparkle" ? "255,230,140"
        : grain.tint === "carrot" ? "250,140,38"
        : grain.tint === "coal" ? "28,28,33"
        : grain.tint === "heart" ? "255,107,140"
        : grain.tint === "green" ? "41,173,102"
        : grain.tint === "gold" ? "247,199,77"
        : grain.tint === "blue" ? "77,148,250"
        : "219,51,56"
      if (grain.tint === "heart") {
        heart(c, grain.x, grain.y, s, `rgba(${color},${alpha})`)
      } else if (grain.tint === "red" || grain.tint === "green" || grain.tint === "gold" || grain.tint === "blue") {
        // Confetti: little slips of paper, turning as they fall.
        c.save()
        c.translate(grain.x, grain.y)
        c.rotate(grain.life * 9 + s * 7)
        c.fillStyle = `rgba(${color},${alpha})`
        c.fillRect(-s, -s * 0.55, s * 2, s * 1.1)
        c.restore()
      } else {
        oval(c, grain.x, grain.y, s * 2, s * 2, `rgba(${color},${alpha})`)
      }
    }
  }

  private drawHint(c: Ctx, dark: boolean, font: string) {
    if (this.hintStart === null || this.hintLedge === null) return
    const ledge = this.byId.get(this.hintLedge)
    const age = this.now - this.hintStart
    if (!ledge || age >= 4.5) return
    const alpha = Math.min(1, age / 0.4) * Math.min(1, (4.5 - age) / 0.5) * ledge.fade
    // Just above the snow, but never up over the page's header.
    const y = Math.max(ledge.y - 34, this.topInset + 15) + Math.sin(age * 4) * 2
    pill(c, "Drag the snow into a snowball", ledge.x + ledge.width / 2, y, dark, alpha, font, this.width)
  }
}

/** A snowball: white, shaded round the edge, with a few flecks that turn as it rolls. */
function drawBall(c: Ctx, cx: number, cy: number, r: number, spin: number, flecks: boolean, dark: boolean) {
  const shade = dark ? rgb(0.76, 0.82, 0.92) : rgb(0.8, 0.86, 0.95)
  const fill = c.createRadialGradient(cx - r * 0.35, cy - r * 0.4, 0, cx - r * 0.35, cy - r * 0.4, r * 1.6)
  fill.addColorStop(0, "#ffffff")
  fill.addColorStop(0.5, "#ffffff")
  fill.addColorStop(1, shade)
  c.save()
  c.shadowColor = dark ? "rgba(0,0,0,0.4)" : "rgba(0,0,0,0.18)"
  c.shadowBlur = 4
  c.shadowOffsetY = 1.2
  c.beginPath()
  c.arc(cx, cy, r, 0, Math.PI * 2)
  c.fillStyle = fill
  c.fill()
  c.restore()
  if (flecks) {
    for (let k = 0; k < 3; k++) {
      const angle = spin + k * 2.1
      const s = Math.max(0.8, r * 0.07)
      oval(c, cx + Math.cos(angle) * r * 0.55, cy + Math.sin(angle) * r * 0.5, s * 2, s * 2, shade)
    }
  }
  if (!dark) ovalLine(c, cx, cy, r * 2, r * 2, rgb(0.7, 0.77, 0.88, 0.7), 0.6)
}

/** 0 to 1 with a little overshoot: the snowman pops into place. */
function popIn(t: number): number {
  const x = Math.min(Math.max(t / 0.45, 0), 1)
  const c1 = 1.70158
  const c3 = c1 + 1
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2)
}

/** A soft round flake, drawn once per colour and scaled (canvas blur isn't in every browser). */
function softFlake(color: string): HTMLCanvasElement {
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 32
  const g = canvas.getContext("2d")
  if (!g) return canvas
  const gradient = g.createRadialGradient(16, 16, 0, 16, 16, 16)
  gradient.addColorStop(0, `rgba(${color},1)`)
  gradient.addColorStop(0.4, `rgba(${color},0.85)`)
  gradient.addColorStop(1, `rgba(${color},0)`)
  g.fillStyle = gradient
  g.fillRect(0, 0, 32, 32)
  return canvas
}

/** Ice-crystal shapes, a unit across from the middle: a branched star, a fern, and a plate with arms. */
function crystalShapes(): Path2D[] {
  const point = (angle: number, length: number): [number, number] => [Math.cos(angle) * length, Math.sin(angle) * length]
  const branch = (path: Path2D, angle: number, along: number, length: number) => {
    const [rx, ry] = point(angle, along)
    for (const side of [-1, 1]) {
      const [tx, ty] = point(angle + (side * Math.PI) / 3, length)
      path.moveTo(rx, ry)
      path.lineTo(rx + tx, ry + ty)
    }
  }
  const arms = (build: (path: Path2D, angle: number) => void) => {
    const path = new Path2D()
    for (let k = 0; k < 6; k++) build(path, (k * Math.PI) / 3)
    return path
  }
  const star = arms((path, angle) => {
    path.moveTo(0, 0)
    path.lineTo(...point(angle, 1))
    branch(path, angle, 0.45, 0.26)
    branch(path, angle, 0.72, 0.17)
  })
  const fern = arms((path, angle) => {
    path.moveTo(0, 0)
    path.lineTo(...point(angle, 1))
    branch(path, angle, 0.3, 0.14)
    branch(path, angle, 0.52, 0.2)
    branch(path, angle, 0.74, 0.14)
  })
  const plate = arms((path, angle) => {
    path.moveTo(...point(angle, 0.5))
    path.lineTo(...point(angle, 1))
    branch(path, angle, 0.8, 0.13)
  })
  for (const size of [0.5, 0.28]) {
    plate.moveTo(...point(0, size))
    for (let k = 1; k <= 6; k++) plate.lineTo(...point((k * Math.PI) / 3, size))
  }
  return [star, fern, plate]
}
