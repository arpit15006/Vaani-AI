// The holiday visitors, standing on the same snow as everything else (the same cast as the iPhone app).
//
// A robin brings the post: it lands on a card or the message box (or a snowman's hat), hops and pecks.
// One act at a time walks along a card with room above it, or else the message box: two penguins who
// waddle, slide and wave when they meet; a gingerbread man who runs ("Can't catch me!"), caught on the
// third tap; an owl, dozing by day and wide awake at night. Now and then Santa's sleigh crosses the page
// and drops a present, opened with a tap.

import type { Ledge, SnowEngine, Zone } from "./engine"
import { box, heart, line, oval, ovalLine, pill, poly, rgb, star, type Ctx, type Point } from "./paint"

export const ACTOR = { robin: 1, owl: 2, penguin: 3, cookie: 5, sleigh: 6, gift: 100 } as const

type Act = "penguins" | "cookie" | "owl"
const ACTS: { act: Act; seconds: number }[] = [
  { act: "penguins", seconds: 70 },
  { act: "cookie", seconds: 70 },
  { act: "owl", seconds: 55 },
]

interface Robin {
  act: "flyIn" | "idle" | "hop" | "peck" | "chirp" | "flyOut"
  t: number
  ledge: string | null
  along: number
  /** Perched on this snowman's hat instead of a ledge. */
  hat: number | null
  fromX: number
  fromY: number
  toX: number
  toY: number
  x: number
  y: number
  facing: number
  hopFrom: number
  hopTo: number
  pecks: number
  leaveAt: number
  nextAt: number
  /** Where along the ledge its letter lies, once delivered. */
  letter: number | null
}

interface Owl {
  along: number
  x: number
  y: number
  shown: boolean
  /** Woken by a tap, in the daytime. */
  awakeUntil: number
  startledAt: number
  look: number
  nextLook: number
}

interface Penguin {
  id: number
  /** 0: a red scarf. 1: a green bobble hat. */
  style: number
  along: number
  facing: number
  act: "walk" | "pause" | "slide" | "greet" | "jump"
  t: number
  until: number
  slideSpeed: number
  lift: number
  vy: number
  greetedAt: number
  x: number
  y: number
  shown: boolean
}

interface Cookie {
  along: number
  facing: number
  act: "run" | "rest" | "dodge" | "caught"
  t: number
  until: number
  stride: number
  lift: number
  vy: number
  /** Taps so far: he's caught on the third. */
  catches: number
  x: number
  y: number
  shown: boolean
}

interface Sleigh {
  t: number
  duration: number
  direction: number
  baseY: number
  /** How far across it lets a present go on its own. */
  dropAt: number
  x: number
  y: number
  dropped: number
  autoDropped: boolean
}

type GiftPlace = { type: "falling" } | { type: "resting"; ledge: string; along: number } | { type: "opening" }

interface Gift {
  id: number
  paper: number
  surprise: number
  x: number
  y: number
  vx: number
  vy: number
  place: GiftPlace
  t: number
  squash: number
  tilt: number
  shown: boolean
  fade: number
}

interface Bubble {
  text: string
  x: number
  y: number
  from: number
  until: number
}

const INK = {
  coal: rgb(0.11, 0.11, 0.13),
  cream: rgb(0.98, 0.94, 0.86),
  robin: rgb(0.5, 0.39, 0.3),
  robinDark: rgb(0.38, 0.29, 0.22),
  breast: rgb(0.94, 0.4, 0.2),
  beak: rgb(0.98, 0.74, 0.22),
  owl: rgb(0.64, 0.49, 0.35),
  owlDark: rgb(0.47, 0.35, 0.24),
  iris: rgb(1, 0.8, 0.2),
  penguin: rgb(0.17, 0.2, 0.3),
  orange: rgb(0.98, 0.58, 0.16),
  red: rgb(0.86, 0.2, 0.22),
  green: rgb(0.16, 0.6, 0.36),
  gold: rgb(0.97, 0.78, 0.3),
  blue: rgb(0.25, 0.52, 0.95),
  pink: rgb(1, 0.5, 0.6),
  cookie: rgb(0.78, 0.5, 0.27),
  cookieEdge: rgb(0.5, 0.3, 0.14, 0.5),
  deer: rgb(0.64, 0.45, 0.29),
  deerDark: rgb(0.42, 0.29, 0.18),
  antler: rgb(0.86, 0.74, 0.54),
  skin: rgb(0.98, 0.82, 0.7),
  white: "#ffffff",
  paper: rgb(0.97, 0.97, 0.97),
}

const PAPERS: [string, string][] = [
  [INK.red, INK.gold],
  [INK.green, INK.paper],
  [INK.blue, INK.gold],
  [rgb(0.62, 0.36, 0.9), INK.paper],
]

function bezier(ax: number, ay: number, cx: number, cy: number, bx: number, by: number, t: number): [number, number] {
  const u = 1 - t
  return [u * u * ax + 2 * u * t * cx + t * t * bx, u * u * ay + 2 * u * t * cy + t * t * by]
}

export class SnowCast {
  private robin: Robin | null = null
  private robinDue: number | null = null
  private owl: Owl | null = null
  private penguins: Penguin[] = []
  private cookie: Cookie | null = null
  private sleigh: Sleigh | null = null
  private sleighDue: number | null = null
  private gifts: Gift[] = []
  private giftCount = 0
  private bubbles: Bubble[] = []
  private secondHoot: number | null = null
  private hourNow = 12
  private hourReadAt = -100
  /** Which act is on, and since when (null: nobody has come on yet). */
  private actIndex = 0
  private actStart: number | null = null
  private actAlpha = 0
  /** The ledge the act is on, and since when: they fade in again when it changes. */
  private homeId: string | null = null
  private homeSince = 0

  constructor(private readonly world: SnowEngine) {}

  private pace(seconds: number): number {
    return this.world.hurry ? seconds * 0.15 : seconds
  }

  private get isNight(): boolean {
    return this.hourNow >= 19 || this.hourNow < 6
  }

  // MARK: Each frame

  step(dt: number) {
    const now = this.world.now
    if (now - this.hourReadAt > 20) {
      this.hourReadAt = now
      this.hourNow = this.world.hour()
    }
    this.stepSleigh(dt)
    this.stepGifts(dt)
    this.stepRobin(dt)
    this.stepAct(dt)
    this.bubbles = this.bubbles.filter((b) => now <= b.until)
    if (this.secondHoot !== null && now >= this.secondHoot) {
      this.secondHoot = null
      this.world.buzz("soft", 0.55)
    }
  }

  /** What's on stage (for tests). */
  get state() {
    return {
      act: this.actStart === null ? null : ACTS[this.actIndex].act,
      robin: this.robin?.act ?? null,
      robinOnHat: this.robin?.hat != null,
      owlAwake: this.owl ? this.isNight || this.world.now < this.owl.awakeUntil : null,
      penguins: this.penguins.map((p) => p.act),
      cookie: this.cookie ? { act: this.cookie.act, catches: this.cookie.catches } : null,
      sleigh: this.sleigh !== null,
      gifts: this.gifts.map((g) => g.place.type),
      bubbles: this.bubbles.map((b) => b.text),
    }
  }

  zones(): Zone[] {
    const zones: Zone[] = []
    const add = (id: number, x: number, y: number, width: number, height: number) => {
      zones.push({ id: `actor-${id}`, target: { type: "actor", id }, x, y, width, height, round: false })
    }
    const robin = this.robin
    if (robin && robin.act !== "flyIn" && robin.act !== "flyOut") add(ACTOR.robin, robin.x - 14, robin.y - 26, 28, 30)
    if (this.actAlpha > 0.7) {
      if (this.owl?.shown) add(ACTOR.owl, this.owl.x - 15, this.owl.y - 36, 30, 38)
      for (const p of this.penguins) if (p.shown) add(p.id, p.x - 13, p.y - 30 - p.lift, 26, 32)
      if (this.cookie?.shown) add(ACTOR.cookie, this.cookie.x - 15, this.cookie.y - 34 - this.cookie.lift, 30, 36)
    }
    if (this.sleigh) add(ACTOR.sleigh, this.sleigh.x - 56, this.sleigh.y - 26, 112, 44)
    for (const gift of this.gifts) if (gift.shown && gift.place.type === "resting") add(gift.id, gift.x - 13, gift.y - 24, 26, 26)
    return zones
  }

  /** A tap on a visitor (`x`: where, so the gingerbread man can run the other way). */
  poke(id: number, x: number) {
    const now = this.world.now
    if (id === ACTOR.robin) {
      const bird = this.robin
      if (!bird || (bird.act !== "idle" && bird.act !== "hop" && bird.act !== "peck")) return
      bird.act = "chirp"
      bird.t = 0
      bird.leaveAt = Math.max(bird.leaveAt, now + 5)
      this.heart(bird.x, bird.y - 22)
      this.world.buzz("light", 0.7)
    } else if (id === ACTOR.owl) {
      const bird = this.owl
      if (!bird) return
      bird.startledAt = now
      bird.awakeUntil = now + 10
      this.say("Hoo-hoo!", bird.x, bird.y - 36)
      this.world.buzz("soft", 0.85)
      this.secondHoot = now + 0.24
    } else if (id === ACTOR.penguin || id === ACTOR.penguin + 1) {
      const bird = this.penguins.find((p) => p.id === id)
      if (!bird || bird.act === "jump") return
      bird.act = "jump"
      bird.t = 0
      bird.vy = -250
      bird.lift = 0.01
      this.world.buzz("light", 0.75)
    } else if (id === ACTOR.cookie) {
      const man = this.cookie
      if (!man || man.act === "caught") return
      man.catches += 1
      man.t = 0
      if (man.catches >= 3) {
        man.act = "caught"
        man.lift = 0
        this.say("You got me!", man.x, man.y - 34, 2.2)
        this.confetti(man.x, man.y - 20, 26)
        this.world.buzz("success", 1)
      } else {
        man.act = "dodge"
        man.facing = x < man.x ? 1 : -1
        man.vy = -270
        man.lift = 0.01
        this.say(man.catches === 1 ? "Can\u2019t catch me!" : "Too slow!", man.x, man.y - 34)
        this.world.buzz("rigid", 0.6)
      }
    } else if (id === ACTOR.sleigh) {
      const flying = this.sleigh
      if (!flying) return
      this.say("Ho ho ho!", flying.x, flying.y - 20)
      this.world.buzz("soft", 0.8)
      if (flying.dropped < 3) {
        flying.dropped += 1
        this.drop(flying)
      }
    } else {
      const gift = this.gifts.find((g) => g.id === id)
      if (!gift || gift.place.type !== "resting") return
      gift.place = { type: "opening" }
      gift.t = 0
      this.confetti(gift.x, gift.y - 12, 22)
      this.world.buzz("success", 1)
    }
  }

  /** The phone was shaken: the robin takes off, and everyone else jumps. */
  startle() {
    const bird = this.robin
    if (bird && bird.act !== "flyIn" && bird.act !== "flyOut") this.leave(bird)
    for (const p of this.penguins) {
      if (p.act === "jump") continue
      p.act = "jump"
      p.t = 0
      p.vy = -230
      p.lift = 0.01
    }
    const man = this.cookie
    if (man && (man.act === "run" || man.act === "rest")) {
      man.act = "dodge"
      man.vy = -240
      man.lift = 0.01
    }
    if (this.owl) {
      this.owl.startledAt = this.world.now
      this.owl.awakeUntil = this.world.now + 8
    }
  }

  // MARK: Standing on the snow

  private ledge(id: string | null): Ledge | null {
    return id === null ? null : (this.world.ledges.find((l) => l.id === id) ?? null)
  }

  /** Where feet stand on a ledge: on its snow, sunk in a touch. */
  private foot(ledge: Ledge, along: number): [number, number] | null {
    const x = ledge.x + along
    const y = this.world.snowTop(ledge.id, x)
    return y === null ? null : [x, y + 1.5]
  }

  /**
   * The long ledge the acts walk along: a card with room above it (nothing there to walk in front of),
   * or else the message box, where the newest of the chat sits just above.
   */
  private promenade(): Ledge | null {
    const wide = this.world.ledges.filter((l) => l.kind !== "sill" && l.fade > 0.9 && l.width > 200)
    return wide.find((l) => l.kind === "perch" && l.y - this.world.topInset >= 26) ?? wide.find((l) => l.kind === "ground") ?? null
  }

  private puff(x: number, y: number, count: number) {
    for (let k = 0; k < count; k++) this.world.sprinkle(x, y, (this.world.random() - 0.5) * 90, -30 - this.world.random() * 70, 0.4 + this.world.random() * 0.4, 0.7 + this.world.random() * 1.1, "snow")
  }

  private heart(x: number, y: number) {
    this.world.sprinkle(x, y, (this.world.random() - 0.5) * 16, -26, 1.5, 3.4, "heart")
  }

  private confetti(x: number, y: number, count: number) {
    const tints = ["red", "green", "gold", "blue", "sparkle"] as const
    for (let i = 0; i < count; i++) {
      const angle = -Math.PI * (0.1 + 0.8 * this.world.random())
      const speed = 90 + this.world.random() * 190
      this.world.sprinkle(x, y, Math.cos(angle) * speed, Math.sin(angle) * speed, 1 + this.world.random() * 0.8, 1.4 + this.world.random() * 1.4, tints[i % tints.length])
    }
  }

  /** Something a visitor says, in a bubble: `x`, `y` is the top of its head. */
  private say(text: string, x: number, y: number, seconds = 1.5) {
    // One at a time in any one place.
    this.bubbles = this.bubbles.filter((b) => Math.abs(b.x - x) >= 90 || Math.abs(b.y - y) >= 40)
    this.bubbles.push({ text, x, y, from: this.world.now, until: this.world.now + seconds })
  }

  // MARK: Robin

  private stepRobin(dt: number) {
    const now = this.world.now
    const world = this.world
    this.robinDue ??= now + this.pace(8)
    const bird = this.robin
    if (!bird) {
      if (now >= this.robinDue) {
        this.robin = this.arriving(now)
        if (!this.robin) this.robinDue = now + 2
      }
      return
    }
    bird.t += dt
    const spot = this.perch(bird)
    if (bird.act === "flyIn") {
      // Its landing place went (scrolled away, the snowman picked up): another time.
      if (!spot) {
        this.robin = null
        this.robinDue = now + this.pace(8)
        return
      }
      const u = Math.min(1, bird.t / 1.7)
      const eased = 1 - Math.pow(1 - u, 2.2)
      ;[bird.x, bird.y] = bezier(bird.fromX, bird.fromY, (bird.fromX + spot[0]) / 2, Math.min(bird.fromY, spot[1]) - 40, spot[0], spot[1], eased)
      bird.facing = spot[0] >= bird.fromX ? 1 : -1
      if (u >= 1) {
        bird.act = "idle"
        bird.t = 0
        bird.nextAt = now + 0.9
        const home = this.ledge(bird.ledge)
        if (bird.hat === null && home) {
          // The post is delivered: the letter lies in the snow beside it.
          bird.letter = Math.min(Math.max(bird.along + bird.facing * 15, 16), home.width - 16)
          this.puff(spot[0], spot[1], 4)
        }
      }
      return
    }
    if (bird.act === "flyOut") {
      const u = Math.min(1, bird.t / 1.3)
      ;[bird.x, bird.y] = bezier(bird.fromX, bird.fromY, bird.fromX + bird.facing * 30, bird.fromY - 70, bird.toX, bird.toY, u * u)
      if (u >= 1) {
        this.robin = null
        this.robinDue = now + this.pace(18 + world.random() * 20)
      }
      return
    }
    if (!spot) {
      this.leave(bird)
      return
    }
    ;[bird.x, bird.y] = spot
    if (bird.act === "hop") {
      const u = Math.min(1, bird.t / 0.26)
      bird.along = bird.hopFrom + (bird.hopTo - bird.hopFrom) * u
      const landing = this.perch(bird)
      if (landing) {
        bird.x = landing[0]
        bird.y = landing[1] - 8 * Math.sin(u * Math.PI)
      }
      if (u >= 1) {
        bird.act = "idle"
        bird.t = 0
      }
    } else if (bird.act === "peck") {
      // Two dips, each flicking up a little snow.
      const due = bird.t >= 0.56 ? 2 : bird.t >= 0.11 ? 1 : 0
      if (due > bird.pecks) {
        bird.pecks = due
        this.puff(spot[0] + bird.facing * 9, spot[1] - 1, 3)
      }
      if (bird.t >= 0.9) {
        bird.act = "idle"
        bird.t = 0
      }
    } else if (bird.act === "chirp") {
      const u = Math.min(1, bird.t / 0.5)
      bird.y = spot[1] - 13 * Math.sin(u * Math.PI)
      if (u >= 1) {
        bird.act = "idle"
        bird.t = 0
      }
    } else if (now >= bird.leaveAt) {
      this.leave(bird)
    } else if (now >= bird.nextAt) {
      bird.nextAt = now + 0.8 + world.random() * 1.6
      const roll = world.random()
      const home = this.ledge(bird.ledge)
      if (bird.hat !== null || roll > 0.75 || !home) {
        bird.facing = -bird.facing
      } else if (roll < 0.45) {
        const step = (12 + world.random() * 14) * (world.random() < 0.5 ? -1 : 1)
        const to = Math.min(Math.max(bird.along + step, 22), home.width - 22)
        bird.facing = to >= bird.along ? 1 : -1
        bird.hopFrom = bird.along
        bird.hopTo = to
        bird.act = "hop"
        bird.t = 0
      } else {
        bird.act = "peck"
        bird.t = 0
        bird.pecks = 0
      }
    }
  }

  /** A robin on its way: to a snowman's hat if there is one (usually), or else to a card or the message box. */
  private arriving(now: number): Robin | null {
    const world = this.world
    const fromLeft = world.random() < 0.5
    const make = (targetY: number, ledge: string | null, along: number, hat: number | null): Robin => {
      const fromX = fromLeft ? -30 : world.width + 30
      const fromY = Math.max(30, targetY - 130 - world.random() * 70)
      return { act: "flyIn", t: 0, ledge, along, hat, fromX, fromY, toX: 0, toY: 0, x: fromX, y: fromY, facing: fromLeft ? 1 : -1, hopFrom: 0, hopTo: 0, pecks: 0, leaveAt: now + 1.7 + 14 + world.random() * 8, nextAt: 0, letter: null }
    }
    const man = world.snowmanPerches()[0]
    if (man && world.random() < 0.7) return make(man.y, null, 0, man.id)
    const perches = world.ledges.filter((l) => l.kind !== "sill" && l.fade > 0.9 && l.width > 120)
    const home = perches.find((l) => l.kind === "perch") ?? perches[0]
    if (!home) return null
    const along = 40 + world.random() * Math.max(1, home.width - 80)
    const target = this.foot(home, along)
    return target ? make(target[1], home.id, along, null) : null
  }

  private perch(bird: Robin): [number, number] | null {
    if (bird.hat !== null) {
      const top = this.world.snowmanPerch(bird.hat)
      return top ? [top.x, top.y + 1] : null
    }
    const home = this.ledge(bird.ledge)
    return home && home.fade > 0.3 ? this.foot(home, bird.along) : null
  }

  private leave(bird: Robin) {
    bird.act = "flyOut"
    bird.t = 0
    bird.fromX = bird.x
    bird.fromY = bird.y
    bird.toX = bird.facing > 0 ? this.world.width + 40 : -40
    bird.toY = bird.y - 170
  }

  // MARK: The acts along the message box

  private stepAct(dt: number) {
    const now = this.world.now
    const home = this.promenade()
    if (!home) {
      // Nowhere to walk (everything is hidden or covered): everyone waits in the wings.
      this.actAlpha = 0
      this.homeId = null
      this.owl = null
      this.penguins = []
      this.cookie = null
      return
    }
    if (home.id !== this.homeId) {
      // The card scrolled away (or came back): they come on afresh where there's room now.
      this.homeId = home.id
      this.homeSince = now
      this.owl = null
      this.penguins = []
      this.cookie = null
    }
    if (this.actStart === null) {
      // At night the owl comes on first.
      this.actIndex = this.isNight ? 2 : 0
      this.actStart = now + this.pace(6)
    }
    if (now < this.actStart) return
    const length = Math.max(8, this.pace(ACTS[this.actIndex].seconds))
    let elapsed = now - this.actStart
    // A gingerbread man who's been caught, or in mid-dodge, finishes his bow before the next act.
    const busy = this.cookie !== null && (this.cookie.act === "caught" || this.cookie.act === "dodge")
    if (elapsed > length && !busy) {
      this.actIndex = (this.actIndex + 1) % ACTS.length
      this.actStart = now
      elapsed = 0
      this.owl = null
      this.penguins = []
      this.cookie = null
    }
    this.actAlpha = Math.max(0, Math.min(1, elapsed / 0.6, (now - this.homeSince) / 0.5, busy ? 1 : (length - elapsed) / 0.6))
    const act = ACTS[this.actIndex].act
    if (act === "penguins") this.stepPenguins(dt, home)
    else if (act === "cookie") this.stepCookie(dt, home)
    else this.stepOwl(home)
  }

  private stepOwl(home: Ledge) {
    const now = this.world.now
    this.owl ??= { along: Math.max(34, home.width * 0.12), x: 0, y: 0, shown: false, awakeUntil: 0, startledAt: -100, look: 0, nextLook: 0 }
    const bird = this.owl
    const spot = this.foot(home, Math.min(bird.along, home.width - 34))
    bird.shown = spot !== null
    if (spot) [bird.x, bird.y] = spot
    if (now >= bird.nextLook) {
      bird.nextLook = now + 2 + this.world.random() * 3
      const roll = this.world.random()
      bird.look = roll < 0.3 ? -1 : roll < 0.6 ? 1 : 0
    }
  }

  private stepPenguins(dt: number, home: Ledge) {
    const now = this.world.now
    const world = this.world
    const width = home.width
    if (this.penguins.length !== 2) {
      const make = (id: number, style: number, along: number, facing: number, until: number): Penguin => ({ id, style, along, facing, act: "walk", t: 0, until, slideSpeed: 0, lift: 0, vy: 0, greetedAt: -100, x: 0, y: 0, shown: false })
      this.penguins = [make(ACTOR.penguin, 0, width * 0.22, 1, now + 3), make(ACTOR.penguin + 1, 1, width * 0.78, -1, now + 4)]
    }
    const low = 28
    const high = width - 28
    for (const bird of this.penguins) {
      bird.t += dt
      if (bird.act === "walk") {
        bird.along += bird.facing * 16 * dt
        if (bird.along < low) {
          bird.along = low
          bird.facing = 1
        } else if (bird.along > high) {
          bird.along = high
          bird.facing = -1
        }
        if (now >= bird.until) {
          const room = bird.facing > 0 ? high - bird.along : bird.along - low
          bird.t = 0
          if (world.random() < 0.35 && room > 90) {
            // A run-up and a slide on its belly.
            bird.act = "slide"
            bird.slideSpeed = 100
          } else {
            bird.act = "pause"
            bird.until = now + 1 + world.random() * 1.4
          }
        }
      } else if (bird.act === "pause") {
        if (now >= bird.until) {
          if (world.random() < 0.4) bird.facing = -bird.facing
          bird.act = "walk"
          bird.t = 0
          bird.until = now + 3 + world.random() * 4
        }
      } else if (bird.act === "slide") {
        bird.along += bird.facing * bird.slideSpeed * dt
        bird.slideSpeed -= 70 * dt
        const x = home.x + bird.along
        // It leaves a groove in the snow, and a little spray behind.
        world.dig(home.id, x, 6, 2.4 * dt)
        const top = world.snowTop(home.id, x)
        if (top !== null && world.random() < 0.5) world.sprinkle(x - bird.facing * 8, top, -bird.facing * (20 + world.random() * 40), -20 - world.random() * 40, 0.4 + world.random() * 0.3, 0.7 + world.random(), "snow")
        if (bird.slideSpeed < 14 || bird.along < low || bird.along > high) {
          bird.along = Math.min(Math.max(bird.along, low), high)
          bird.act = "pause"
          bird.t = 0
          bird.until = now + 0.8
        }
      } else if (bird.act === "greet") {
        if (now >= bird.until) {
          bird.facing = -bird.facing
          bird.act = "walk"
          bird.t = 0
          bird.until = now + 4 + world.random() * 3
        }
      } else {
        bird.vy += 900 * dt
        bird.lift -= bird.vy * dt
        if (bird.lift <= 0) {
          bird.lift = 0
          bird.act = "pause"
          bird.t = 0
          bird.until = now + 0.5
          const spot = this.foot(home, bird.along)
          if (spot) this.puff(spot[0], spot[1], 4)
        }
      }
      const spot = this.foot(home, Math.min(Math.max(bird.along, 0), width))
      bird.shown = spot !== null
      if (spot) [bird.x, bird.y] = spot
    }

    // They meet: both stop, wave, and a heart goes up.
    const [first, second] = this.penguins
    const apart = Math.abs(first.along - second.along)
    const free = (bird: Penguin) => (bird.act === "walk" || bird.act === "pause") && now - bird.greetedAt > 14
    if (apart < 30 && apart > 14 && free(first) && free(second)) {
      for (const bird of this.penguins) {
        const other = bird === first ? second : first
        bird.act = "greet"
        bird.t = 0
        bird.until = now + 2
        bird.greetedAt = now
        bird.facing = other.along > bird.along ? 1 : -1
      }
      this.heart((first.x + second.x) / 2, first.y - 34)
    }
  }

  private stepCookie(dt: number, home: Ledge) {
    const now = this.world.now
    const width = home.width
    this.cookie ??= { along: width * 0.5, facing: 1, act: "run", t: 0, until: now + 4, stride: 0, lift: 0, vy: 0, catches: 0, x: 0, y: 0, shown: false }
    const man = this.cookie
    const low = 30
    const high = width - 30
    man.t += dt
    const turnAtTheEnds = () => {
      if (man.along < low) {
        man.along = low
        man.facing = 1
      } else if (man.along > high) {
        man.along = high
        man.facing = -1
      }
    }
    if (man.act === "run") {
      man.along += man.facing * 44 * dt
      man.stride += dt * 12
      turnAtTheEnds()
      if (now >= man.until) {
        // A breather: the moment to catch him.
        man.act = "rest"
        man.t = 0
        man.until = now + 1.2 + this.world.random()
      }
    } else if (man.act === "rest") {
      if (now >= man.until) {
        man.act = "run"
        man.t = 0
        man.until = now + 5 + this.world.random() * 4
      }
    } else if (man.act === "dodge") {
      man.along += man.facing * 100 * dt
      man.stride += dt * 18
      turnAtTheEnds()
      man.vy += 950 * dt
      man.lift -= man.vy * dt
      if (man.lift <= 0) {
        man.lift = 0
        man.act = "run"
        man.t = 0
        man.until = now + 4
        const spot = this.foot(home, man.along)
        if (spot) this.puff(spot[0], spot[1], 4)
      }
    } else {
      // A few happy hops with his candy cane, then off he runs again.
      man.lift = man.t < 1.6 ? Math.abs(Math.sin(man.t * 7)) * 5 : 0
      if (man.t >= 4.5) {
        man.catches = 0
        man.act = "run"
        man.t = 0
        man.until = now + 5
      }
    }
    const spot = this.foot(home, Math.min(Math.max(man.along, 0), width))
    man.shown = spot !== null
    if (spot) [man.x, man.y] = spot
  }

  // MARK: Santa's sleigh and the presents

  private stepSleigh(dt: number) {
    const now = this.world.now
    const world = this.world
    const flying = this.sleigh
    if (!flying) {
      this.sleighDue ??= now + this.pace(14)
      if (now >= this.sleighDue && world.width > 0) {
        this.sleigh = { t: 0, duration: 7.5, direction: world.random() < 0.5 ? 1 : -1, baseY: world.topInset + 60 + world.random() * 40, dropAt: 0.3 + world.random() * 0.4, x: -200, y: 0, dropped: 0, autoDropped: false }
      }
      return
    }
    flying.t += dt
    const u = flying.t / flying.duration
    const travel = (world.width + 240) * u
    flying.x = flying.direction > 0 ? -120 + travel : world.width + 120 - travel
    flying.y = flying.baseY - 34 * Math.sin(u * Math.PI) + 3 * Math.sin(flying.t * 5)
    // Stardust behind the runners.
    for (let k = 0; k < 2; k++) {
      world.sprinkle(flying.x - flying.direction * (44 + world.random() * 10), flying.y + 6 + world.random() * 6, -flying.direction * (10 + world.random() * 30), 10 + world.random() * 30, 0.5 + world.random() * 0.6, 0.7 + world.random() * 1.1, world.random() < 0.6 ? "sparkle" : "snow")
    }
    if (!flying.autoDropped && u >= flying.dropAt) {
      flying.autoDropped = true
      // On its own, only where there's somewhere for a present to land.
      if (world.ledges.some((l) => l.kind !== "sill" && l.fade > 0.5)) this.drop(flying)
    }
    if (u >= 1) {
      this.sleigh = null
      this.sleighDue = now + this.pace(75 + world.random() * 45)
    }
  }

  private drop(flying: Sleigh) {
    // At most five lying about: the oldest makes way.
    if (this.gifts.length >= 5) {
      const i = this.gifts.findIndex((g) => g.place.type !== "opening")
      if (i >= 0) this.gifts.splice(i, 1)
    }
    this.gifts.push({ id: ACTOR.gift + this.giftCount, paper: this.giftCount % 4, surprise: Math.floor(this.world.random() * 4) % 4, x: flying.x - flying.direction * 36, y: flying.y + 4, vx: flying.direction * 30, vy: 10, place: { type: "falling" }, t: 0, squash: 0, tilt: 0, shown: true, fade: 1 })
    this.giftCount += 1
  }

  private stepGifts(dt: number) {
    if (this.gifts.length === 0) return
    const world = this.world
    this.gifts = this.gifts.filter((gift) => {
      gift.t += dt
      gift.squash = Math.max(0, gift.squash - dt * 3)
      if (gift.place.type === "falling") {
        const before = gift.y
        gift.vy += 640 * dt
        gift.x += gift.vx * dt
        gift.y += gift.vy * dt
        gift.tilt = 0.25 * Math.sin(gift.t * 7)
        for (const home of world.ledges) {
          if (home.kind === "sill" || home.fade <= 0.5) continue
          const along = gift.x - home.x
          const top = world.snowTop(home.id, gift.x)
          if (along <= 14 || along >= home.width - 14 || top === null) continue
          if (before <= top + 6 && gift.y >= top) {
            gift.place = { type: "resting", ledge: home.id, along }
            gift.t = 0
            gift.squash = 1
            gift.tilt = 0
            gift.y = top + 1
            this.puff(gift.x, gift.y, 5)
            world.buzz("soft", 0.5)
            return true
          }
        }
        // Missed every ledge: it bursts open on the way down.
        if (gift.y > world.height - 30) {
          this.confetti(gift.x, gift.y, 16)
          world.buzz("light", 0.5)
          return false
        }
      } else if (gift.place.type === "resting") {
        const home = this.ledge(gift.place.ledge)
        const spot = home ? this.foot(home, gift.place.along) : null
        gift.shown = home !== null && spot !== null && home.fade > 0.05
        if (home && spot) {
          ;[gift.x, gift.y] = spot
          gift.fade = home.fade
        }
      } else if (gift.t > 1.9) {
        return false
      }
      return true
    })
  }

  // MARK: Drawing

  draw(c: Ctx, dark: boolean, font: string) {
    for (const gift of this.gifts) if (gift.shown) this.drawGift(c, gift)
    if (this.actAlpha > 0) {
      if (this.owl?.shown) this.drawOwl(c, this.owl, dark, font)
      for (const p of this.penguins) if (p.shown) this.drawPenguin(c, p, dark)
      if (this.cookie?.shown) this.drawCookie(c, this.cookie)
    }
    if (this.robin) this.drawRobin(c, this.robin)
    if (this.sleigh) this.drawSleigh(c, this.sleigh)
    for (const bubble of this.bubbles) {
      const age = this.world.now - bubble.from
      const alpha = Math.min(1, age / 0.15) * Math.min(1, (bubble.until - this.world.now) / 0.3)
      // Above its head; or beside it, where the page's header leaves no room above.
      if (bubble.y - 30 >= this.world.topInset) {
        pill(c, bubble.text, bubble.x, bubble.y - 10 - Math.min(1, age / 0.2) * 6, dark, alpha, font, this.world.width)
      } else {
        c.font = font
        const half = (c.measureText(bubble.text).width + 20) / 2
        const side = bubble.x < this.world.width / 2 ? 1 : -1
        pill(c, bubble.text, bubble.x + side * (half + 18), bubble.y + 16, dark, alpha, font, this.world.width)
      }
    }
  }

  /** A visitor on the ground: drawn from its feet, mirrored to face the way it's going, a soft shadow under it. */
  private grounded(c: Ctx, x: number, y: number, facing: number, alpha: number, shadow: number, body: () => void) {
    c.save()
    c.globalAlpha *= alpha
    c.translate(x, y)
    if (shadow > 0) oval(c, 0, 0.5, shadow, 3.4, "rgba(0,0,0,0.22)")
    c.scale(facing, 1)
    body()
    c.restore()
  }

  private drawLetter(c: Ctx, x: number, y: number, angle: number, scale: number, alpha: number) {
    c.save()
    c.globalAlpha *= alpha
    c.translate(x, y)
    c.rotate(angle)
    c.scale(scale, scale)
    const edge = rgb(0.58, 0.6, 0.7)
    box(c, -5, -3.4, 10, 6.8, 1, INK.cream)
    c.strokeStyle = edge
    c.lineWidth = 0.5
    c.stroke()
    line(c, [[-5, -3.4], [0, 0.5], [5, -3.4]], edge, 0.5)
    heart(c, 0, 0.5, 1.3, INK.red)
    c.restore()
  }

  private drawRobin(c: Ctx, bird: Robin) {
    const now = this.world.now
    const inAir = bird.act === "flyIn" || bird.act === "flyOut"
    const flapping = inAir || bird.act === "chirp" || bird.act === "hop"
    const home = this.ledge(bird.ledge)
    // The letter it brought, lying in the snow.
    if (bird.letter !== null && home) {
      const spot = this.foot(home, bird.letter)
      if (spot) this.drawLetter(c, spot[0], spot[1] - 3.6, -0.18, 1, (bird.act === "flyOut" ? Math.max(0, 1 - bird.t / 0.8) : 1) * home.fade)
    }
    const bend = bird.act === "peck" ? Math.max(0, Math.sin((bird.t / 0.45) * 2 * Math.PI)) * 0.75 : 0
    const carrying = bird.letter === null && (bird.act === "flyIn" || bird.hat !== null)
    const fade = inAir || bird.hat !== null ? 1 : (home?.fade ?? 1)
    this.grounded(c, bird.x, bird.y, bird.facing, fade, inAir || bird.hat !== null ? 0 : 13, () => {
      if (!inAir) {
        const leg = rgb(0.5, 0.3, 0.2)
        line(c, [[-1.6, 0], [-1.6, -4.5]], leg, 0.9)
        line(c, [[2, 0], [2, -4.5]], leg, 0.9)
      }
      c.translate(0, -5)
      c.rotate(bend + (inAir ? -0.2 : 0))
      poly(c, [[-6, 1], [-13.5, -2.5], [-12.5, 1.8], [-6, 3.6]], INK.robinDark)
      oval(c, 0, -0.8, 15, 11.5, INK.robin)
      oval(c, 1.2, 3.2, 8.5, 4.4, INK.cream)
      oval(c, 3.4, 0.2, 9.4, 8.8, INK.breast)
      oval(c, 5.2, -6.6, 9.4, 9, INK.robin)
      oval(c, 6.9, -5.3, 6.2, 6, INK.breast)
      oval(c, 6.9, -7.7, 2, 2, INK.coal)
      oval(c, 7.3, -8.1, 0.7, 0.7, INK.white)
      poly(c, [[9.4, -7.1], [13.2, -6], [9.4, -5]], INK.beak)
      if (flapping) {
        c.save()
        c.translate(-1, -3)
        c.rotate(0.45 + Math.sin(now * 34) * 0.95)
        oval(c, -5.5, -1.2, 12.5, 6.4, INK.robinDark)
        c.restore()
      } else {
        oval(c, -2.2, -0.4, 9.8, 6.6, INK.robinDark)
      }
      if (carrying) this.drawLetter(c, 15.6, -5.2, 0.15, 0.8, 1)
    })
  }

  private drawOwl(c: Ctx, bird: Owl, dark: boolean, font: string) {
    const now = this.world.now
    const sinceStartle = now - bird.startledAt
    const awake = this.isNight || now < bird.awakeUntil
    const startled = sinceStartle < 1.1
    // A blink every few seconds, when awake.
    const blinking = awake && !startled && (now + 1.3) % 3.4 < 0.13
    const spin = sinceStartle < 0.7 ? 2 * Math.PI * (1 - Math.pow(1 - sinceStartle / 0.7, 3)) : 0
    const breath = 1 + 0.025 * Math.sin(now * (awake ? 2.2 : 1.3))
    this.grounded(c, bird.x, bird.y, 1, this.actAlpha, 18, () => {
      oval(c, -3.6, -0.8, 4.6, 2.6, INK.orange)
      oval(c, 3.6, -0.8, 4.6, 2.6, INK.orange)
      c.save()
      c.scale(1, breath)
      oval(c, -9.4, -10.5, 6.4, 15, INK.owlDark)
      oval(c, 9.4, -10.5, 6.4, 15, INK.owlDark)
      oval(c, 0, -11.5, 21, 22, INK.owl)
      oval(c, 0, -8.8, 13, 14.5, INK.cream)
      const flecks: Point[] = [[-2.6, -10.5], [2.6, -10.5], [0, -6.6]]
      for (const [x, y] of flecks) line(c, [[x - 1.3, y - 0.8], [x, y + 0.6], [x + 1.3, y - 0.8]], INK.owlDark, 0.8)
      c.restore()
      // The head: it tilts as it looks about, and spins right round when startled.
      c.save()
      c.translate(0, -22 * breath)
      c.rotate(spin + (awake ? bird.look * 0.12 : 0.1))
      poly(c, [[-9.6, -4], [-11.6, -12.5], [-4.4, -7.4]], INK.owlDark)
      poly(c, [[9.6, -4], [11.6, -12.5], [4.4, -7.4]], INK.owlDark)
      oval(c, 0, 0, 22.5, 17.5, INK.owl)
      oval(c, -4.8, 0.2, 10, 10.4, INK.cream)
      oval(c, 4.8, 0.2, 10, 10.4, INK.cream)
      for (const side of [-1, 1]) {
        const x = side * 4.8
        if (awake && !blinking) {
          const iris = startled ? 7.8 : 6.4
          const pupil = startled ? 2.6 : 3.4
          oval(c, x, 0.2, iris, iris, INK.iris)
          oval(c, x + bird.look * 1.1, 0.2, pupil, pupil, INK.coal)
          oval(c, x + bird.look * 1.1 + 0.9, -0.8, 1, 1, INK.white)
        } else {
          c.beginPath()
          c.moveTo(x - 2.8, 0)
          c.quadraticCurveTo(x, 2.6, x + 2.8, 0)
          c.strokeStyle = INK.owlDark
          c.lineWidth = 1.1
          c.lineCap = "round"
          c.stroke()
        }
      }
      poly(c, [[-1.6, 2.4], [1.6, 2.4], [0, 5.6]], INK.orange)
      c.restore()
    })
    // Dozing: a z or two drifting up.
    if (!awake) {
      c.save()
      c.textAlign = "center"
      c.textBaseline = "middle"
      c.fillStyle = dark ? "#ffffff" : "#595959"
      for (let k = 0; k < 2; k++) {
        const cycle = (now * 0.45 + k * 0.5) % 1
        c.globalAlpha = this.actAlpha * Math.sin(cycle * Math.PI) * 0.8
        c.font = font.replace(/\d+px/, `${Math.round(9 + 3 * cycle)}px`)
        c.fillText("z", bird.x + 12 + cycle * 9, bird.y - 34 - cycle * 16)
      }
      c.restore()
    }
  }

  private drawPenguin(c: Ctx, bird: Penguin, dark: boolean) {
    const now = this.world.now
    const walking = bird.act === "walk"
    const sliding = bird.act === "slide"
    const step = Math.sin(bird.t * 9)
    const y = bird.y - bird.lift - (walking ? Math.abs(step) * 1.2 : 0)
    this.grounded(c, bird.x, y, bird.facing, this.actAlpha, bird.lift > 0 ? 0 : 17, () => {
      if (sliding) {
        // On its belly, head first.
        c.translate(0, -7)
        c.rotate(1.35)
        c.translate(0, 12)
      } else if (walking) {
        c.rotate(step * 0.13)
      }
      if (!sliding) {
        oval(c, -3.6, -0.9 - (walking ? Math.max(0, step) * 2 : 0), 6.2, 3.2, INK.orange)
        oval(c, 3.6, -0.9 - (walking ? Math.max(0, -step) * 2 : 0), 6.2, 3.2, INK.orange)
      }
      const flap = 1.9 + Math.sin(now * 14) * 0.5
      c.save()
      c.translate(-7.6, -16.5)
      c.rotate(sliding ? 0.9 : bird.act === "jump" ? flap : -0.12)
      oval(c, -0.8, 5.4, 4.6, 11.5, INK.penguin)
      c.restore()
      oval(c, 0, -12.5, 17.5, 24.5, INK.penguin)
      if (dark) ovalLine(c, 0, -12.5, 17.5, 24.5, "rgba(255,255,255,0.28)", 0.6)
      oval(c, 1.3, -10.2, 12, 18, INK.paper)
      c.save()
      c.translate(7.6, -16.5)
      c.rotate(bird.act === "greet" || bird.act === "jump" ? -flap : sliding ? -0.9 : 0.12)
      oval(c, 0.8, 5.4, 4.6, 11.5, INK.penguin)
      c.restore()
      // Face: two eyes, a beak, rosy cheeks.
      oval(c, 0.2, -18.8, 3.4, 3.6, INK.white)
      oval(c, 4.8, -18.8, 3.4, 3.6, INK.white)
      oval(c, 0.9, -18.6, 1.6, 1.8, INK.coal)
      oval(c, 5.5, -18.6, 1.6, 1.8, INK.coal)
      poly(c, [[4.4, -16.6], [10.4, -15.2], [4.4, -13.9]], INK.orange)
      oval(c, -0.6, -15, 2.6, 1.6, rgb(1, 0.5, 0.6, 0.55))
      if (bird.style === 0) {
        box(c, -7.6, -14.2, 15.4, 3.2, 1.6, INK.red)
        poly(c, [[-5, -12], [-2, -12], [-1.4, -5.6], [-5.2, -6.2]], INK.red)
      } else {
        c.beginPath()
        c.arc(0.6, -22, 7, Math.PI, Math.PI * 2)
        c.closePath()
        c.fillStyle = INK.green
        c.fill()
        box(c, -7.2, -23.2, 15.6, 2.8, 1.4, INK.paper)
        oval(c, 0.6, -30, 4.4, 4.4, INK.paper)
      }
    })
  }

  private drawCookie(c: Ctx, man: Cookie) {
    const running = man.act === "run" || man.act === "dodge"
    const caught = man.act === "caught"
    const swing = running ? Math.sin(man.stride) : 0
    const bounce = running ? Math.abs(Math.sin(man.stride)) * 1.8 : 0
    this.grounded(c, man.x, man.y - man.lift - bounce, man.facing, this.actAlpha, man.lift > 0 ? 0 : 16, () => {
      if (running) c.rotate(0.12)
      // Legs, swinging as he runs.
      const leftFoot: Point = [-2.8 - swing * 4.6, -1.5 - Math.max(0, swing) * 2.2]
      const rightFoot: Point = [2.8 + swing * 4.6, -1.5 - Math.max(0, -swing) * 2.2]
      line(c, [[-2.6, -9], leftFoot], INK.cookie, 5)
      line(c, [[2.6, -9], rightFoot], INK.cookie, 5)
      line(c, [[leftFoot[0] - 2, leftFoot[1] - 1.4], [leftFoot[0] + 2, leftFoot[1] - 1.4]], INK.white, 1.1)
      line(c, [[rightFoot[0] - 2, rightFoot[1] - 1.4], [rightFoot[0] + 2, rightFoot[1] - 1.4]], INK.white, 1.1)
      // Arms: pumping, or both up when he's caught.
      const leftHand: Point = caught ? [-8.6, -24.5] : [-9.6, -13 + swing * 4]
      const rightHand: Point = caught ? [8.6, -24.5] : [9.6, -13 - swing * 4]
      line(c, [[-4.4, -16], leftHand], INK.cookie, 5)
      line(c, [[4.4, -16], rightHand], INK.cookie, 5)
      box(c, -5.8, -19, 11.6, 12, 4.6, INK.cookie)
      oval(c, 0, -23.6, 12, 11.2, INK.cookie)
      ovalLine(c, 0, -23.6, 12, 11.2, INK.cookieEdge, 0.5)
      // Icing: a wavy band, buttons, his face.
      c.beginPath()
      c.moveTo(-5, -9.4)
      c.quadraticCurveTo(-3.4, -11.2, -1.7, -9.4)
      c.quadraticCurveTo(0, -7.6, 1.7, -9.4)
      c.quadraticCurveTo(3.4, -11.2, 5, -9.4)
      c.strokeStyle = INK.white
      c.lineWidth = 1.1
      c.lineCap = "round"
      c.stroke()
      oval(c, 0, -16.2, 2.2, 2.2, INK.red)
      oval(c, 0, -12.6, 2.2, 2.2, INK.green)
      oval(c, -2.2, -24.6, 1.7, 1.9, INK.white)
      oval(c, 2.2, -24.6, 1.7, 1.9, INK.white)
      oval(c, -3.6, -22.2, 2.2, 1.4, rgb(1, 0.5, 0.6, 0.6))
      oval(c, 3.6, -22.2, 2.2, 1.4, rgb(1, 0.5, 0.6, 0.6))
      c.beginPath()
      c.moveTo(-2.4, -21.8)
      c.quadraticCurveTo(0, caught ? -18.6 : -19.8, 2.4, -21.8)
      c.stroke()
      if (caught) {
        // His candy cane, held up.
        const cane = () => {
          c.beginPath()
          c.moveTo(8.6, -23)
          c.lineTo(8.6, -33)
          c.arc(11.2, -33, 2.6, Math.PI, Math.PI * 2)
        }
        cane()
        c.strokeStyle = INK.white
        c.lineWidth = 2.4
        c.stroke()
        cane()
        c.strokeStyle = INK.red
        c.lineCap = "butt"
        c.setLineDash([1.7, 1.9])
        c.stroke()
        c.setLineDash([])
      }
    })
  }

  private drawSleigh(c: Ctx, flying: Sleigh) {
    const now = this.world.now
    c.save()
    c.translate(flying.x, flying.y)
    c.scale(flying.direction * 0.92, 0.92)
    c.rotate(-0.06 + 0.03 * Math.sin(flying.t * 5))

    // The reins, from Santa's hands to the two reindeer.
    line(c, [[-31, -7], [2, -5], [32, -6]], rgb(0.42, 0.29, 0.18, 0.8), 0.6)

    const deer = (cx: number, cy: number, phase: number, leads: boolean) => {
      const gallop = Math.sin(now * 10 + phase)
      line(c, [[cx + 5, cy + 3], [cx + 5 + gallop * 5, cy + 11]], INK.deerDark, 1.6)
      line(c, [[cx + 3, cy + 3], [cx + 3 - gallop * 4, cy + 10.5]], INK.deerDark, 1.6)
      line(c, [[cx - 5, cy + 3], [cx - 5 - gallop * 5, cy + 11]], INK.deerDark, 1.6)
      line(c, [[cx - 3, cy + 3], [cx - 3 + gallop * 4, cy + 10.5]], INK.deerDark, 1.6)
      oval(c, cx - 8.8, cy - 2.2, 3, 3, INK.cream)
      oval(c, cx, cy, 17, 8.6, INK.deer)
      line(c, [[cx + 6, cy - 1.5], [cx + 10.4, cy - 8.6]], INK.deer, 4.2)
      oval(c, cx + 12.6, cy - 10.4, 7.4, 5.4, INK.deer)
      oval(c, cx + 9, cy - 12.6, 2.2, 3.6, INK.deerDark)
      line(c, [[cx + 10.8, cy - 13], [cx + 9.2, cy - 19.4]], INK.antler, 1)
      line(c, [[cx + 10, cy - 16], [cx + 12.8, cy - 18.6]], INK.antler, 1)
      line(c, [[cx + 9.6, cy - 17.6], [cx + 6.8, cy - 19.8]], INK.antler, 1)
      oval(c, cx + 13, cy - 11.2, 1.2, 1.2, INK.coal)
      if (leads) {
        // The one at the front lights the way.
        oval(c, cx + 16.4, cy - 10, 7, 7, rgb(1, 0.2, 0.2, 0.35 + 0.2 * Math.sin(now * 6)))
        oval(c, cx + 16.4, cy - 10, 2.8, 2.8, rgb(1, 0.22, 0.2))
      } else {
        oval(c, cx + 16.2, cy - 10, 2, 2, INK.coal)
      }
    }
    deer(8, -1 + Math.sin(now * 10) * 1.2, 0, false)
    deer(36, -2 - Math.sin(now * 10) * 1.2, 1.6, true)

    // The sleigh: gold runners, a red body, the sack, and Santa.
    c.beginPath()
    c.moveTo(-53, 9)
    c.lineTo(-26, 9)
    c.quadraticCurveTo(-19, 9, -19, 2)
    c.strokeStyle = INK.gold
    c.lineWidth = 1.5
    c.lineCap = "round"
    c.stroke()
    line(c, [[-47, 5], [-47, 9]], INK.gold, 1.1)
    line(c, [[-30, 5], [-30, 9]], INK.gold, 1.1)
    oval(c, -46, -8.5, 10, 10.5, INK.green)
    oval(c, -37.2, -8, 9.4, 10.6, INK.red)
    oval(c, -36, -15.4, 6.2, 6.2, INK.skin)
    oval(c, -35.2, -13.2, 6.6, 5.2, INK.white)
    poly(c, [[-39.6, -17], [-33, -17.4], [-39.4, -23.4]], INK.red)
    box(c, -39.8, -18.4, 7.4, 2.2, 1.1, INK.white)
    oval(c, -39.8, -23.4, 2.8, 2.8, INK.white)
    c.beginPath()
    c.moveTo(-53, -9)
    c.quadraticCurveTo(-49, -9, -49, -3)
    c.lineTo(-29, -3)
    c.quadraticCurveTo(-23, -3, -21, -9)
    c.quadraticCurveTo(-19, 1, -25, 5)
    c.lineTo(-49, 5)
    c.quadraticCurveTo(-55, 3, -53, -9)
    c.closePath()
    c.fillStyle = INK.red
    c.fill()
    line(c, [[-49, -3], [-29, -3]], INK.gold, 1)
    c.restore()
  }

  private drawGift(c: Ctx, gift: Gift) {
    const now = this.world.now
    const [paper, ribbon] = PAPERS[gift.paper % PAPERS.length]
    const opening = gift.place.type === "opening"
    // Lying there, it gives a little wiggle every few seconds: "open me".
    const cycle = (now + gift.id * 1.3) % 4.2
    const wiggle = gift.place.type === "falling" ? gift.tilt : !opening && cycle < 0.5 ? Math.sin(cycle * 8 * Math.PI) * 0.12 : 0
    const boxAlpha = opening ? Math.max(0, Math.min(1, (1.6 - gift.t) / 0.4)) : 1
    this.grounded(c, gift.x, gift.y, 1, gift.fade * boxAlpha, gift.place.type === "falling" ? 0 : 18, () => {
      c.rotate(wiggle)
      c.scale(1 + 0.14 * gift.squash, 1 - 0.18 * gift.squash)
      box(c, -7.5, -12, 15, 12, 1.6, paper)
      c.fillStyle = ribbon
      c.fillRect(-1.5, -12, 3, 12)
      if (!opening) {
        box(c, -8.6, -15.6, 17.2, 4.6, 1.4, paper)
        box(c, -8.6, -15.6, 17.2, 4.6, 1.4, "rgba(0,0,0,0.12)")
        c.fillStyle = ribbon
        c.fillRect(-1.5, -15.6, 3, 4.6)
        oval(c, -3.2, -17.6, 5.4, 3.8, ribbon)
        oval(c, 3.2, -17.6, 5.4, 3.8, ribbon)
        oval(c, 0, -17.2, 2.4, 2.4, ribbon)
      }
    })
    if (!opening) return
    // The lid flies off, and what was inside floats up.
    const lidUp = Math.min(1, gift.t / 0.5)
    if (lidUp < 1) {
      c.save()
      c.globalAlpha *= gift.fade * (1 - lidUp)
      c.translate(gift.x + 14 * lidUp, gift.y - 15 - 34 * lidUp)
      c.rotate(lidUp * 2.4)
      box(c, -8.6, -2.3, 17.2, 4.6, 1.4, paper)
      c.fillStyle = ribbon
      c.fillRect(-1.5, -2.3, 3, 4.6)
      c.restore()
    }
    const rise = 1 - Math.pow(1 - Math.min(1, gift.t / 1.1), 3)
    const pop = 0.4 + 0.6 * Math.min(1, gift.t / 0.25)
    c.save()
    c.globalAlpha *= gift.fade * Math.max(0, Math.min(1, (1.9 - gift.t) / 0.45))
    c.translate(gift.x, gift.y - 16 - 40 * rise)
    c.scale(pop, pop)
    c.rotate(Math.sin(gift.t * 5) * 0.15)
    if (gift.surprise === 0) {
      star(c, 8, INK.gold)
    } else if (gift.surprise === 1) {
      heart(c, 0, 0, 7, INK.pink)
    } else if (gift.surprise === 2) {
      const cane = () => {
        c.beginPath()
        c.moveTo(-2, 8)
        c.lineTo(-2, -4)
        c.arc(1.5, -4, 3.5, Math.PI, Math.PI * 2)
      }
      cane()
      c.strokeStyle = INK.white
      c.lineWidth = 3
      c.lineCap = "round"
      c.stroke()
      cane()
      c.strokeStyle = INK.red
      c.lineCap = "butt"
      c.setLineDash([2.2, 2.4])
      c.stroke()
      c.setLineDash([])
    } else {
      // A bell.
      c.beginPath()
      c.moveTo(-7, 5)
      c.quadraticCurveTo(-4.6, 4, -4.4, -2)
      c.quadraticCurveTo(0, -11, 4.4, -2)
      c.quadraticCurveTo(4.6, 4, 7, 5)
      c.closePath()
      c.fillStyle = INK.gold
      c.fill()
      oval(c, 0, 6.6, 3.4, 3.4, INK.gold)
      oval(c, 0, -7.4, 2.6, 2.6, INK.red)
    }
    c.restore()
  }
}
