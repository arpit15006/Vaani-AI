import SwiftUI
import UIKit

/// Which page the snow is over: each has its own visitor.
enum SnowScene: Equatable { case today, briefings, talk, people, settings }

/// The holiday visitors, standing on the same snow as everything else.
///
/// Today: a robin brings the post, lands on a card (or a snowman's hat), hops and pecks.
/// Briefings: an owl on the tab bar, dozing by day and wide awake at night.
/// People: two penguins who waddle, slide on their bellies, and wave when they meet.
/// Settings: a gingerbread man who runs along the tab bar ("Can't catch me!"), caught on the third tap.
/// Every page: now and then Santa's sleigh crosses and drops a present, opened with a tap.
/// (Talk has Vaani's own Santa hat, see `SantaHat`.)
///
/// Stepped and drawn by `SnowSimulation` once a frame; each visitor answers a tap.
final class SnowCast {
    private unowned let world: SnowSimulation

    private enum ID {
        static let robin = 1
        static let owl = 2
        static let penguin = 3 // and 4
        static let cookie = 5
        static let sleigh = 6
        static let gift = 100 // and up
    }

    private var scene: SnowScene?
    private var robin: Robin?
    private var robinDue = 0.0
    private var owl: Owl?
    private var penguins: [Penguin] = []
    private var cookie: Cookie?
    private var sleigh: Sleigh?
    private var sleighDue: Double?
    private var gifts: [Gift] = []
    private var giftCount = 0
    private var bubbles: [Bubble] = []
    private var secondHoot: Double?
    private var hour = 12
    private var hourReadAt = -100.0

    init(world: SnowSimulation) {
        self.world = world
    }

    // Screenshots and tests (DEBUG): "-snowCastNow YES" brings everyone on at once, "-snowHour 23" sets the
    // owl's clock, and "-snowPoke cookie" taps a visitor every second or so (robin, owl, penguin, cookie, sleigh, gift).
    #if DEBUG
    private static let hurry = UserDefaults.standard.bool(forKey: "snowCastNow")
    private static let forcedHour: Int? = UserDefaults.standard.object(forKey: "snowHour") == nil ? nil : UserDefaults.standard.integer(forKey: "snowHour")
    private static let autoPoke = UserDefaults.standard.string(forKey: "snowPoke")
    private var pokedAt = 0.0

    private func pokeForScreenshots() {
        guard let name = Self.autoPoke, world.clock - pokedAt > 1.3 else { return }
        if pokedAt == 0 {
            pokedAt = world.clock + 1.7 // a moment to arrive first
            return
        }
        pokedAt = world.clock
        switch name {
        case "robin": poke(ID.robin, at: robin?.position ?? .zero)
        case "owl": poke(ID.owl, at: owl?.position ?? .zero)
        case "penguin": poke(ID.penguin, at: .zero)
        case "cookie": poke(ID.cookie, at: CGPoint(x: (cookie?.position.x ?? 0) - 5, y: 0))
        case "sleigh": poke(ID.sleigh, at: .zero)
        case "gift":
            let lying = gifts.first { gift in
                if case .resting = gift.place { return gift.t > 0.8 }
                return false
            }
            if let lying { poke(lying.id, at: lying.position) }
        default: break
        }
    }
    #else
    private static let hurry = false
    private static let forcedHour: Int? = nil
    #endif

    private func pace(_ seconds: Double) -> Double { Self.hurry ? seconds * 0.15 : seconds }

    // MARK: Each frame

    func step(_ dt: Double, scene current: SnowScene) {
        let now = world.clock
        if current != scene {
            // Another page: its own visitor; the others go home.
            scene = current
            robin = nil
            owl = nil
            penguins = []
            cookie = nil
            bubbles.removeAll()
            robinDue = now + pace(8)
        }
        if now - hourReadAt > 20 {
            hourReadAt = now
            hour = Self.forcedHour ?? Calendar.current.component(.hour, from: .now)
        }
        stepSleigh(dt)
        stepGifts(dt)
        switch current {
        case .today: stepRobin(dt)
        case .briefings: stepOwl()
        case .people: stepPenguins(dt)
        case .settings: stepCookie(dt)
        case .talk: break
        }
        bubbles.removeAll { now > $0.until }
        #if DEBUG
        pokeForScreenshots()
        #endif
        if let at = secondHoot, now >= at {
            secondHoot = nil
            SnowHaptics.play(SnowHaptics.soft, 0.55)
        }
    }

    func draw(in context: inout GraphicsContext, dark: Bool) {
        for gift in gifts where gift.shown { drawGift(gift, dark: dark, in: &context) }
        if let owl, owl.shown { drawOwl(owl, dark: dark, in: &context) }
        for penguin in penguins where penguin.shown { drawPenguin(penguin, dark: dark, in: &context) }
        if let cookie, cookie.shown { drawCookie(cookie, dark: dark, in: &context) }
        if let robin { drawRobin(robin, dark: dark, in: &context) }
        if let sleigh { drawSleigh(sleigh, in: &context) }
        drawBubbles(dark: dark, in: &context)
    }

    /// Where each visitor can be tapped.
    func zones() -> [SnowZone] {
        var zones: [SnowZone] = []
        // Snapped to a coarse grid, so a walking visitor doesn't hand SwiftUI a new zone every frame.
        func add(_ id: Int, x: Double, y: Double, width: Double, height: Double) {
            let grid = 8.0
            let x0 = (x / grid).rounded(.down) * grid
            let y0 = (y / grid).rounded(.down) * grid
            let x1 = ((x + width) / grid).rounded(.up) * grid
            let y1 = ((y + height) / grid).rounded(.up) * grid
            zones.append(SnowZone(id: "actor-\(id)", target: .actor(id), rect: CGRect(x: x0, y: y0, width: x1 - x0, height: y1 - y0), round: false))
        }
        if let robin, robin.act != .flyIn, robin.act != .flyOut {
            add(ID.robin, x: Double(robin.position.x) - 14, y: Double(robin.position.y) - 26, width: 28, height: 30)
        }
        if let owl, owl.shown {
            add(ID.owl, x: Double(owl.position.x) - 15, y: Double(owl.position.y) - 36, width: 30, height: 38)
        }
        for penguin in penguins where penguin.shown {
            add(penguin.id, x: Double(penguin.position.x) - 13, y: Double(penguin.position.y) - 30 - penguin.lift, width: 26, height: 32)
        }
        if let cookie, cookie.shown {
            add(ID.cookie, x: Double(cookie.position.x) - 15, y: Double(cookie.position.y) - 34 - cookie.lift, width: 30, height: 36)
        }
        if let sleigh {
            add(ID.sleigh, x: Double(sleigh.position.x) - 56, y: Double(sleigh.position.y) - 26, width: 112, height: 44)
        }
        for gift in gifts where gift.shown {
            if case .resting = gift.place {
                add(gift.id, x: Double(gift.position.x) - 13, y: Double(gift.position.y) - 24, width: 26, height: 26)
            }
        }
        return zones
    }

    /// A tap on a visitor.
    func poke(_ id: Int, at point: CGPoint) {
        let now = world.clock
        switch id {
        case ID.robin:
            guard var bird = robin, bird.act == .idle || bird.act == .hop || bird.act == .peck else { return }
            bird.act = .chirp
            bird.t = 0
            bird.leaveAt = max(bird.leaveAt, now + 5)
            robin = bird
            heart(at: CGPoint(x: Double(bird.position.x), y: Double(bird.position.y) - 22))
            SnowHaptics.play(SnowHaptics.light, 0.7)
        case ID.owl:
            guard var bird = owl else { return }
            bird.startledAt = now
            bird.awakeUntil = now + 10
            owl = bird
            say(Text("Hoo-hoo!"), at: CGPoint(x: Double(bird.position.x), y: Double(bird.position.y) - 50))
            SnowHaptics.play(SnowHaptics.soft, 0.85)
            secondHoot = now + 0.24
        case ID.penguin, ID.penguin + 1:
            guard let i = penguins.firstIndex(where: { $0.id == id }), penguins[i].act != .jump else { return }
            penguins[i].act = .jump
            penguins[i].t = 0
            penguins[i].vy = -250
            penguins[i].lift = 0.01
            SnowHaptics.play(SnowHaptics.light, 0.75)
        case ID.cookie:
            guard var man = cookie, man.act != .caught else { return }
            man.catches += 1
            man.t = 0
            let above = CGPoint(x: Double(man.position.x), y: Double(man.position.y) - 48)
            if man.catches >= 3 {
                man.act = .caught
                man.lift = 0
                say(Text("You got me!"), at: above, for: 2.2)
                confetti(at: CGPoint(x: Double(man.position.x), y: Double(man.position.y) - 20), count: 26)
                SnowHaptics.notice.notificationOccurred(.success)
            } else {
                man.act = .dodge
                man.facing = Double(point.x) < Double(man.position.x) ? 1 : -1
                man.vy = -270
                man.lift = 0.01
                say(man.catches == 1 ? Text("Can\u{2019}t catch me!") : Text("Too slow!"), at: above)
                SnowHaptics.play(SnowHaptics.rigid, 0.6)
            }
            cookie = man
        case ID.sleigh:
            guard var flying = sleigh else { return }
            say(Text("Ho ho ho!"), at: CGPoint(x: Double(flying.position.x), y: Double(flying.position.y) - 34))
            SnowHaptics.play(SnowHaptics.soft, 0.8)
            if flying.dropped < 3 {
                flying.dropped += 1
                drop(from: flying)
            }
            sleigh = flying
        default:
            guard let i = gifts.firstIndex(where: { $0.id == id }), case .resting = gifts[i].place else { return }
            gifts[i].place = .opening
            gifts[i].t = 0
            confetti(at: CGPoint(x: Double(gifts[i].position.x), y: Double(gifts[i].position.y) - 12), count: 22)
            SnowHaptics.notice.notificationOccurred(.success)
        }
    }

    /// The phone was shaken: the robin takes off, and everyone else jumps.
    func startle() {
        if var bird = robin, bird.act != .flyIn, bird.act != .flyOut {
            leave(&bird)
            robin = bird
        }
        for i in penguins.indices where penguins[i].act != .jump {
            penguins[i].act = .jump
            penguins[i].t = 0
            penguins[i].vy = -230
            penguins[i].lift = 0.01
        }
        if var man = cookie, man.act == .run || man.act == .rest {
            man.act = .dodge
            man.vy = -240
            man.lift = 0.01
            cookie = man
        }
        if var bird = owl {
            bird.startledAt = world.clock
            bird.awakeUntil = world.clock + 8
            owl = bird
        }
    }

    // MARK: Standing on the snow

    private func ledge(_ id: UUID?) -> SnowSimulation.Ledge? {
        guard let id else { return nil }
        return world.ledges.first { $0.id == id }
    }

    /// Where feet stand on a ledge: on its snow, sunk in a touch.
    private func foot(_ ledge: SnowSimulation.Ledge, _ along: Double) -> CGPoint? {
        let x = Double(ledge.rect.minX) + along
        guard let y = world.snowTop(on: ledge.id, at: x) else { return nil }
        return CGPoint(x: x, y: y + 1.5)
    }

    /// The tab bar, or failing that a wide card: somewhere to walk up and down.
    private var promenade: SnowSimulation.Ledge? {
        world.ledges.first { $0.isBar } ?? world.ledges.first { $0.fade > 0.9 && $0.rect.width > 200 }
    }

    private func puff(at point: CGPoint, count: Int) {
        for _ in 0..<count {
            let velocity = CGVector(dx: (world.random() - 0.5) * 90, dy: -30 - world.random() * 70)
            world.sprinkle(at: point, velocity: velocity, life: 0.4 + world.random() * 0.4, size: 0.7 + world.random() * 1.1, tint: .snow)
        }
    }

    private func heart(at point: CGPoint) {
        let velocity = CGVector(dx: (world.random() - 0.5) * 16, dy: -26)
        world.sprinkle(at: point, velocity: velocity, life: 1.5, size: 3.4, tint: .heart)
    }

    private func confetti(at point: CGPoint, count: Int) {
        let tints: [SnowTint] = [.red, .green, .gold, .blue, .sparkle]
        for i in 0..<count {
            let angle = -Double.pi * (0.1 + 0.8 * world.random())
            let speed = 90 + world.random() * 190
            let velocity = CGVector(dx: cos(angle) * speed, dy: sin(angle) * speed)
            world.sprinkle(at: point, velocity: velocity, life: 1.0 + world.random() * 0.8, size: 1.4 + world.random() * 1.4, tint: tints[i % tints.count])
        }
    }

    // MARK: Robin (Today)

    private struct Robin {
        enum Act { case flyIn, idle, hop, peck, chirp, flyOut }

        var act = Act.flyIn
        var t = 0.0
        var ledge: UUID?
        var along = 0.0
        /// Perched on this snowman's hat instead of a ledge.
        var hat: Int?
        var from: CGPoint
        var to = CGPoint.zero
        var position: CGPoint
        var facing: Double
        var hopFrom = 0.0
        var hopTo = 0.0
        var pecks = 0
        var leaveAt: Double
        var nextAt = 0.0
        /// Where along the ledge its letter lies, once delivered.
        var letter: Double?
    }

    private func stepRobin(_ dt: Double) {
        let now = world.clock
        guard var bird = robin else {
            if now >= robinDue {
                robin = arriving(now)
                if robin == nil { robinDue = now + 2 }
            }
            return
        }
        bird.t += dt
        let spot = perch(of: bird)
        switch bird.act {
        case .flyIn:
            // Its landing place went (scrolled away, the snowman picked up): another time.
            guard let target = spot else {
                robin = nil
                robinDue = now + pace(8)
                return
            }
            let u = min(1, bird.t / 1.7)
            let eased = 1 - pow(1 - u, 2.2)
            let control = CGPoint(x: (Double(bird.from.x) + Double(target.x)) / 2, y: min(Double(bird.from.y), Double(target.y)) - 40)
            bird.position = bezier(bird.from, control, target, eased)
            bird.facing = target.x >= bird.from.x ? 1 : -1
            if u >= 1 {
                bird.act = .idle
                bird.t = 0
                bird.nextAt = now + 0.9
                if bird.hat == nil, let home = ledge(bird.ledge) {
                    // The post is delivered: the letter lies in the snow beside it.
                    bird.letter = min(max(bird.along + bird.facing * 15, 16), Double(home.rect.width) - 16)
                    puff(at: target, count: 4)
                }
                SnowHaptics.play(SnowHaptics.soft, 0.3)
            }
        case .flyOut:
            let u = min(1, bird.t / 1.3)
            let control = CGPoint(x: Double(bird.from.x) + bird.facing * 30, y: Double(bird.from.y) - 70)
            bird.position = bezier(bird.from, control, bird.to, u * u)
            if u >= 1 {
                robin = nil
                robinDue = now + pace(18 + world.random() * 20)
                return
            }
        case .idle, .hop, .peck, .chirp:
            guard let here = spot else {
                leave(&bird)
                break
            }
            bird.position = here
            switch bird.act {
            case .hop:
                let u = min(1, bird.t / 0.26)
                bird.along = bird.hopFrom + (bird.hopTo - bird.hopFrom) * u
                if let landing = perch(of: bird) {
                    bird.position = CGPoint(x: Double(landing.x), y: Double(landing.y) - 8 * sin(u * .pi))
                }
                if u >= 1 {
                    bird.act = .idle
                    bird.t = 0
                }
            case .peck:
                // Two dips, each flicking up a little snow.
                let due = bird.t >= 0.56 ? 2 : bird.t >= 0.11 ? 1 : 0
                if due > bird.pecks {
                    bird.pecks = due
                    puff(at: CGPoint(x: Double(here.x) + bird.facing * 9, y: Double(here.y) - 1), count: 3)
                }
                if bird.t >= 0.9 {
                    bird.act = .idle
                    bird.t = 0
                }
            case .chirp:
                let u = min(1, bird.t / 0.5)
                bird.position = CGPoint(x: Double(here.x), y: Double(here.y) - 13 * sin(u * .pi))
                if u >= 1 {
                    bird.act = .idle
                    bird.t = 0
                }
            default:
                if now >= bird.leaveAt {
                    leave(&bird)
                } else if now >= bird.nextAt {
                    bird.nextAt = now + 0.8 + world.random() * 1.6
                    let roll = world.random()
                    if bird.hat != nil || roll > 0.75 {
                        bird.facing = -bird.facing
                    } else if roll < 0.45, let home = ledge(bird.ledge) {
                        let step = (12 + world.random() * 14) * (world.random() < 0.5 ? -1 : 1)
                        let to = min(max(bird.along + step, 22), Double(home.rect.width) - 22)
                        bird.facing = to >= bird.along ? 1 : -1
                        bird.hopFrom = bird.along
                        bird.hopTo = to
                        bird.act = .hop
                        bird.t = 0
                    } else {
                        bird.act = .peck
                        bird.t = 0
                        bird.pecks = 0
                    }
                }
            }
        }
        robin = bird
    }

    /// A robin on its way: to a snowman's hat if there is one (usually), or else to a card with snow on it.
    private func arriving(_ now: Double) -> Robin? {
        let width = Double(world.bounds.width)
        let fromLeft = world.random() < 0.5
        let stay = 1.7 + 14 + world.random() * 8
        func start(above target: CGPoint) -> CGPoint {
            CGPoint(x: fromLeft ? -30 : width + 30, y: max(30, Double(target.y) - 130 - world.random() * 70))
        }
        if let man = world.snowmanPerches.first, world.random() < 0.7 {
            let from = start(above: man.top)
            return Robin(hat: man.id, from: from, position: from, facing: fromLeft ? 1 : -1, leaveAt: now + stay)
        }
        guard let home = world.ledges.first(where: { !$0.isBar && $0.fade > 0.9 }) ?? world.ledges.first(where: { $0.fade > 0.9 }) else { return nil }
        let along = 40 + world.random() * max(1, Double(home.rect.width) - 80)
        guard let target = foot(home, along) else { return nil }
        let from = start(above: target)
        return Robin(ledge: home.id, along: along, from: from, position: from, facing: fromLeft ? 1 : -1, leaveAt: now + stay)
    }

    private func perch(of bird: Robin) -> CGPoint? {
        if let hat = bird.hat { return world.snowmanPerch(hat) }
        guard let home = ledge(bird.ledge), home.fade > 0.3 else { return nil }
        return foot(home, bird.along)
    }

    private func leave(_ bird: inout Robin) {
        bird.act = .flyOut
        bird.t = 0
        bird.from = bird.position
        let width = Double(world.bounds.width)
        bird.to = CGPoint(x: bird.facing > 0 ? width + 40 : -40, y: Double(bird.position.y) - 170)
    }

    // MARK: Owl (Briefings)

    private struct Owl {
        var ledge: UUID
        var along: Double
        var position = CGPoint.zero
        var shown = false
        var fade = 1.0
        /// Woken by a tap, in the daytime.
        var awakeUntil = 0.0
        var startledAt = -100.0
        var look = 0.0
        var nextLook = 0.0
    }

    private var isNight: Bool { hour >= 19 || hour < 6 }

    private func stepOwl() {
        let now = world.clock
        if owl == nil || ledge(owl?.ledge) == nil {
            // On the tab bar, above the Briefings tab; without one, the corner of a card.
            if let bar = world.ledges.first(where: { $0.isBar }) {
                owl = Owl(ledge: bar.id, along: Double(bar.rect.width) * 0.3)
            } else if let card = world.ledges.first(where: { $0.fade > 0.9 }) {
                owl = Owl(ledge: card.id, along: Double(card.rect.width) - 36)
            } else {
                owl = nil
            }
        }
        guard var bird = owl, let home = ledge(bird.ledge), let spot = foot(home, bird.along) else { return }
        bird.position = spot
        bird.fade = home.fade
        bird.shown = home.fade > 0.05
        if now >= bird.nextLook {
            bird.nextLook = now + 2 + world.random() * 3
            let roll = world.random()
            bird.look = roll < 0.3 ? -1 : roll < 0.6 ? 1 : 0
        }
        owl = bird
    }

    // MARK: Penguins (People)

    private struct Penguin {
        enum Act { case walk, pause, slide, greet, jump }

        let id: Int
        /// 0: a red scarf. 1: a green bobble hat.
        let style: Int
        var ledge: UUID
        var along: Double
        var facing: Double
        var act = Act.walk
        var t = 0.0
        var until: Double
        var slideSpeed = 0.0
        var lift = 0.0
        var vy = 0.0
        var greetedAt = -100.0
        var position = CGPoint.zero
        var shown = false
        var fade = 1.0
    }

    private func stepPenguins(_ dt: Double) {
        let now = world.clock
        guard let home = promenade else {
            penguins = []
            return
        }
        let width = Double(home.rect.width)
        if penguins.count != 2 || penguins[0].ledge != home.id {
            penguins = [
                Penguin(id: ID.penguin, style: 0, ledge: home.id, along: width * 0.22, facing: 1, until: now + 3),
                Penguin(id: ID.penguin + 1, style: 1, ledge: home.id, along: width * 0.78, facing: -1, until: now + 4),
            ]
        }
        let low = 28.0
        let high = width - 28
        for i in penguins.indices {
            var bird = penguins[i]
            bird.t += dt
            switch bird.act {
            case .walk:
                bird.along += bird.facing * 16 * dt
                if bird.along < low {
                    bird.along = low
                    bird.facing = 1
                } else if bird.along > high {
                    bird.along = high
                    bird.facing = -1
                }
                if now >= bird.until {
                    let room = bird.facing > 0 ? high - bird.along : bird.along - low
                    bird.t = 0
                    if world.random() < 0.35, room > 90 {
                        // A run-up and a slide on its belly.
                        bird.act = .slide
                        bird.slideSpeed = 100
                    } else {
                        bird.act = .pause
                        bird.until = now + 1 + world.random() * 1.4
                    }
                }
            case .pause:
                if now >= bird.until {
                    if world.random() < 0.4 { bird.facing = -bird.facing }
                    bird.act = .walk
                    bird.t = 0
                    bird.until = now + 3 + world.random() * 4
                }
            case .slide:
                bird.along += bird.facing * bird.slideSpeed * dt
                bird.slideSpeed -= 70 * dt
                let x = Double(home.rect.minX) + bird.along
                // It leaves a groove in the snow, and a little spray behind.
                world.dig(on: home.id, at: x, halfWidth: 6, amount: 2.4 * dt)
                if world.random() < 0.5, let y = world.snowTop(on: home.id, at: x) {
                    let velocity = CGVector(dx: -bird.facing * (20 + world.random() * 40), dy: -20 - world.random() * 40)
                    world.sprinkle(at: CGPoint(x: x - bird.facing * 8, y: y), velocity: velocity, life: 0.4 + world.random() * 0.3, size: 0.7 + world.random(), tint: .snow)
                }
                if bird.slideSpeed < 14 || bird.along < low || bird.along > high {
                    bird.along = min(max(bird.along, low), high)
                    bird.act = .pause
                    bird.t = 0
                    bird.until = now + 0.8
                }
            case .greet:
                if now >= bird.until {
                    bird.facing = -bird.facing
                    bird.act = .walk
                    bird.t = 0
                    bird.until = now + 4 + world.random() * 3
                }
            case .jump:
                bird.vy += 900 * dt
                bird.lift -= bird.vy * dt
                if bird.lift <= 0 {
                    bird.lift = 0
                    bird.act = .pause
                    bird.t = 0
                    bird.until = now + 0.5
                    if let spot = foot(home, bird.along) { puff(at: spot, count: 4) }
                }
            }
            if let spot = foot(home, bird.along) {
                bird.position = spot
                bird.fade = home.fade
                bird.shown = home.fade > 0.05
            } else {
                bird.shown = false
            }
            penguins[i] = bird
        }

        // They meet: both stop, wave, and a heart goes up.
        let first = penguins[0]
        let second = penguins[1]
        let apart = abs(first.along - second.along)
        func free(_ bird: Penguin) -> Bool {
            (bird.act == .walk || bird.act == .pause) && now - bird.greetedAt > 14
        }
        if apart < 30, apart > 14, free(first), free(second) {
            for i in 0...1 {
                let other = penguins[1 - i]
                penguins[i].act = .greet
                penguins[i].t = 0
                penguins[i].until = now + 2
                penguins[i].greetedAt = now
                penguins[i].facing = other.along > penguins[i].along ? 1 : -1
            }
            let middle = (Double(first.position.x) + Double(second.position.x)) / 2
            heart(at: CGPoint(x: middle, y: Double(first.position.y) - 34))
        }
    }

    // MARK: Gingerbread man (Settings)

    private struct Cookie {
        enum Act { case run, rest, dodge, caught }

        var ledge: UUID
        var along: Double
        var facing = 1.0
        var act = Act.run
        var t = 0.0
        var until: Double
        var stride = 0.0
        var lift = 0.0
        var vy = 0.0
        /// Taps so far: he's caught on the third.
        var catches = 0
        var position = CGPoint.zero
        var shown = false
        var fade = 1.0
    }

    private func stepCookie(_ dt: Double) {
        let now = world.clock
        guard let home = promenade else {
            cookie = nil
            return
        }
        let width = Double(home.rect.width)
        if cookie == nil || cookie?.ledge != home.id {
            cookie = Cookie(ledge: home.id, along: width * 0.5, until: now + 4)
        }
        guard var man = cookie else { return }
        let low = 30.0
        let high = width - 30
        man.t += dt
        func turnAtTheEnds() {
            if man.along < low {
                man.along = low
                man.facing = 1
            } else if man.along > high {
                man.along = high
                man.facing = -1
            }
        }
        switch man.act {
        case .run:
            man.along += man.facing * 44 * dt
            man.stride += dt * 12
            turnAtTheEnds()
            if now >= man.until {
                // A breather: the moment to catch him.
                man.act = .rest
                man.t = 0
                man.until = now + 1.2 + world.random()
            }
        case .rest:
            if now >= man.until {
                man.act = .run
                man.t = 0
                man.until = now + 5 + world.random() * 4
            }
        case .dodge:
            man.along += man.facing * 100 * dt
            man.stride += dt * 18
            turnAtTheEnds()
            man.vy += 950 * dt
            man.lift -= man.vy * dt
            if man.lift <= 0 {
                man.lift = 0
                man.act = .run
                man.t = 0
                man.until = now + 4
                if let spot = foot(home, man.along) { puff(at: spot, count: 4) }
            }
        case .caught:
            // A few happy hops with his candy cane, then off he runs again.
            man.lift = man.t < 1.6 ? abs(sin(man.t * 7)) * 5 : 0
            if man.t >= 4.5 {
                man.catches = 0
                man.act = .run
                man.t = 0
                man.until = now + 5
            }
        }
        if let spot = foot(home, man.along) {
            man.position = spot
            man.fade = home.fade
            man.shown = home.fade > 0.05
        } else {
            man.shown = false
        }
        cookie = man
    }

    // MARK: Santa's sleigh and the presents (every page)

    private struct Sleigh {
        var t = 0.0
        let duration: Double
        let direction: Double
        let baseY: Double
        /// How far across it lets a present go on its own.
        let dropAt: Double
        var position = CGPoint.zero
        var dropped = 0
        var autoDropped = false
    }

    private struct Gift {
        enum Place: Equatable {
            case falling
            case resting(UUID, Double)
            case opening
        }

        let id: Int
        let paper: Int
        let surprise: Int
        var position: CGPoint
        var velocity: CGVector
        var place = Place.falling
        var t = 0.0
        var squash = 0.0
        var tilt = 0.0
        var shown = true
        var fade = 1.0
    }

    private func stepSleigh(_ dt: Double) {
        let now = world.clock
        guard var flying = sleigh else {
            if sleighDue == nil { sleighDue = now + pace(14) }
            if let due = sleighDue, now >= due, world.bounds.width > 0 {
                sleigh = Sleigh(
                    duration: 7.5,
                    direction: world.random() < 0.5 ? 1 : -1,
                    baseY: world.topEdge + 60 + world.random() * 40,
                    dropAt: 0.3 + world.random() * 0.4
                )
            }
            return
        }
        flying.t += dt
        let u = flying.t / flying.duration
        let width = Double(world.bounds.width)
        let travel = (width + 240) * u
        let x = flying.direction > 0 ? -120 + travel : width + 120 - travel
        let y = flying.baseY - 34 * sin(u * .pi) + 3 * sin(flying.t * 5)
        flying.position = CGPoint(x: x, y: y)
        // Stardust behind the runners.
        for _ in 0..<2 {
            let at = CGPoint(x: x - flying.direction * (44 + world.random() * 10), y: y + 6 + world.random() * 6)
            let velocity = CGVector(dx: -flying.direction * (10 + world.random() * 30), dy: 10 + world.random() * 30)
            world.sprinkle(at: at, velocity: velocity, life: 0.5 + world.random() * 0.6, size: 0.7 + world.random() * 1.1, tint: world.random() < 0.6 ? .sparkle : .snow)
        }
        if !flying.autoDropped, u >= flying.dropAt {
            flying.autoDropped = true
            if world.ledges.contains(where: { $0.fade > 0.5 }) { drop(from: flying) }
        }
        if u >= 1 {
            sleigh = nil
            sleighDue = now + pace(75 + world.random() * 45)
        } else {
            sleigh = flying
        }
    }

    private func drop(from flying: Sleigh) {
        // At most five lying about: the oldest makes way.
        if gifts.count >= 5, let i = gifts.firstIndex(where: { $0.place != .opening }) { gifts.remove(at: i) }
        let at = CGPoint(x: Double(flying.position.x) - flying.direction * 36, y: Double(flying.position.y) + 4)
        let velocity = CGVector(dx: flying.direction * 30, dy: 10)
        gifts.append(Gift(id: ID.gift + giftCount, paper: giftCount % 4, surprise: Int(world.random() * 4) % 4, position: at, velocity: velocity))
        giftCount += 1
    }

    private func stepGifts(_ dt: Double) {
        guard !gifts.isEmpty else { return }
        let height = Double(world.bounds.height)
        var kept: [Gift] = []
        for var gift in gifts {
            gift.t += dt
            gift.squash = max(0, gift.squash - dt * 3)
            switch gift.place {
            case .falling:
                let before = Double(gift.position.y)
                gift.velocity.dy += 640 * dt
                let x = Double(gift.position.x) + Double(gift.velocity.dx) * dt
                let after = before + Double(gift.velocity.dy) * dt
                gift.position = CGPoint(x: x, y: after)
                gift.tilt = 0.25 * sin(gift.t * 7)
                for home in world.ledges where home.fade > 0.5 {
                    let along = x - Double(home.rect.minX)
                    guard along > 14, along < Double(home.rect.width) - 14, let top = world.snowTop(on: home.id, at: x) else { continue }
                    if before <= top + 6, after >= top {
                        gift.place = .resting(home.id, along)
                        gift.t = 0
                        gift.squash = 1
                        gift.tilt = 0
                        gift.position = CGPoint(x: x, y: top + 1)
                        puff(at: gift.position, count: 5)
                        SnowHaptics.play(SnowHaptics.soft, 0.5)
                        break
                    }
                }
                // Missed every ledge: it bursts open on the way down.
                if gift.place == .falling, after > min(world.bottomEdge + 24, height + 30) {
                    confetti(at: gift.position, count: 16)
                    SnowHaptics.play(SnowHaptics.light, 0.5)
                    continue
                }
            case let .resting(id, along):
                if let home = ledge(id), let spot = foot(home, along) {
                    gift.position = spot
                    gift.fade = home.fade
                    gift.shown = home.fade > 0.05
                } else {
                    gift.shown = false
                }
            case .opening:
                if gift.t > 1.9 { continue }
            }
            kept.append(gift)
        }
        gifts = kept
    }

    // MARK: Speech

    private struct Bubble {
        let text: Text
        let at: CGPoint
        let from: Double
        let until: Double
    }

    private func say(_ text: Text, at point: CGPoint, for seconds: Double = 1.5) {
        // One at a time in any one place.
        bubbles.removeAll { abs(Double($0.at.x) - Double(point.x)) < 90 && abs(Double($0.at.y) - Double(point.y)) < 40 }
        bubbles.append(Bubble(text: text, at: point, from: world.clock, until: world.clock + seconds))
    }

    private func drawBubbles(dark: Bool, in context: inout GraphicsContext) {
        let now = world.clock
        let width = Double(world.bounds.width)
        for bubble in bubbles {
            let age = now - bubble.from
            let alpha = min(1, age / 0.15) * min(1, (bubble.until - now) / 0.3)
            let text = context.resolve(bubble.text.font(Theme.sans(12, .semibold)).foregroundStyle(dark ? Color.black : Color.white))
            let size = text.measure(in: CGSize(width: 240, height: 40))
            let w = Double(size.width) + 18
            let h = Double(size.height) + 9
            let x = min(max(Double(bubble.at.x), w / 2 + 8), width - w / 2 - 8)
            let y = max(Double(bubble.at.y) - min(1, age / 0.2) * 6, world.topEdge - 30)
            var layer = context
            layer.opacity = max(0, alpha)
            layer.fill(box(x - w / 2, y - h / 2, w, h, h / 2), with: .color(dark ? .white : Color(white: 0.12)))
            layer.draw(text, at: CGPoint(x: x, y: y), anchor: .center)
        }
    }

    // MARK: Drawing

    /// A visitor on the ground: a soft shadow under it, drawn from its feet, mirrored to face the way it's going.
    private func grounded(_ context: inout GraphicsContext, at point: CGPoint, facing: Double, dark: Bool, alpha: Double = 1, _ body: (inout GraphicsContext) -> Void) {
        context.drawLayer { layer in
            layer.opacity = alpha
            layer.addFilter(.shadow(color: .black.opacity(dark ? 0.45 : 0.2), radius: 1.6, y: 1))
            layer.translateBy(x: point.x, y: point.y)
            layer.scaleBy(x: facing, y: 1)
            body(&layer)
        }
    }

    private func drawLetter(in context: inout GraphicsContext, x: Double, y: Double, angle: Double, scale: Double, alpha: Double) {
        var paper = context
        paper.opacity = context.opacity * alpha
        paper.translateBy(x: x, y: y)
        paper.rotate(by: .radians(angle))
        paper.scaleBy(x: scale, y: scale)
        let envelope = box(-5, -3.4, 10, 6.8, 1)
        let edge = Color(red: 0.58, green: 0.6, blue: 0.7)
        paper.fill(envelope, with: .color(Ink.cream))
        paper.stroke(envelope, with: .color(edge), lineWidth: 0.5)
        paper.stroke(poly([(-5, -3.4), (0, 0.5), (5, -3.4)], closed: false), with: .color(edge), lineWidth: 0.5)
        paper.fill(snowHeart(at: CGPoint(x: 0, y: 0.5), size: 1.3), with: .color(Ink.red))
    }

    private func drawRobin(_ bird: Robin, dark: Bool, in context: inout GraphicsContext) {
        let now = world.clock
        let inAir = bird.act == .flyIn || bird.act == .flyOut
        let flapping = inAir || bird.act == .chirp || bird.act == .hop
        // The letter it brought, lying in the snow.
        if let along = bird.letter, let home = ledge(bird.ledge), let spot = foot(home, along) {
            let alpha = (bird.act == .flyOut ? max(0, 1 - bird.t / 0.8) : 1) * home.fade
            drawLetter(in: &context, x: Double(spot.x), y: Double(spot.y) - 3.6, angle: -0.18, scale: 1, alpha: alpha)
        }
        let bend = bird.act == .peck ? max(0, sin(bird.t / 0.45 * 2 * .pi)) * 0.75 : 0
        let carrying = bird.letter == nil && (bird.act == .flyIn || bird.hat != nil)
        let fade = bird.hat == nil ? (ledge(bird.ledge)?.fade ?? 1) : 1
        grounded(&context, at: bird.position, facing: bird.facing, dark: dark, alpha: inAir ? 1 : fade) { g in
            if !inAir {
                let leg = Color(red: 0.5, green: 0.3, blue: 0.2)
                g.stroke(poly([(-1.6, 0), (-1.6, -4.5)], closed: false), with: .color(leg), lineWidth: 0.9)
                g.stroke(poly([(2, 0), (2, -4.5)], closed: false), with: .color(leg), lineWidth: 0.9)
            }
            g.translateBy(x: 0, y: -5)
            g.rotate(by: .radians(bend + (inAir ? -0.2 : 0)))
            g.fill(poly([(-6, 1), (-13.5, -2.5), (-12.5, 1.8), (-6, 3.6)]), with: .color(Ink.robinDark))
            g.fill(oval(0, -0.8, 15, 11.5), with: .color(Ink.robin))
            g.fill(oval(1.2, 3.2, 8.5, 4.4), with: .color(Ink.cream))
            g.fill(oval(3.4, 0.2, 9.4, 8.8), with: .color(Ink.breast))
            g.fill(oval(5.2, -6.6, 9.4, 9), with: .color(Ink.robin))
            g.fill(oval(6.9, -5.3, 6.2, 6), with: .color(Ink.breast))
            g.fill(oval(6.9, -7.7, 2, 2), with: .color(Ink.coal))
            g.fill(oval(7.3, -8.1, 0.7, 0.7), with: .color(.white))
            g.fill(poly([(9.4, -7.1), (13.2, -6), (9.4, -5)]), with: .color(Ink.beak))
            if flapping {
                var wing = g
                wing.translateBy(x: -1, y: -3)
                wing.rotate(by: .radians(0.45 + sin(now * 34) * 0.95))
                wing.fill(oval(-5.5, -1.2, 12.5, 6.4), with: .color(Ink.robinDark))
            } else {
                g.fill(oval(-2.2, -0.4, 9.8, 6.6), with: .color(Ink.robinDark))
            }
            if carrying {
                drawLetter(in: &g, x: 15.6, y: -5.2, angle: 0.15, scale: 0.8, alpha: 1)
            }
        }
    }

    private func drawOwl(_ bird: Owl, dark: Bool, in context: inout GraphicsContext) {
        let now = world.clock
        let sinceStartle = now - bird.startledAt
        let awake = isNight || now < bird.awakeUntil
        let startled = sinceStartle < 1.1
        // A blink every few seconds, when awake.
        let blinking = awake && !startled && (now + 1.3).truncatingRemainder(dividingBy: 3.4) < 0.13
        let spin = sinceStartle < 0.7 ? 2 * Double.pi * (1 - pow(1 - sinceStartle / 0.7, 3)) : 0
        let breath = 1 + 0.025 * sin(now * (awake ? 2.2 : 1.3))
        grounded(&context, at: bird.position, facing: 1, dark: dark, alpha: bird.fade) { g in
            g.fill(oval(-3.6, -0.8, 4.6, 2.6), with: .color(Ink.orange))
            g.fill(oval(3.6, -0.8, 4.6, 2.6), with: .color(Ink.orange))
            var body = g
            body.scaleBy(x: 1, y: breath)
            body.fill(oval(-9.4, -10.5, 6.4, 15), with: .color(Ink.owlDark))
            body.fill(oval(9.4, -10.5, 6.4, 15), with: .color(Ink.owlDark))
            body.fill(oval(0, -11.5, 21, 22), with: .color(Ink.owl))
            body.fill(oval(0, -8.8, 13, 14.5), with: .color(Ink.cream))
            for (x, y) in [(-2.6, -10.5), (2.6, -10.5), (0, -6.6)] {
                body.stroke(poly([(x - 1.3, y - 0.8), (x, y + 0.6), (x + 1.3, y - 0.8)], closed: false), with: .color(Ink.owlDark), style: StrokeStyle(lineWidth: 0.8, lineCap: .round))
            }
            // The head: it tilts as it looks about, and spins right round when startled.
            var head = g
            head.translateBy(x: 0, y: -22 * breath)
            head.rotate(by: .radians(spin + (awake ? bird.look * 0.12 : 0.1)))
            head.fill(poly([(-9.6, -4), (-11.6, -12.5), (-4.4, -7.4)]), with: .color(Ink.owlDark))
            head.fill(poly([(9.6, -4), (11.6, -12.5), (4.4, -7.4)]), with: .color(Ink.owlDark))
            head.fill(oval(0, 0, 22.5, 17.5), with: .color(Ink.owl))
            head.fill(oval(-4.8, 0.2, 10, 10.4), with: .color(Ink.cream))
            head.fill(oval(4.8, 0.2, 10, 10.4), with: .color(Ink.cream))
            for side in [-1.0, 1.0] {
                let x = side * 4.8
                if awake && !blinking {
                    let iris = startled ? 7.8 : 6.4
                    let pupil = startled ? 2.6 : 3.4
                    head.fill(oval(x, 0.2, iris, iris), with: .color(Ink.iris))
                    head.fill(oval(x + bird.look * 1.1, 0.2, pupil, pupil), with: .color(Ink.coal))
                    head.fill(oval(x + bird.look * 1.1 + 0.9, -0.8, 1, 1), with: .color(.white))
                } else {
                    var lid = Path()
                    lid.move(to: CGPoint(x: x - 2.8, y: 0))
                    lid.addQuadCurve(to: CGPoint(x: x + 2.8, y: 0), control: CGPoint(x: x, y: 2.6))
                    head.stroke(lid, with: .color(Ink.owlDark), style: StrokeStyle(lineWidth: 1.1, lineCap: .round))
                }
            }
            head.fill(poly([(-1.6, 2.4), (1.6, 2.4), (0, 5.6)]), with: .color(Ink.orange))
        }
        // Dozing: a z or two drifting up.
        if !awake {
            for k in 0..<2 {
                let cycle = (now * 0.45 + Double(k) * 0.5).truncatingRemainder(dividingBy: 1)
                let letter = context.resolve(Text(verbatim: "z").font(Theme.sans(9 + 3 * cycle, .bold)).foregroundStyle(dark ? Color.white : Color(white: 0.35)))
                var layer = context
                layer.opacity = bird.fade * sin(cycle * .pi) * 0.8
                layer.draw(letter, at: CGPoint(x: Double(bird.position.x) + 12 + cycle * 9, y: Double(bird.position.y) - 34 - cycle * 16), anchor: .center)
            }
        }
    }

    private func drawPenguin(_ bird: Penguin, dark: Bool, in context: inout GraphicsContext) {
        let now = world.clock
        let walking = bird.act == .walk
        let sliding = bird.act == .slide
        let waving = bird.act == .greet || bird.act == .jump
        let step = sin(bird.t * 9)
        let at = CGPoint(x: Double(bird.position.x), y: Double(bird.position.y) - bird.lift - (walking ? abs(step) * 1.2 : 0))
        grounded(&context, at: at, facing: bird.facing, dark: dark, alpha: bird.fade) { g in
            if sliding {
                // On its belly, head first.
                g.translateBy(x: 0, y: -7)
                g.rotate(by: .radians(1.35))
                g.translateBy(x: 0, y: 12)
            } else if walking {
                g.rotate(by: .radians(step * 0.13))
            }
            if !sliding {
                g.fill(oval(-3.6, -0.9 - (walking ? max(0, step) * 2 : 0), 6.2, 3.2), with: .color(Ink.orange))
                g.fill(oval(3.6, -0.9 - (walking ? max(0, -step) * 2 : 0), 6.2, 3.2), with: .color(Ink.orange))
            }
            let wave = waving ? -(1.9 + sin(now * 14) * 0.5) : (sliding ? -0.9 : 0.12)
            var back = g
            back.translateBy(x: -7.6, y: -16.5)
            back.rotate(by: .radians(sliding ? 0.9 : (bird.act == .jump ? 1.9 + sin(now * 14) * 0.5 : -0.12)))
            back.fill(oval(-0.8, 5.4, 4.6, 11.5), with: .color(Ink.penguin))
            let body = oval(0, -12.5, 17.5, 24.5)
            g.fill(body, with: .color(Ink.penguin))
            if dark { g.stroke(body, with: .color(.white.opacity(0.28)), lineWidth: 0.6) }
            g.fill(oval(1.3, -10.2, 12, 18), with: .color(Color(white: 0.97)))
            var front = g
            front.translateBy(x: 7.6, y: -16.5)
            front.rotate(by: .radians(wave))
            front.fill(oval(0.8, 5.4, 4.6, 11.5), with: .color(Ink.penguin))
            // Face: two eyes, a beak, rosy cheeks.
            g.fill(oval(0.2, -18.8, 3.4, 3.6), with: .color(.white))
            g.fill(oval(4.8, -18.8, 3.4, 3.6), with: .color(.white))
            g.fill(oval(0.9, -18.6, 1.6, 1.8), with: .color(Ink.coal))
            g.fill(oval(5.5, -18.6, 1.6, 1.8), with: .color(Ink.coal))
            g.fill(poly([(4.4, -16.6), (10.4, -15.2), (4.4, -13.9)]), with: .color(Ink.orange))
            g.fill(oval(-0.6, -15, 2.6, 1.6), with: .color(Ink.pink.opacity(0.55)))
            if bird.style == 0 {
                g.fill(box(-7.6, -14.2, 15.4, 3.2, 1.6), with: .color(Ink.red))
                g.fill(poly([(-5, -12), (-2, -12), (-1.4, -5.6), (-5.2, -6.2)]), with: .color(Ink.red))
            } else {
                var cap = Path()
                cap.move(to: CGPoint(x: -6.4, y: -22))
                cap.addArc(center: CGPoint(x: 0.6, y: -22), radius: 7, startAngle: .degrees(180), endAngle: .degrees(360), clockwise: false)
                cap.closeSubpath()
                g.fill(cap, with: .color(Ink.green))
                g.fill(box(-7.2, -23.2, 15.6, 2.8, 1.4), with: .color(Color(white: 0.97)))
                g.fill(oval(0.6, -30, 4.4, 4.4), with: .color(Color(white: 0.97)))
            }
        }
    }

    private func drawCookie(_ man: Cookie, dark: Bool, in context: inout GraphicsContext) {
        let running = man.act == .run || man.act == .dodge
        let caught = man.act == .caught
        let swing = running ? sin(man.stride) : 0
        let bounce = running ? abs(sin(man.stride)) * 1.8 : 0
        let at = CGPoint(x: Double(man.position.x), y: Double(man.position.y) - man.lift - bounce)
        grounded(&context, at: at, facing: man.facing, dark: dark, alpha: man.fade) { g in
            g.rotate(by: .radians(running ? 0.12 : 0))
            let limb = StrokeStyle(lineWidth: 5, lineCap: .round)
            let icing = StrokeStyle(lineWidth: 1.1, lineCap: .round)
            // Legs, swinging as he runs.
            let leftFoot = (-2.8 - swing * 4.6, -1.5 - max(0, swing) * 2.2)
            let rightFoot = (2.8 + swing * 4.6, -1.5 - max(0, -swing) * 2.2)
            g.stroke(poly([(-2.6, -9), leftFoot], closed: false), with: .color(Ink.cookie), style: limb)
            g.stroke(poly([(2.6, -9), rightFoot], closed: false), with: .color(Ink.cookie), style: limb)
            g.stroke(poly([(leftFoot.0 - 2, leftFoot.1 - 1.4), (leftFoot.0 + 2, leftFoot.1 - 1.4)], closed: false), with: .color(.white), style: icing)
            g.stroke(poly([(rightFoot.0 - 2, rightFoot.1 - 1.4), (rightFoot.0 + 2, rightFoot.1 - 1.4)], closed: false), with: .color(.white), style: icing)
            // Arms: pumping, or both up when he's caught.
            let leftHand = caught ? (-8.6, -24.5) : (-9.6, -13 + swing * 4)
            let rightHand = caught ? (8.6, -24.5) : (9.6, -13 - swing * 4)
            g.stroke(poly([(-4.4, -16), leftHand], closed: false), with: .color(Ink.cookie), style: limb)
            g.stroke(poly([(4.4, -16), rightHand], closed: false), with: .color(Ink.cookie), style: limb)
            g.fill(box(-5.8, -19, 11.6, 12, 4.6), with: .color(Ink.cookie))
            g.fill(oval(0, -23.6, 12, 11.2), with: .color(Ink.cookie))
            g.stroke(oval(0, -23.6, 12, 11.2), with: .color(Ink.cookieEdge.opacity(0.5)), lineWidth: 0.5)
            // Icing: a wavy band, buttons, his face.
            var band = Path()
            band.move(to: CGPoint(x: -5, y: -9.4))
            band.addQuadCurve(to: CGPoint(x: -1.7, y: -9.4), control: CGPoint(x: -3.4, y: -11.2))
            band.addQuadCurve(to: CGPoint(x: 1.7, y: -9.4), control: CGPoint(x: 0, y: -7.6))
            band.addQuadCurve(to: CGPoint(x: 5, y: -9.4), control: CGPoint(x: 3.4, y: -11.2))
            g.stroke(band, with: .color(.white), style: icing)
            g.fill(oval(0, -16.2, 2.2, 2.2), with: .color(Ink.red))
            g.fill(oval(0, -12.6, 2.2, 2.2), with: .color(Ink.green))
            g.fill(oval(-2.2, -24.6, 1.7, 1.9), with: .color(.white))
            g.fill(oval(2.2, -24.6, 1.7, 1.9), with: .color(.white))
            g.fill(oval(-3.6, -22.2, 2.2, 1.4), with: .color(Ink.pink.opacity(0.6)))
            g.fill(oval(3.6, -22.2, 2.2, 1.4), with: .color(Ink.pink.opacity(0.6)))
            var smile = Path()
            smile.move(to: CGPoint(x: -2.4, y: -21.8))
            smile.addQuadCurve(to: CGPoint(x: 2.4, y: -21.8), control: CGPoint(x: 0, y: caught ? -18.6 : -19.8))
            g.stroke(smile, with: .color(.white), style: icing)
            if caught {
                // His candy cane, held up.
                var cane = Path()
                cane.move(to: CGPoint(x: 8.6, y: -23))
                cane.addLine(to: CGPoint(x: 8.6, y: -33))
                cane.addArc(center: CGPoint(x: 11.2, y: -33), radius: 2.6, startAngle: .degrees(180), endAngle: .degrees(360), clockwise: false)
                g.stroke(cane, with: .color(.white), style: StrokeStyle(lineWidth: 2.4, lineCap: .round))
                g.stroke(cane, with: .color(Ink.red), style: StrokeStyle(lineWidth: 2.4, lineCap: .butt, dash: [1.7, 1.9]))
            }
        }
    }

    private func drawSleigh(_ flying: Sleigh, in context: inout GraphicsContext) {
        let now = world.clock
        var g = context
        g.translateBy(x: flying.position.x, y: flying.position.y)
        g.scaleBy(x: flying.direction * 0.92, y: 0.92)
        g.rotate(by: .radians(-0.06 + 0.03 * sin(flying.t * 5)))

        // The reins, from Santa's hands to the two reindeer.
        g.stroke(poly([(-31, -7), (2, -5), (32, -6)], closed: false), with: .color(Ink.deerDark.opacity(0.8)), lineWidth: 0.6)

        func deer(_ cx: Double, _ cy: Double, phase: Double, leads: Bool) {
            let gallop = sin(now * 10 + phase)
            let leg = StrokeStyle(lineWidth: 1.6, lineCap: .round)
            g.stroke(poly([(cx + 5, cy + 3), (cx + 5 + gallop * 5, cy + 11)], closed: false), with: .color(Ink.deerDark), style: leg)
            g.stroke(poly([(cx + 3, cy + 3), (cx + 3 - gallop * 4, cy + 10.5)], closed: false), with: .color(Ink.deerDark), style: leg)
            g.stroke(poly([(cx - 5, cy + 3), (cx - 5 - gallop * 5, cy + 11)], closed: false), with: .color(Ink.deerDark), style: leg)
            g.stroke(poly([(cx - 3, cy + 3), (cx - 3 + gallop * 4, cy + 10.5)], closed: false), with: .color(Ink.deerDark), style: leg)
            g.fill(oval(cx - 8.8, cy - 2.2, 3, 3), with: .color(Ink.cream))
            g.fill(oval(cx, cy, 17, 8.6), with: .color(Ink.deer))
            g.stroke(poly([(cx + 6, cy - 1.5), (cx + 10.4, cy - 8.6)], closed: false), with: .color(Ink.deer), style: StrokeStyle(lineWidth: 4.2, lineCap: .round))
            g.fill(oval(cx + 12.6, cy - 10.4, 7.4, 5.4), with: .color(Ink.deer))
            g.fill(oval(cx + 9, cy - 12.6, 2.2, 3.6), with: .color(Ink.deerDark))
            let antler = StrokeStyle(lineWidth: 1, lineCap: .round)
            g.stroke(poly([(cx + 10.8, cy - 13), (cx + 9.2, cy - 19.4)], closed: false), with: .color(Ink.antler), style: antler)
            g.stroke(poly([(cx + 10, cy - 16), (cx + 12.8, cy - 18.6)], closed: false), with: .color(Ink.antler), style: antler)
            g.stroke(poly([(cx + 9.6, cy - 17.6), (cx + 6.8, cy - 19.8)], closed: false), with: .color(Ink.antler), style: antler)
            g.fill(oval(cx + 13, cy - 11.2, 1.2, 1.2), with: .color(Ink.coal))
            if leads {
                // The one at the front lights the way.
                let glow = 0.35 + 0.2 * sin(now * 6)
                g.fill(oval(cx + 16.4, cy - 10, 7, 7), with: .color(Color(red: 1, green: 0.2, blue: 0.2).opacity(glow)))
                g.fill(oval(cx + 16.4, cy - 10, 2.8, 2.8), with: .color(Color(red: 1, green: 0.22, blue: 0.2)))
            } else {
                g.fill(oval(cx + 16.2, cy - 10, 2, 2), with: .color(Ink.coal))
            }
        }
        deer(8, -1 + sin(now * 10) * 1.2, phase: 0, leads: false)
        deer(36, -2 - sin(now * 10) * 1.2, phase: 1.6, leads: true)

        // The sleigh: gold runners, a red body, the sack, and Santa.
        var runner = Path()
        runner.move(to: CGPoint(x: -53, y: 9))
        runner.addLine(to: CGPoint(x: -26, y: 9))
        runner.addQuadCurve(to: CGPoint(x: -19, y: 2), control: CGPoint(x: -19, y: 9))
        g.stroke(runner, with: .color(Ink.gold), style: StrokeStyle(lineWidth: 1.5, lineCap: .round))
        g.stroke(poly([(-47, 5), (-47, 9)], closed: false), with: .color(Ink.gold), lineWidth: 1.1)
        g.stroke(poly([(-30, 5), (-30, 9)], closed: false), with: .color(Ink.gold), lineWidth: 1.1)
        g.fill(oval(-46, -8.5, 10, 10.5), with: .color(Ink.green))
        g.fill(oval(-37.2, -8, 9.4, 10.6), with: .color(Ink.red))
        g.fill(oval(-36, -15.4, 6.2, 6.2), with: .color(Ink.skin))
        g.fill(oval(-35.2, -13.2, 6.6, 5.2), with: .color(.white))
        g.fill(poly([(-39.6, -17), (-33, -17.4), (-39.4, -23.4)]), with: .color(Ink.red))
        g.fill(box(-39.8, -18.4, 7.4, 2.2, 1.1), with: .color(.white))
        g.fill(oval(-39.8, -23.4, 2.8, 2.8), with: .color(.white))
        var hull = Path()
        hull.move(to: CGPoint(x: -53, y: -9))
        hull.addQuadCurve(to: CGPoint(x: -49, y: -3), control: CGPoint(x: -49, y: -9))
        hull.addLine(to: CGPoint(x: -29, y: -3))
        hull.addQuadCurve(to: CGPoint(x: -21, y: -9), control: CGPoint(x: -23, y: -3))
        hull.addQuadCurve(to: CGPoint(x: -25, y: 5), control: CGPoint(x: -19, y: 1))
        hull.addLine(to: CGPoint(x: -49, y: 5))
        hull.addQuadCurve(to: CGPoint(x: -53, y: -9), control: CGPoint(x: -55, y: 3))
        hull.closeSubpath()
        g.fill(hull, with: .color(Ink.red))
        g.stroke(poly([(-49, -3), (-29, -3)], closed: false), with: .color(Ink.gold), lineWidth: 1)
    }

    private static let papers: [(Color, Color)] = [
        (Ink.red, Ink.gold),
        (Ink.green, Color(white: 0.97)),
        (Ink.blue, Ink.gold),
        (Color(red: 0.62, green: 0.36, blue: 0.9), Color(white: 0.97)),
    ]

    private func drawGift(_ gift: Gift, dark: Bool, in context: inout GraphicsContext) {
        let now = world.clock
        let (paper, ribbon) = Self.papers[gift.paper % Self.papers.count]
        let opening = gift.place == .opening
        // Lying there, it gives a little wiggle every few seconds: "open me".
        let cycle = (now + Double(gift.id) * 1.3).truncatingRemainder(dividingBy: 4.2)
        let wiggle = gift.place == .falling ? gift.tilt : (!opening && cycle < 0.5 ? sin(cycle * 8 * .pi) * 0.12 : 0)
        let boxAlpha = opening ? max(0, min(1, (1.6 - gift.t) / 0.4)) : 1
        grounded(&context, at: gift.position, facing: 1, dark: dark, alpha: gift.fade * boxAlpha) { g in
            g.rotate(by: .radians(wiggle))
            g.scaleBy(x: 1 + 0.14 * gift.squash, y: 1 - 0.18 * gift.squash)
            g.fill(box(-7.5, -12, 15, 12, 1.6), with: .color(paper))
            g.fill(box(-1.5, -12, 3, 12, 0), with: .color(ribbon))
            if !opening {
                g.fill(box(-8.6, -15.6, 17.2, 4.6, 1.4), with: .color(paper))
                g.fill(box(-8.6, -15.6, 17.2, 4.6, 1.4), with: .color(.black.opacity(0.12)))
                g.fill(box(-1.5, -15.6, 3, 4.6, 0), with: .color(ribbon))
                g.fill(oval(-3.2, -17.6, 5.4, 3.8), with: .color(ribbon))
                g.fill(oval(3.2, -17.6, 5.4, 3.8), with: .color(ribbon))
                g.fill(oval(0, -17.2, 2.4, 2.4), with: .color(ribbon))
            }
        }
        guard opening else { return }
        // The lid flies off, and what was inside floats up.
        let x = Double(gift.position.x)
        let y = Double(gift.position.y)
        let lidUp = min(1, gift.t / 0.5)
        if lidUp < 1 {
            var lid = context
            lid.opacity = gift.fade * (1 - lidUp)
            lid.translateBy(x: x + 14 * lidUp, y: y - 15 - 34 * lidUp)
            lid.rotate(by: .radians(lidUp * 2.4))
            lid.fill(box(-8.6, -2.3, 17.2, 4.6, 1.4), with: .color(paper))
            lid.fill(box(-1.5, -2.3, 3, 4.6, 0), with: .color(ribbon))
        }
        let rise = 1 - pow(1 - min(1, gift.t / 1.1), 3)
        let pop = min(1, gift.t / 0.25)
        var prize = context
        prize.opacity = gift.fade * max(0, min(1, (1.9 - gift.t) / 0.45))
        prize.translateBy(x: x, y: y - 16 - 40 * rise)
        prize.scaleBy(x: 0.4 + 0.6 * pop, y: 0.4 + 0.6 * pop)
        prize.rotate(by: .radians(sin(gift.t * 5) * 0.15))
        switch gift.surprise {
        case 0:
            prize.fill(star(radius: 8), with: .color(Ink.gold))
        case 1:
            prize.fill(snowHeart(at: .zero, size: 7), with: .color(Ink.pink))
        case 2:
            var cane = Path()
            cane.move(to: CGPoint(x: -2, y: 8))
            cane.addLine(to: CGPoint(x: -2, y: -4))
            cane.addArc(center: CGPoint(x: 1.5, y: -4), radius: 3.5, startAngle: .degrees(180), endAngle: .degrees(360), clockwise: false)
            prize.stroke(cane, with: .color(.white), style: StrokeStyle(lineWidth: 3, lineCap: .round))
            prize.stroke(cane, with: .color(Ink.red), style: StrokeStyle(lineWidth: 3, lineCap: .butt, dash: [2.2, 2.4]))
        default:
            // A bell.
            var bell = Path()
            bell.move(to: CGPoint(x: -7, y: 5))
            bell.addQuadCurve(to: CGPoint(x: -4.4, y: -2), control: CGPoint(x: -4.6, y: 4))
            bell.addQuadCurve(to: CGPoint(x: 4.4, y: -2), control: CGPoint(x: 0, y: -11))
            bell.addQuadCurve(to: CGPoint(x: 7, y: 5), control: CGPoint(x: 4.6, y: 4))
            bell.closeSubpath()
            prize.fill(bell, with: .color(Ink.gold))
            prize.fill(oval(0, 6.6, 3.4, 3.4), with: .color(Ink.gold))
            prize.fill(oval(0, -7.4, 2.6, 2.6), with: .color(Ink.red))
        }
    }

    private func star(radius: Double) -> Path {
        var path = Path()
        for k in 0..<10 {
            let angle = -Double.pi / 2 + Double(k) * .pi / 5
            let r = k % 2 == 0 ? radius : radius * 0.45
            let point = CGPoint(x: cos(angle) * r, y: sin(angle) * r)
            if k == 0 { path.move(to: point) } else { path.addLine(to: point) }
        }
        path.closeSubpath()
        return path
    }
}

/// The visitors' colours.
private enum Ink {
    static let coal = Color(red: 0.11, green: 0.11, blue: 0.13)
    static let cream = Color(red: 0.98, green: 0.94, blue: 0.86)
    static let robin = Color(red: 0.5, green: 0.39, blue: 0.3)
    static let robinDark = Color(red: 0.38, green: 0.29, blue: 0.22)
    static let breast = Color(red: 0.94, green: 0.4, blue: 0.2)
    static let beak = Color(red: 0.98, green: 0.74, blue: 0.22)
    static let owl = Color(red: 0.64, green: 0.49, blue: 0.35)
    static let owlDark = Color(red: 0.47, green: 0.35, blue: 0.24)
    static let iris = Color(red: 1, green: 0.8, blue: 0.2)
    static let penguin = Color(red: 0.17, green: 0.2, blue: 0.3)
    static let orange = Color(red: 0.98, green: 0.58, blue: 0.16)
    static let red = Color(red: 0.86, green: 0.2, blue: 0.22)
    static let green = Color(red: 0.16, green: 0.6, blue: 0.36)
    static let gold = Color(red: 0.97, green: 0.78, blue: 0.3)
    static let blue = Color(red: 0.25, green: 0.52, blue: 0.95)
    static let pink = Color(red: 1, green: 0.5, blue: 0.6)
    static let cookie = Color(red: 0.78, green: 0.5, blue: 0.27)
    static let cookieEdge = Color(red: 0.5, green: 0.3, blue: 0.14)
    static let deer = Color(red: 0.64, green: 0.45, blue: 0.29)
    static let deerDark = Color(red: 0.42, green: 0.29, blue: 0.18)
    static let antler = Color(red: 0.86, green: 0.74, blue: 0.54)
    static let skin = Color(red: 0.98, green: 0.82, blue: 0.7)
}

// MARK: Shapes

/// A heart, `size` from its middle to its side.
func snowHeart(at center: CGPoint, size s: Double) -> Path {
    let x = Double(center.x)
    let y = Double(center.y)
    var path = Path()
    path.move(to: CGPoint(x: x, y: y + s))
    path.addCurve(to: CGPoint(x: x - s, y: y - s * 0.3), control1: CGPoint(x: x - s * 0.5, y: y + s * 0.6), control2: CGPoint(x: x - s, y: y + s * 0.2))
    path.addArc(center: CGPoint(x: x - s * 0.5, y: y - s * 0.3), radius: s * 0.5, startAngle: .degrees(180), endAngle: .degrees(360), clockwise: false)
    path.addArc(center: CGPoint(x: x + s * 0.5, y: y - s * 0.3), radius: s * 0.5, startAngle: .degrees(180), endAngle: .degrees(360), clockwise: false)
    path.addCurve(to: CGPoint(x: x, y: y + s), control1: CGPoint(x: x + s, y: y + s * 0.2), control2: CGPoint(x: x + s * 0.5, y: y + s * 0.6))
    path.closeSubpath()
    return path
}

/// An ellipse by its middle.
private func oval(_ cx: Double, _ cy: Double, _ width: Double, _ height: Double) -> Path {
    Path(ellipseIn: CGRect(x: cx - width / 2, y: cy - height / 2, width: width, height: height))
}

private func box(_ x: Double, _ y: Double, _ width: Double, _ height: Double, _ radius: Double) -> Path {
    Path(roundedRect: CGRect(x: x, y: y, width: width, height: height), cornerRadius: radius)
}

private func poly(_ points: [(Double, Double)], closed: Bool = true) -> Path {
    var path = Path()
    guard let first = points.first else { return path }
    path.move(to: CGPoint(x: first.0, y: first.1))
    for point in points.dropFirst() { path.addLine(to: CGPoint(x: point.0, y: point.1)) }
    if closed { path.closeSubpath() }
    return path
}

private func bezier(_ a: CGPoint, _ control: CGPoint, _ b: CGPoint, _ t: Double) -> CGPoint {
    let u = 1 - t
    let x = u * u * Double(a.x) + 2 * u * t * Double(control.x) + t * t * Double(b.x)
    let y = u * u * Double(a.y) + 2 * u * t * Double(control.y) + t * t * Double(b.y)
    return CGPoint(x: x, y: y)
}
