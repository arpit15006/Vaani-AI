import { describe, expect, it } from "vitest"
import { ACTOR } from "./cast"
import { SnowEngine, type Buzz, type Ledge, type SnowOptions } from "./engine"

const WIDTH = 390
const HEIGHT = 844
const card: Ledge = { id: "card", x: 20, y: 300, width: 350, radius: 24, fade: 1, kind: "perch" }
const ground: Ledge = { id: "ground", x: 16, y: 760, width: 358, radius: 28, fade: 1, kind: "ground" }

/** Runs the snow for a while at 30 frames a second. */
function run(engine: SnowEngine, seconds: number, ledges: Ledge[] = [card, ground]) {
  const from = engine.now
  for (let t = from + 1 / 30; t <= from + seconds; t += 1 / 30) engine.step(t, WIDTH, HEIGHT, ledges)
}

/** Snow that has been falling for a while, on its own (no visitors) unless asked. */
function snowy(options: SnowOptions = {}, ledges: Ledge[] = [card, ground]) {
  const engine = new SnowEngine({ visitors: false, ...options })
  engine.step(0, WIDTH, HEIGHT, ledges)
  run(engine, 45, ledges)
  return engine
}

const driftZone = (engine: SnowEngine, ledge: Ledge) => engine.zones.find((z) => z.target.type === "drift" && z.target.ledge === ledge.id)!
const bodyZone = (engine: SnowEngine, id: number) => engine.zones.find((z) => z.target.type === "body" && z.target.id === id)!

/** A snowball rolled from the card's snow, from one x to another, and left lying there. */
function roll(engine: SnowEngine, from: number, to: number, ledge: Ledge = card) {
  const zone = driftZone(engine, ledge)
  expect(zone).toBeDefined()
  engine.press(zone, from, ledge.y - 3)
  const steps = 20
  for (let i = 1; i <= steps; i++) {
    engine.drag(from + ((to - from) * i) / steps, ledge.y - 4)
    run(engine, 1 / 30)
  }
  run(engine, 0.6) // held still: a drag, not a tap
  engine.release(to, ledge.y - 4, 0, 0)
  run(engine, 1)
}

describe("snow on the ledges", () => {
  it("settles, and builds up to a soft limit", () => {
    const engine = new SnowEngine({ visitors: false })
    engine.step(0, WIDTH, HEIGHT, [card])
    const dusting = engine.depth("card")
    expect(dusting).toBeGreaterThan(0)
    run(engine, 30, [card])
    const after = engine.depth("card")
    expect(after).toBeGreaterThan(dusting * 1.5)
    run(engine, 600, [card])
    expect(engine.depth("card")).toBeLessThan(11)
    expect(engine.depth("card")).toBeGreaterThan(after - 0.2)
  })

  it("leaves a covered ledge alone: no new snow, nothing to take hold of", () => {
    const hidden = { ...card, fade: 0 }
    const engine = new SnowEngine({ visitors: false })
    engine.step(0, WIDTH, HEIGHT, [hidden])
    const before = engine.depth("card")
    run(engine, 30, [hidden])
    expect(engine.depth("card")).toBeCloseTo(before, 5)
    expect(engine.zones).toHaveLength(0)
    expect(engine.hit(200, card.y - 3)).toBeNull()
  })

  it("keeps a ledge's snow while it is off screen", () => {
    const engine = snowy({}, [card])
    const depth = engine.depth("card")
    run(engine, 5, [])
    run(engine, 0.1, [card])
    expect(engine.depth("card")).toBeGreaterThanOrEqual(depth - 0.01)
  })

  it("is thrown off a little by a hard scroll", () => {
    const engine = snowy({}, [card])
    const before = engine.depth("card")
    engine.step(engine.now + 1 / 30, WIDTH, HEIGHT, [{ ...card, y: card.y - 60 }])
    expect(engine.depth("card")).toBeLessThan(before)
    expect(engine.count.grains).toBeGreaterThan(0)
  })
})

describe("snowballs and snowmen", () => {
  it("a press on the snow makes a snowball from it, and rolling it makes it bigger", () => {
    const engine = snowy()
    const before = engine.depth("card")
    const zone = engine.hit(100, card.y - 3)!
    engine.press(zone, 100, card.y - 3)
    expect(engine.count.balls).toBe(1)
    expect(engine.depth("card")).toBeLessThan(before)
    const small = engine.bodyList()[0].radius
    for (let x = 100; x <= 260; x += 8) engine.drag(x, card.y - 4)
    expect(engine.bodyList()[0].radius).toBeGreaterThan(small)
    expect(engine.bodyList()[0].radius).toBeLessThanOrEqual(20)
    expect(engine.lively).toBe(true)
  })

  it("let go over the ledge, it rests there and moves with it", () => {
    const engine = snowy()
    roll(engine, 100, 200)
    const [ball] = engine.bodyList()
    expect(ball.resting).toBe(true)
    engine.step(engine.now + 1 / 30, WIDTH, HEIGHT, [{ ...card, y: card.y - 3 }, ground])
    expect(engine.bodyList()[0].y).toBeCloseTo(ball.y - 3, 0)
  })

  it("a tap on the snow is only a puff: the scoop goes back", () => {
    const engine = snowy()
    const before = engine.depth("card")
    engine.press(engine.hit(150, card.y - 3)!, 150, card.y - 3)
    engine.release(150, card.y - 3, 0, 0)
    expect(engine.count.balls).toBe(0)
    expect(engine.count.grains).toBeGreaterThan(0)
    expect(engine.depth("card")).toBeGreaterThan(before - 0.2)
  })

  it("two snowballs make a snowman, with a success buzz", () => {
    const buzzes: Buzz[] = []
    const engine = snowy({ buzz: (kind) => buzzes.push(kind) })
    roll(engine, 60, 150)
    roll(engine, 330, 250)
    expect(engine.count.balls).toBe(2)
    const [first, second] = engine.bodyList()
    expect(engine.hit(second.x, second.y)?.target).toEqual({ type: "body", id: second.id })
    engine.press(bodyZone(engine, second.id), second.x, second.y)
    run(engine, 0.6)
    engine.drag(first.x + 2, first.y - 4)
    engine.release(first.x + 2, first.y - 4, 0, 0)
    expect(engine.count).toMatchObject({ balls: 0, snowmen: 1 })
    expect(buzzes).toContain("success")
    run(engine, 2)
    expect(engine.bodyList()[0].resting).toBe(true)
    expect(engine.snowmanPerches()).toHaveLength(1)
  })

  it("dropped beside the ledges, it falls, breaks into powder, and is gone", () => {
    const engine = snowy()
    engine.press(engine.hit(340, card.y - 3)!, 340, card.y - 3)
    run(engine, 0.6)
    engine.drag(386, card.y + 40)
    engine.release(386, card.y + 40, 0, 0)
    run(engine, 0.2)
    expect(engine.count.balls).toBe(1)
    run(engine, 2.5)
    expect(engine.count.balls).toBe(0)
    run(engine, 4)
    expect(engine.count.grains).toBe(0)
  })

  it("dropped gently onto another ledge it lands; thrown hard it bursts and its snow joins the drift", () => {
    const gentle = snowy()
    gentle.press(gentle.hit(200, card.y - 3)!, 200, card.y - 3)
    run(gentle, 0.6)
    gentle.drag(200, ground.y - 60)
    gentle.release(200, ground.y - 60, 0, 0)
    run(gentle, 1.5)
    expect(gentle.bodyList()[0]?.resting).toBe(true)

    const hard = snowy()
    hard.press(hard.hit(200, card.y - 3)!, 200, card.y - 3)
    run(hard, 0.6)
    hard.drag(200, ground.y - 60)
    const before = hard.depth("ground")
    hard.release(200, ground.y - 60, 0, 2200)
    run(hard, 0.5)
    expect(hard.count.balls).toBe(0)
    expect(hard.depth("ground")).toBeGreaterThan(before)
  })

  it("never keeps more than ten", () => {
    const engine = snowy()
    for (let i = 0; i < 14; i++) {
      const x = 40 + i * 22
      const zone = engine.hit(x, card.y - 3)
      if (!zone || zone.target.type !== "drift") continue
      engine.press(zone, x, card.y - 3)
      run(engine, 0.6)
      engine.release(x, card.y - 4, 0, 0)
      run(engine, 0.3)
    }
    const { balls, snowmen } = engine.count
    expect(balls + snowmen).toBeLessThanOrEqual(10)
    expect(balls + snowmen).toBeGreaterThan(3)
  })

  it("a second press while one is in hand is ignored, and a cancelled drag lets go", () => {
    const engine = snowy()
    engine.press(engine.hit(100, card.y - 3)!, 100, card.y - 3)
    engine.press(engine.hit(250, card.y - 3)!, 250, card.y - 3)
    expect(engine.count.balls).toBe(1)
    run(engine, 0.6)
    engine.cancel()
    run(engine, 1)
    expect(engine.lively).toBe(false)
    expect(engine.bodyList()[0].resting).toBe(true)
  })

  it("a shake clears the snow and what was built from it", () => {
    const engine = snowy()
    roll(engine, 100, 200)
    engine.shake()
    expect(engine.count.balls).toBe(0)
    expect(engine.depth("card")).toBeLessThan(0.1)
    expect(engine.count.grains).toBeGreaterThan(0)
  })
})

describe("the visitors", () => {
  const fast = (hour: number, ledges: Ledge[] = [card, ground]) => {
    const engine = new SnowEngine({ hurry: true, hour: () => hour })
    engine.step(0, WIDTH, HEIGHT, ledges)
    return engine
  }

  it("come on along the message box one act at a time: penguins, the gingerbread man, the owl", () => {
    const engine = fast(12)
    run(engine, 3)
    expect(engine.cast.state.act).toBe("penguins")
    expect(engine.cast.state.penguins).toHaveLength(2)
    run(engine, 11)
    expect(engine.cast.state.act).toBe("cookie")
    expect(engine.cast.state.penguins).toHaveLength(0)
    run(engine, 11)
    expect(engine.cast.state.act).toBe("owl")
    expect(engine.cast.state.cookie).toBeNull()
  })

  it("walk along a card with room above it, else the message box, and stay away when there's neither", () => {
    const sill: Ledge = { ...card, id: "chip", kind: "sill" }
    const underHeader: Ledge = { ...card, id: "top", y: 70 }
    const walkersAt = (engine: SnowEngine) => engine.zones.filter((z) => z.target.type === "actor" && (z.target.id === 3 || z.target.id === 4)).map((z) => Math.round(z.y + z.height))

    const onCard = fast(12)
    run(onCard, 4)
    expect(onCard.cast.state.penguins).toHaveLength(2)
    for (const feet of walkersAt(onCard)) expect(Math.abs(feet - card.y)).toBeLessThan(16)

    const onBox = fast(12, [underHeader, ground])
    run(onBox, 4, [underHeader, ground])
    expect(walkersAt(onBox)).toHaveLength(2)
    for (const feet of walkersAt(onBox)) expect(Math.abs(feet - ground.y)).toBeLessThan(16)

    const nowhere = fast(12, [sill])
    run(nowhere, 20, [sill])
    expect(nowhere.cast.state.act).toBeNull()
    expect(nowhere.cast.state.penguins).toHaveLength(0)
  })

  it("come on afresh on the message box when their card scrolls away", () => {
    const engine = fast(12)
    run(engine, 4)
    run(engine, 0.1, [ground])
    expect(engine.zones.filter((z) => z.target.type === "actor" && z.target.id === 3)).toHaveLength(0) // fading in
    run(engine, 1, [ground])
    const [zone] = engine.zones.filter((z) => z.target.type === "actor" && z.target.id === 3)
    expect(Math.abs(zone.y + zone.height - ground.y)).toBeLessThan(16)
  })

  it("the owl comes first at night and is awake; by day it dozes until tapped", () => {
    const night = fast(23)
    run(night, 3)
    expect(night.cast.state).toMatchObject({ act: "owl", owlAwake: true })

    const day = fast(12)
    run(day, 25)
    expect(day.cast.state).toMatchObject({ act: "owl", owlAwake: false })
    const zone = day.zones.find((z) => z.target.type === "actor" && z.target.id === ACTOR.owl)!
    day.press(zone, zone.x + 10, zone.y + 10)
    day.release(zone.x + 10, zone.y + 10, 0, 0)
    expect(day.cast.state.owlAwake).toBe(true)
    expect(day.cast.state.bubbles).toContain("Hoo-hoo!")
  })

  it("a penguin jumps when tapped, and lands again", () => {
    const engine = fast(12)
    run(engine, 4)
    engine.cast.poke(ACTOR.penguin, 0)
    expect(engine.cast.state.penguins[0]).toBe("jump")
    run(engine, 1.5)
    expect(engine.cast.state.penguins[0]).not.toBe("jump")
  })

  it("the gingerbread man dodges twice and is caught on the third tap, then runs again", () => {
    const buzzes: Buzz[] = []
    const engine = new SnowEngine({ hurry: true, hour: () => 12, buzz: (kind) => buzzes.push(kind) })
    engine.step(0, WIDTH, HEIGHT, [card, ground])
    run(engine, 14)
    expect(engine.cast.state.act).toBe("cookie")
    engine.cast.poke(ACTOR.cookie, 0)
    expect(engine.cast.state.cookie).toMatchObject({ act: "dodge", catches: 1 })
    expect(engine.cast.state.bubbles).toContain("Can\u2019t catch me!")
    run(engine, 1)
    engine.cast.poke(ACTOR.cookie, 0)
    expect(engine.cast.state.bubbles).toContain("Too slow!")
    run(engine, 1)
    engine.cast.poke(ACTOR.cookie, 0)
    expect(engine.cast.state.cookie).toMatchObject({ act: "caught", catches: 3 })
    expect(engine.cast.state.bubbles).toContain("You got me!")
    expect(buzzes).toContain("success")
    // More taps while he bows change nothing; then he's off again, even though his act's time was up.
    engine.cast.poke(ACTOR.cookie, 0)
    expect(engine.cast.state.cookie).toMatchObject({ act: "caught", catches: 3 })
    run(engine, 3)
    expect(engine.cast.state.act).toBe("cookie")
    run(engine, 3)
    expect(engine.cast.state.cookie?.act ?? "gone").not.toBe("caught")
  })

  it("the robin brings the post to a card, hops about, and flies off again", () => {
    const engine = fast(12, [card])
    run(engine, 4, [card])
    expect(engine.cast.state.robin).not.toBeNull()
    run(engine, 4, [card])
    expect(["idle", "hop", "peck"]).toContain(engine.cast.state.robin)
    engine.cast.poke(ACTOR.robin, 0)
    expect(engine.cast.state.robin).toBe("chirp")
    run(engine, 40, [card])
    // Gone, or already back on another visit: either way it left at least once.
    expect(engine.cast.state.robin === null || engine.cast.state.robin !== "chirp").toBe(true)
  })

  it("the robin leaves when its card scrolls away, and likes a snowman's hat", () => {
    const engine = fast(12, [card])
    run(engine, 5, [card])
    run(engine, 0.2, [])
    expect(engine.cast.state.robin).toBe("flyOut")

    // A snowman on the card, with the visitors about.
    const withMan = snowy({ visitors: true, hurry: true, hour: () => 12 })
    roll(withMan, 60, 150)
    roll(withMan, 330, 250)
    const [first, second] = withMan.bodyList()
    withMan.press(bodyZone(withMan, second.id), second.x, second.y)
    run(withMan, 0.6)
    withMan.drag(first.x, first.y - 4)
    withMan.release(first.x, first.y - 4, 0, 0)
    expect(withMan.count.snowmen).toBe(1)
    let onHat = false
    for (let i = 0; i < 200 && !onHat; i++) {
      run(withMan, 1)
      onHat = withMan.cast.state.robinOnHat && withMan.cast.state.robin === "idle"
    }
    expect(onHat).toBe(true)
  })

  it("Santa's sleigh crosses and drops a present, which lands and opens with a tap", () => {
    const buzzes: Buzz[] = []
    const engine = new SnowEngine({ hurry: true, hour: () => 12, buzz: (kind) => buzzes.push(kind) })
    engine.step(0, WIDTH, HEIGHT, [card, ground])
    run(engine, 3)
    expect(engine.cast.state.sleigh).toBe(true)
    engine.cast.poke(ACTOR.sleigh, 0)
    expect(engine.cast.state.bubbles).toContain("Ho ho ho!")
    run(engine, 9)
    expect(engine.cast.state.sleigh).toBe(false)
    const resting = engine.cast.state.gifts.filter((g) => g === "resting").length
    expect(resting).toBeGreaterThan(0)
    const zone = engine.zones.find((z) => z.target.type === "actor" && z.target.id >= ACTOR.gift)!
    expect(zone).toBeDefined()
    engine.press(zone, zone.x + 8, zone.y + 8)
    engine.release(zone.x + 8, zone.y + 8, 0, 0)
    expect(engine.cast.state.gifts).toContain("opening")
    expect(buzzes).toContain("success")
    run(engine, 2.2)
    expect(engine.cast.state.gifts.filter((g) => g === "resting")).toHaveLength(resting - 1)
  })

  it("a present with nowhere to land bursts into confetti instead of lying about", () => {
    const engine = new SnowEngine({ hurry: true, hour: () => 12 })
    engine.step(0, WIDTH, HEIGHT, [])
    run(engine, 4, [])
    expect(engine.cast.state.sleigh).toBe(true)
    engine.cast.poke(ACTOR.sleigh, 0)
    expect(engine.cast.state.gifts).toEqual(["falling"])
    run(engine, 4, [])
    expect(engine.cast.state.gifts).toHaveLength(0)
  })

  it("taps on visitors who aren't there do nothing", () => {
    const engine = new SnowEngine()
    engine.step(0, WIDTH, HEIGHT, [])
    for (const id of [ACTOR.robin, ACTOR.owl, ACTOR.penguin, ACTOR.cookie, ACTOR.sleigh, ACTOR.gift]) engine.cast.poke(id, 0)
    engine.cast.startle()
    expect(engine.cast.state.bubbles).toHaveLength(0)
  })
})
