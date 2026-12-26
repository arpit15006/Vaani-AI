import SwiftUI
import UIKit

/// Something a finger can take hold of: the snow on a card, or a snowball or snowman.
struct SnowZone: Identifiable, Equatable {
    enum Target: Equatable {
        case drift(UUID)
        case body(Int)
        /// One of the visitors (see `SnowCast`): tapped, not dragged.
        case actor(Int)
    }

    let id: String
    let target: Target
    var rect: CGRect
    var round: Bool
}

/// What a grain of powder is: snow, a sparkle, a bit of a snowman, a heart or confetti.
enum SnowTint { case snow, sparkle, carrot, coal, scarf, heart, red, green, gold, blue }

/// Where the snow can be touched, and how fast to draw: handed from the simulation to SwiftUI
/// only when it changes, so the rest of the app never redraws for the snow.
@Observable final class SnowTouch {
    var zones: [SnowZone] = []
    /// Something in hand, in the air or breaking up: drawn every frame instead of 30 a second.
    var lively = false
}

/// The holiday snow: flakes that fall, sway and drift; drifts that build up along the tops of the cards;
/// snowballs rolled from the drifts, snowmen made from two of them, and the powder when any of it breaks.
/// Stepped once a frame from the Canvas. Nothing here is SwiftUI state, so a frame redraws only the Canvas.
final class SnowSimulation {
    weak var touch: SnowTouch?

    // MARK: Model

    private struct Flake {
        var x: Double
        var y: Double
        let depth: Double // 0 far ... 1 near
        let sway: Double // points either side
        let swaySpeed: Double // radians a second
        let phase: Double
        let opacity: Double
        /// One of the ice-crystal shapes, for some of the middle and near flakes; nil for a soft round flake.
        var crystal: Int?
        var rotation: Double
        let spin: Double // radians a second, either way
        var drawnX = 0.0

        var radius: Double { 1.1 + 3.4 * depth }
        var speed: Double { 16 + 46 * depth } // points a second
        var drift: Double { 3 + 4 * depth } // a light breeze to the right, before the gusts
        /// The nearer two thirds land on the cards; the farthest fall past them, behind.
        var settles: Bool { depth >= 0.3 }
    }

    /// The snow on one card: a height every few points along its top.
    private struct Drift {
        var heights: [Double]
        /// How deep it can get at each point: in soft mounds, thinning out over the rounded corners.
        var limits: [Double]
        var width: Double
        var cornerRadius: Double
        /// Where its frost glints, so each card's are its own.
        var seed: Double

        /// How far below the card's top its edge is at x: zero along the straight part, dropping round the corners.
        func drop(at x: Double) -> Double {
            let r = cornerRadius
            let fromEdge = min(x, width - x)
            guard r > 0, fromEdge < r else { return 0 }
            let d = r - max(fromEdge, 0)
            return r - (r * r - d * d).squareRoot()
        }
    }

    private struct Visible {
        let id: UUID
        let rect: CGRect
        let fade: Double
        var isBar: Bool { id == SnowSimulation.barID }
    }

    /// Somewhere snow lies and the visitors can stand: the top of a card, or of the tab bar.
    struct Ledge {
        let id: UUID
        let rect: CGRect
        let fade: Double
        let isBar: Bool
    }

    /// The tab bar's ledge: the same on every page.
    static let barID = UUID()
    /// The ledges on screen, top to bottom (the tab bar last).
    private(set) var ledges: [Ledge] = []
    /// The holiday visitors, standing on the same snow.
    private lazy var cast = SnowCast(world: self)
    private var pressedActor: Int?

    private enum Kind { case ball, snowman }

    private enum Place: Equatable {
        case held
        case free
        case resting(UUID, Double) // on a card, this far along it
    }

    /// A snowball, or a snowman (`radius` is his base, `head` his head).
    private struct Body {
        let id: Int
        var kind: Kind
        var radius: Double
        var head = 0.0
        var position: CGPoint // the centre of the ball (the snowman's base)
        var velocity = CGVector.zero
        var place: Place
        var spin = 0.0 // radians, as it rolls
        var squash = 0.0 // 1 just landed or poked ... 0
        var born: Double
        var blinkPhase: Double
        var waveUntil = 0.0
        var fade = 1.0
        var hidden = false

        /// The top of the ball, or of the snowman's hat.
        var top: Double {
            kind == .snowman ? Double(position.y) - radius - head * 2.7 : Double(position.y) - radius
        }
    }

    /// A grain of powder (or a sparkle, or a bit of a broken snowman), falling and fading.
    private struct Grain {
        var position: CGPoint
        var velocity: CGVector
        var life: Double
        let total: Double
        let size: Double
        let tint: SnowTint
    }

    private static let step = 3.0 // points between drift heights
    private static let maxRadius = 20.0 // a snowball's
    private var flakes: [Flake] = []
    private var drifts: [UUID: Drift] = [:]
    private var visible: [Visible] = []
    private var visibleByID: [UUID: Visible] = [:]
    private var lastTops: [UUID: Double] = [:]
    private var spilledAt: [UUID: Double] = [:]
    private var bodies: [Body] = []
    private var grains: [Grain] = []
    private var nextID = 1
    private var now = 0.0
    private var lastTime: Double?
    private var size = CGSize.zero
    private var topLimit = 0.0
    private var bottomLimit = 0.0
    private var rng = SplitMix(seed: 2512)

    // The drag in progress.
    private var heldID: Int?
    private var holdOffset = CGVector.zero
    private var pickedFrom = Place.free
    private var dragZone: SnowZone?
    private var dragBegan = 0.0
    private var dragStart = CGPoint.zero
    private var startedOnDrift = false
    private var radiusStep = 0
    private var mergeCandidate: Int?

    private var lastPublished: [SnowZone] = []
    private var lastLively = false

    // The one-time "drag the snow" hint.
    private static let hintKey = "vaani.snowHintShown"
    private var hintCard: UUID?
    private var hintStart: Double?
    private var snowingSince: Double?

    // MARK: Each frame

    func step(to time: Double, size: CGSize, origin: CGPoint, insets: UIEdgeInsets, surfaces: [UUID: SnowSurfaces.Surface], bar: SnowSurfaces.Surface?, scene: SnowScene) {
        guard size.width > 0, size.height > 0 else { return }
        if abs(size.width - self.size.width) > 1 || abs(size.height - self.size.height) > 1 {
            self.size = size
            makeFlakes()
        }
        let dt = min(max(time - (lastTime ?? time), 0), 1.0 / 15)
        lastTime = time
        now = time
        snowingSince = snowingSince ?? time

        // Cards whose top is on screen, between the navigation bar and the tab bar.
        let barRect = bar.map { $0.frame.offsetBy(dx: -origin.x, dy: -origin.y) }
        topLimit = Double(insets.top) + 50
        bottomLimit = Double(barRect?.minY ?? (size.height - insets.bottom - 49)) - 21
        visible = surfaces.compactMap { id, surface in
            let rect = surface.frame.offsetBy(dx: -origin.x, dy: -origin.y)
            let y = Double(rect.minY)
            guard rect.width > 60, y > topLimit - 30, y < bottomLimit + 30 else { return nil }
            let fade = min(1, max(0, (y - topLimit) / 30)) * min(1, max(0, (bottomLimit - y) / 30))
            prepareDrift(id, width: Double(rect.width), cornerRadius: Double(surface.cornerRadius))
            return Visible(id: id, rect: rect, fade: fade)
        }
        .sorted { $0.rect.minY < $1.rect.minY }
        // The tab bar is a ledge too, on every page: snow lies along its top.
        if let bar, let barRect {
            prepareDrift(Self.barID, width: Double(barRect.width), cornerRadius: Double(bar.cornerRadius))
            visible.append(Visible(id: Self.barID, rect: barRect, fade: 1))
        }
        var byID: [UUID: Visible] = [:]
        for card in visible { byID[card.id] = card }
        visibleByID = byID

        for card in visible where card.fade > 0.5 {
            // Fine snow settles all the time; the flakes that land add the lumps.
            if var drift = drifts[card.id] {
                for i in drift.heights.indices {
                    drift.heights[i] = min(drift.limits[i], drift.heights[i] + 0.09 * dt)
                }
                drifts[card.id] = drift
            }
            // A hard scroll throws a little snow off the card.
            if let last = lastTops[card.id], abs(Double(card.rect.minY) - last) > 14, (spilledAt[card.id] ?? 0) < now - 0.12 {
                spilledAt[card.id] = now
                spill(card)
            }
        }

        stepFlakes(dt)
        for card in visible { settle(card.id) }
        stepBodies(dt)
        ledges = visible.map { Ledge(id: $0.id, rect: $0.rect, fade: $0.fade, isBar: $0.isBar) }
        cast.step(dt, scene: scene)
        stepGrains(dt)
        stepHint()

        var tops: [UUID: Double] = [:]
        for card in visible { tops[card.id] = Double(card.rect.minY) }
        lastTops = tops
        // Drifts are kept for cards that scrolled away or are on another tab, within reason.
        if drifts.count > 60 {
            drifts = drifts.filter { surfaces[$0.key] != nil }
        }
        publish()
    }

    func draw(in context: inout GraphicsContext, dark: Bool) {
        let flakeColor = dark ? Color.white : Color(red: 0.55, green: 0.64, blue: 0.78)

        // Behind everything: the far flakes, small, dim and a little hazy.
        context.drawLayer { far in
            far.addFilter(.blur(radius: 0.5))
            for flake in flakes where !flake.settles {
                far.fill(dot(flake), with: .color(flakeColor.opacity(flake.opacity * (dark ? 0.6 : 0.5))))
            }
        }
        for card in visible where card.fade > 0 {
            guard let drift = drifts[card.id] else { continue }
            drawDrift(drift, on: card.rect, fade: card.fade, dark: dark, in: &context)
        }
        // The one in hand last, over the others.
        for body in bodies where !body.hidden && body.id != heldID { drawBody(body, dark: dark, in: &context) }
        if let held = bodies.first(where: { $0.id == heldID }) { drawBody(held, dark: dark, in: &context) }
        cast.draw(in: &context, dark: dark)
        drawGrains(dark: dark, in: &context)
        drawHint(dark: dark, in: &context)

        // In front: the flakes that land, sharp; the nearest large and out of focus.
        for flake in flakes where flake.settles && flake.depth < 0.55 && flake.crystal == nil {
            drawFlake(flake, color: flakeColor, dark: dark, in: &context)
        }
        context.drawLayer { near in
            near.addFilter(.blur(radius: 1.3))
            for flake in flakes where flake.depth >= 0.55 && flake.crystal == nil {
                drawFlake(flake, color: flakeColor, dark: dark, in: &near)
            }
        }
        // Ice crystals stay crisp, with a soft halo of their own light.
        context.drawLayer { halo in
            halo.addFilter(.blur(radius: 1.4))
            for flake in flakes where flake.crystal != nil {
                drawCrystal(flake, color: flakeColor, dark: dark, glow: true, in: &halo)
            }
        }
        for flake in flakes where flake.crystal != nil {
            drawCrystal(flake, color: flakeColor, dark: dark, glow: false, in: &context)
        }
    }

    /// A soft round flake: bright in the middle, fading out.
    private func drawFlake(_ flake: Flake, color: Color, dark: Bool, in context: inout GraphicsContext) {
        let center = CGPoint(x: flake.drawnX, y: flake.y)
        let alpha = flake.opacity * (dark ? 0.9 : 0.75)
        do {
            let r = flake.radius * 1.3
            context.fill(
                Path(ellipseIn: CGRect(x: flake.drawnX - r, y: flake.y - r, width: r * 2, height: r * 2)),
                with: .radialGradient(
                    Gradient(stops: [
                        .init(color: color.opacity(alpha), location: 0),
                        .init(color: color.opacity(alpha * 0.85), location: 0.35),
                        .init(color: color.opacity(0), location: 1),
                    ]),
                    center: center, startRadius: 0, endRadius: r
                )
            )
        }
    }

    /// An ice crystal, turning as it falls; it twinkles, and glints when a face catches the light.
    private func drawCrystal(_ flake: Flake, color: Color, dark: Bool, glow: Bool, in context: inout GraphicsContext) {
        guard let shape = flake.crystal else { return }
        let center = CGPoint(x: flake.drawnX, y: flake.y)
        let facing = pow(max(0, sin(flake.rotation * 3 + flake.phase)), 8)
        let twinkle = 0.8 + 0.2 * sin(now * 2.6 + flake.phase * 3)
        let alpha = min(1, (dark ? 0.95 : 0.85) * twinkle + facing * 0.4) * (glow ? 0.55 : 1)
        let size = max(3.4, flake.radius * 1.55)
        let line = (glow ? 1.4 : max(0.55, flake.radius * 0.17)) / size
        var crystal = context
        crystal.translateBy(x: center.x, y: center.y)
        crystal.rotate(by: .radians(flake.rotation))
        crystal.scaleBy(x: size, y: size)
        crystal.stroke(Self.crystals[shape], with: .color(color.opacity(alpha)), style: StrokeStyle(lineWidth: line, lineCap: .round, lineJoin: .round))
        guard !glow else { return }
        let core = flake.radius * (0.3 + facing * 0.4)
        context.fill(
            Path(ellipseIn: CGRect(x: center.x - core, y: center.y - core, width: core * 2, height: core * 2)),
            with: .radialGradient(
                Gradient(colors: [color.opacity(min(1, alpha + facing)), color.opacity(0)]),
                center: center, startRadius: 0, endRadius: core
            )
        )
    }

    /// Ice-crystal shapes, a unit across from the middle: a branched star, a fern, and a plate with arms.
    private static let crystals: [Path] = {
        func arms(_ build: (inout Path, CGFloat) -> Void) -> Path {
            var path = Path()
            for k in 0..<6 { build(&path, CGFloat(k) * .pi / 3) }
            return path
        }
        func point(_ angle: CGFloat, _ length: CGFloat) -> CGPoint { CGPoint(x: cos(angle) * length, y: sin(angle) * length) }
        func branch(_ path: inout Path, _ angle: CGFloat, at along: CGFloat, length: CGFloat) {
            let root = point(angle, along)
            for side in [-1.0, 1.0] as [CGFloat] {
                path.move(to: root)
                let tip = point(angle + side * .pi / 3, length)
                path.addLine(to: CGPoint(x: root.x + tip.x, y: root.y + tip.y))
            }
        }
        let star = arms { path, angle in
            path.move(to: .zero)
            path.addLine(to: point(angle, 1))
            branch(&path, angle, at: 0.45, length: 0.26)
            branch(&path, angle, at: 0.72, length: 0.17)
        }
        let fern = arms { path, angle in
            path.move(to: .zero)
            path.addLine(to: point(angle, 1))
            branch(&path, angle, at: 0.3, length: 0.14)
            branch(&path, angle, at: 0.52, length: 0.2)
            branch(&path, angle, at: 0.74, length: 0.14)
        }
        var plate = arms { path, angle in
            path.move(to: point(angle, 0.5))
            path.addLine(to: point(angle, 1))
            branch(&path, angle, at: 0.8, length: 0.13)
        }
        plate.move(to: point(0, 0.5))
        for k in 1...6 { plate.addLine(to: point(CGFloat(k) * .pi / 3, 0.5)) }
        plate.move(to: point(0, 0.28))
        for k in 1...6 { plate.addLine(to: point(CGFloat(k) * .pi / 3, 0.28)) }
        return [star, fern, plate]
    }()

    // MARK: Touch

    /// A finger on a zone: the first call takes hold (a new snowball from the drift, or the body itself),
    /// the rest move what's held. A snowball rolled over the snow picks it up and grows.
    func grab(_ zone: SnowZone, at point: CGPoint) {
        if heldID == nil {
            guard dragZone == nil else { return } // a second finger, or a ball already let go of this drag
            begin(zone, at: point)
            return
        }
        guard let id = heldID, let i = bodies.firstIndex(where: { $0.id == id }) else { return }
        var body = bodies[i]
        let target = CGPoint(x: point.x + holdOffset.dx, y: point.y + holdOffset.dy)
        let dx = Double(target.x - body.position.x)
        let moved = hypot(dx, Double(target.y - body.position.y))
        body.spin += dx / max(body.radius, 1)
        body.position = target
        if body.kind == .ball, moved > 0.3 { gather(&body, moved: moved) }

        let grown = Int(body.radius / 2)
        if grown > radiusStep {
            radiusStep = grown
            SnowHaptics.play(SnowHaptics.soft, 0.35 + body.radius / 40)
        }
        // Over another snowball: it glows, and a tick says "let go here".
        let near = body.kind == .ball ? mergeTarget(for: body)?.id : nil
        if near != mergeCandidate {
            mergeCandidate = near
            if near != nil { SnowHaptics.selection.selectionChanged() }
        }
        bodies[i] = body
    }

    /// The finger lifted: a tap puffs the snow (or pokes the snowman); a snowball let go over another
    /// becomes a snowman; anything else is thrown with the finger's speed and falls.
    func release(at point: CGPoint, velocity: CGSize) {
        defer { endDrag() }
        if let actor = pressedActor {
            let near = hypot(Double(point.x - dragStart.x), Double(point.y - dragStart.y)) < 14
            if near, CACurrentMediaTime() - dragBegan < 0.6 { cast.poke(actor, at: point) }
            return
        }
        guard let id = heldID, let i = bodies.firstIndex(where: { $0.id == id }) else { return }
        var body = bodies[i]
        let tapped = hypot(Double(point.x - dragStart.x), Double(point.y - dragStart.y)) < 6 && CACurrentMediaTime() - dragBegan < 0.35

        if tapped {
            if startedOnDrift {
                // A tap on the snow: a puff, and the scoop goes back.
                if let card = cardUnder(body.position) {
                    depositArea(card.id, at: Double(body.position.x - card.rect.minX), area: .pi * body.radius * body.radius, halfWidth: 10)
                }
                puff(at: body.position, count: 12, upward: true)
                bodies.remove(at: i)
                SnowHaptics.play(SnowHaptics.light, 0.45)
            } else {
                // A poke: a wobble; a snowman blinks and waves.
                body.place = pickedFrom
                body.squash = 0.9
                if body.kind == .snowman {
                    body.waveUntil = now + 1.4
                    body.blinkPhase = -now // blink now
                } else {
                    puff(at: CGPoint(x: body.position.x, y: body.position.y - body.radius), count: 4, upward: true)
                }
                bodies[i] = body
                SnowHaptics.play(SnowHaptics.soft, 0.6)
            }
            return
        }

        if body.kind == .ball, let other = mergeTarget(for: body) {
            makeSnowman(from: body, and: other)
            return
        }
        if body.kind == .ball, let man = bodies.first(where: { $0.kind == .snowman && $0.id != body.id && overlaps(body, $0) }) {
            // Thrown at a snowman: it bursts on him, and he wobbles.
            burst(body, upward: true)
            bodies.removeAll { $0.id == body.id }
            if let j = bodies.firstIndex(where: { $0.id == man.id }) { bodies[j].squash = 1 }
            SnowHaptics.play(SnowHaptics.rigid, 0.6)
            return
        }
        body.place = .free
        body.velocity = CGVector(dx: min(max(velocity.width, -2200), 2200), dy: min(max(velocity.height, -2200), 2200))
        bodies[i] = body
    }

    /// The touch was taken away (the snow switched off, the app left): let go where it is.
    func cancel() {
        guard heldID != nil else { endDrag(); return }
        let point = bodies.first { $0.id == heldID }.map { CGPoint(x: $0.position.x - holdOffset.dx, y: $0.position.y - holdOffset.dy) } ?? .zero
        dragStart = CGPoint(x: -999, y: -999) // never a tap
        release(at: point, velocity: .zero)
    }

    /// The phone shaken: all the snow on the cards on screen, and what's built from it, falls off.
    func shake() {
        var emitted = 0
        for card in visible where card.fade > 0.3 {
            guard var drift = drifts[card.id] else { continue }
            for i in drift.heights.indices where drift.heights[i] > 0.8 {
                if i % 2 == 0, emitted < 400 {
                    let x = Double(card.rect.minX) + Double(i) * Self.step
                    let y = Double(card.rect.minY) + drift.drop(at: Double(i) * Self.step) - drift.heights[i]
                    addGrain(at: CGPoint(x: x, y: y), velocity: CGVector(dx: (rng.next() - 0.5) * 180, dy: -40 - rng.next() * 140), life: 0.9 + rng.next() * 0.8, size: 0.8 + rng.next() * 1.6, tint: .snow)
                    emitted += 1
                }
                drift.heights[i] = 0
            }
            drifts[card.id] = drift
        }
        var broke = false
        for body in bodies where !body.hidden && body.id != heldID {
            if case .resting = body.place { burst(body, upward: false); broke = true }
        }
        bodies.removeAll { body in
            if body.hidden || body.id == heldID { return false }
            if case .resting = body.place { return true }
            return false
        }
        cast.startle()
        if emitted > 0 || broke { SnowHaptics.play(SnowHaptics.medium, 0.8) }
    }

    private func begin(_ zone: SnowZone, at point: CGPoint) {
        if case .actor(let id) = zone.target {
            pressedActor = id
            dragZone = zone
            dragBegan = CACurrentMediaTime()
            dragStart = point
            return
        }
        switch zone.target {
        case .actor:
            return
        case .drift(let cardID):
            guard let card = visibleByID[cardID] else { return }
            makeRoom()
            let x = Double(point.x - card.rect.minX)
            let area = scoop(cardID, at: x, halfWidth: 12, amount: 3)
            let radius = min(max(7, (area / .pi).squareRoot()), 10)
            bodies.append(Body(id: nextID, kind: .ball, radius: radius, position: point, place: .held, born: now, blinkPhase: rng.next() * 4))
            heldID = nextID
            nextID += 1
            holdOffset = .zero
            pickedFrom = .free
            startedOnDrift = true
            radiusStep = Int(radius / 2)
            SnowHaptics.play(SnowHaptics.soft, 0.5)
        case .body(let id):
            guard let i = bodies.firstIndex(where: { $0.id == id }) else { return }
            heldID = id
            holdOffset = CGVector(dx: bodies[i].position.x - point.x, dy: bodies[i].position.y - point.y)
            pickedFrom = bodies[i].place
            bodies[i].place = .held
            bodies[i].velocity = .zero
            startedOnDrift = false
            radiusStep = Int(bodies[i].radius / 2)
            SnowHaptics.play(SnowHaptics.light, 0.5)
        }
        dragZone = zone
        dragBegan = CACurrentMediaTime()
        dragStart = point
        // Found it: the hint has done its job.
        if hintStart != nil { hintStart = now - 3.6 }
        UserDefaults.standard.set(true, forKey: Self.hintKey)
    }

    private func endDrag() {
        heldID = nil
        dragZone = nil
        mergeCandidate = nil
        pressedActor = nil
    }

    /// The ball rolls over a drift it touches, taking snow from under it.
    private func gather(_ body: inout Body, moved: Double) {
        for card in visible where card.fade > 0.5 {
            let x = Double(body.position.x - card.rect.minX)
            guard x > 0, x < Double(card.rect.width), let drift = drifts[card.id] else { continue }
            let surface = Double(card.rect.minY) + drift.drop(at: x) - height(drift, at: x)
            let gap = Double(body.position.y) + body.radius - surface
            guard gap > -8, gap < body.radius * 2 + 30 else { continue }
            let area = scoop(card.id, at: x, halfWidth: body.radius * 0.9, amount: min(2, moved / 4))
            let grown = (body.radius * body.radius + area * 2.6 / .pi).squareRoot()
            body.radius = min(Self.maxRadius, grown)
            return
        }
    }

    private func mergeTarget(for body: Body) -> Body? {
        bodies.first { $0.id != body.id && $0.kind == .ball && !$0.hidden && overlaps(body, $0, slack: 1.15) }
    }

    private func overlaps(_ a: Body, _ b: Body, slack: Double = 1) -> Bool {
        let reach = (a.radius + b.radius) * slack
        if b.kind == .snowman {
            // Anywhere on him: base, head or hat.
            let x = abs(Double(a.position.x - b.position.x))
            return x < a.radius + b.radius && Double(a.position.y) + a.radius > b.top && Double(a.position.y) - a.radius < Double(b.position.y) + b.radius
        }
        return hypot(Double(a.position.x - b.position.x), Double(a.position.y - b.position.y)) < reach
    }

    private func makeSnowman(from held: Body, and other: Body) {
        let base = max(held.radius, other.radius, 12)
        let head = min(max(min(held.radius, other.radius), base * 0.6), base * 0.8)
        let bottom = Double(other.position.y) + other.radius
        let man = Body(
            id: nextID, kind: .snowman, radius: base, head: head,
            position: CGPoint(x: other.position.x, y: bottom - base),
            place: other.place == .held ? .free : other.place,
            born: now, blinkPhase: rng.next() * 4, waveUntil: now + 1.8
        )
        nextID += 1
        bodies.removeAll { $0.id == held.id || $0.id == other.id }
        bodies.append(man)
        // A little sparkle as he appears.
        let center = CGPoint(x: man.position.x, y: man.position.y - base - head)
        for _ in 0..<18 {
            let angle = rng.next() * .pi * 2
            let speed = 60 + rng.next() * 140
            addGrain(at: center, velocity: CGVector(dx: cos(angle) * speed, dy: sin(angle) * speed - 40), life: 0.6 + rng.next() * 0.5, size: 1 + rng.next() * 1.4, tint: rng.next() < 0.6 ? .sparkle : .snow)
        }
        SnowHaptics.notice.notificationOccurred(.success)
    }

    /// At most ten snowballs and snowmen: the oldest one not in hand breaks up for a new one.
    private func makeRoom() {
        guard bodies.count >= 10, let oldest = bodies.first(where: { $0.id != heldID }) else { return }
        burst(oldest, upward: false)
        bodies.removeAll { $0.id == oldest.id }
    }

    // MARK: Snowballs and snowmen

    private func stepBodies(_ dt: Double) {
        var gone: [Int] = []
        for i in bodies.indices {
            var body = bodies[i]
            body.squash = max(0, body.squash - dt * 3.5)
            switch body.place {
            case .held:
                body.hidden = false
                body.fade = 1
            case let .resting(cardID, x):
                // Sitting in the snow on a card, moving with it; hidden while the card is off screen.
                guard let card = visibleByID[cardID], let drift = drifts[cardID] else {
                    body.hidden = true
                    break
                }
                let width = Double(card.rect.width)
                let along = min(max(x, body.radius * 0.7), width - body.radius * 0.7)
                let surface = Double(card.rect.minY) + drift.drop(at: along) - height(drift, at: along) * 0.5
                body.position = CGPoint(x: Double(card.rect.minX) + along, y: surface - body.radius * 0.94)
                body.fade = card.fade
                body.hidden = card.fade < 0.02
            case .free:
                body.hidden = false
                body.fade = 1
                let before = Double(body.position.y) + body.radius
                body.velocity.dy += 1700 * dt
                body.velocity.dx *= max(0, 1 - 0.5 * dt)
                body.position.x += body.velocity.dx * dt
                body.position.y += body.velocity.dy * dt
                body.spin += Double(body.velocity.dx) * dt / max(body.radius, 1)
                // The sides of the screen bounce it back.
                if Double(body.position.x) < body.radius {
                    body.position.x = body.radius
                    body.velocity.dx = abs(body.velocity.dx) * 0.4
                } else if Double(body.position.x) > Double(size.width) - body.radius {
                    body.position.x = Double(size.width) - body.radius
                    body.velocity.dx = -abs(body.velocity.dx) * 0.4
                }
                let after = Double(body.position.y) + body.radius
                if body.velocity.dy > 0, let card = surfaceHit(x: Double(body.position.x), from: before, to: after, inset: body.radius * 0.4) {
                    let impact = Double(body.velocity.dy)
                    let x = Double(body.position.x - card.rect.minX)
                    if impact > (body.kind == .ball ? 1250 : 950) {
                        // Too hard: it bursts, and its snow joins the drift.
                        burst(body, upward: true)
                        depositArea(card.id, at: x, area: .pi * body.radius * body.radius * 0.6, halfWidth: body.radius * 1.6)
                        gone.append(body.id)
                        SnowHaptics.play(SnowHaptics.rigid, min(1, impact / 1800))
                    } else {
                        body.place = .resting(card.id, x)
                        body.velocity = .zero
                        body.squash = min(1, impact / 700)
                        if impact > 150 {
                            puff(at: CGPoint(x: body.position.x, y: after), count: Int(min(8, impact / 120)), upward: true)
                            SnowHaptics.play(SnowHaptics.soft, min(1, 0.25 + impact / 1200))
                        }
                    }
                } else if Double(body.position.y) - body.radius > bottomLimit + 10 {
                    // Off the cards and down past the tab bar: it breaks up and falls away.
                    burst(body, upward: false)
                    gone.append(body.id)
                    SnowHaptics.play(SnowHaptics.light, 0.4)
                }
            }
            bodies[i] = body
        }
        if !gone.isEmpty { bodies.removeAll { gone.contains($0.id) } }
    }

    /// The first card whose snow the falling body reached this frame (or was just inside when let go).
    private func surfaceHit(x: Double, from before: Double, to after: Double, inset: Double) -> Visible? {
        for card in visible where card.fade > 0.5 {
            let along = x - Double(card.rect.minX)
            guard along > inset, along < Double(card.rect.width) - inset, let drift = drifts[card.id] else { continue }
            let surface = Double(card.rect.minY) + drift.drop(at: along) - height(drift, at: along) * 0.5
            if after >= surface && before <= surface + 24 { return card }
        }
        return nil
    }

    private func cardUnder(_ point: CGPoint) -> Visible? {
        visible.first { card in
            point.x >= card.rect.minX && point.x <= card.rect.maxX && abs(Double(point.y - card.rect.minY)) < 40
        }
    }

    // MARK: For the visitors

    var clock: Double { now }
    var bounds: CGSize { size }
    /// Below the navigation bar: where the page's own content starts.
    var topEdge: Double { topLimit }
    /// Just above the tab bar: what falls past here has missed every ledge.
    var bottomEdge: Double { bottomLimit }

    func random() -> Double { rng.next() }

    /// The top of the snow on a ledge at x (screen coordinates), or nil off its ends.
    func snowTop(on id: UUID, at x: Double) -> Double? {
        guard let card = visibleByID[id], let drift = drifts[id] else { return nil }
        let along = x - Double(card.rect.minX)
        guard along >= 0, along <= Double(card.rect.width) else { return nil }
        return Double(card.rect.minY) + drift.drop(at: along) - height(drift, at: along)
    }

    func sprinkle(at position: CGPoint, velocity: CGVector, life: Double, size: Double, tint: SnowTint) {
        addGrain(at: position, velocity: velocity, life: life, size: size, tint: tint)
    }

    /// A groove in a ledge's snow (a penguin sliding through it).
    func dig(on id: UUID, at x: Double, halfWidth: Double, amount: Double) {
        guard let card = visibleByID[id] else { return }
        _ = scoop(id, at: x - Double(card.rect.minX), halfWidth: halfWidth, amount: amount)
    }

    /// The tops of the hats of the snowmen standing on screen: somewhere for a robin to perch.
    var snowmanPerches: [(id: Int, top: CGPoint)] {
        bodies.compactMap { body in
            guard body.kind == .snowman, !body.hidden, body.fade > 0.9, body.id != heldID, now - body.born > 1 else { return nil }
            if case .resting = body.place { return (body.id, CGPoint(x: Double(body.position.x), y: body.top)) }
            return nil
        }
    }

    func snowmanPerch(_ id: Int) -> CGPoint? {
        snowmanPerches.first { $0.id == id }?.top
    }

    // MARK: Powder

    private func addGrain(at position: CGPoint, velocity: CGVector, life: Double, size: Double, tint: SnowTint) {
        if grains.count > 700 { grains.removeFirst(grains.count - 700) }
        grains.append(Grain(position: position, velocity: velocity, life: life, total: life, size: size, tint: tint))
    }

    private func puff(at point: CGPoint, count: Int, upward: Bool) {
        for _ in 0..<count {
            let up = upward ? -(40 + rng.next() * 110) : 20 + rng.next() * 60
            addGrain(at: point, velocity: CGVector(dx: (rng.next() - 0.5) * 120, dy: up), life: 0.45 + rng.next() * 0.45, size: 0.8 + rng.next() * 1.2, tint: .snow)
        }
    }

    /// A snowball or snowman breaking up: powder, and for a snowman his coal, carrot and scarf.
    private func burst(_ body: Body, upward: Bool) {
        let center = CGPoint(x: body.position.x, y: body.position.y - (body.kind == .snowman ? body.radius * 0.6 : 0))
        let count = Int(min(70, body.radius * 3)) + (body.kind == .snowman ? 30 : 0)
        for _ in 0..<count {
            let angle = upward ? -.pi * rng.next() : rng.next() * .pi * 2
            let speed = 60 + rng.next() * (upward ? 260 : 160)
            let spread = CGPoint(x: center.x + (rng.next() - 0.5) * body.radius, y: center.y + (rng.next() - 0.5) * body.radius)
            addGrain(at: spread, velocity: CGVector(dx: cos(angle) * speed, dy: sin(angle) * speed + (upward ? 0 : 60)), life: 0.8 + rng.next() * 0.9, size: 0.8 + rng.next() * 2.2, tint: .snow)
        }
        guard body.kind == .snowman else { return }
        let bits: [(SnowTint, Int, Double)] = [(.carrot, 1, 3.2), (.coal, 7, 1.8), (.scarf, 5, 2.2)]
        for (tint, n, size) in bits {
            for _ in 0..<n {
                addGrain(at: CGPoint(x: center.x, y: center.y - body.head), velocity: CGVector(dx: (rng.next() - 0.5) * 220, dy: -60 - rng.next() * 160), life: 1.2 + rng.next() * 0.6, size: size, tint: tint)
            }
        }
    }

    /// A hard scroll: a little snow flies off the top of the card.
    private func spill(_ card: Visible) {
        guard var drift = drifts[card.id] else { return }
        for i in stride(from: 0, to: drift.heights.count, by: 2) where drift.heights[i] > 1.5 {
            let take = drift.heights[i] * 0.1
            drift.heights[i] -= take
            if i + 1 < drift.heights.count { drift.heights[i + 1] -= drift.heights[i + 1] * 0.1 }
            if rng.next() < 0.35 {
                let x = Double(card.rect.minX) + Double(i) * Self.step
                let y = Double(card.rect.minY) + drift.drop(at: Double(i) * Self.step) - drift.heights[i]
                addGrain(at: CGPoint(x: x, y: y), velocity: CGVector(dx: (rng.next() - 0.5) * 80, dy: -30 + rng.next() * 90), life: 0.8 + rng.next() * 0.6, size: 0.8 + rng.next() * 1.4, tint: .snow)
            }
        }
        drifts[card.id] = drift
    }

    private func stepGrains(_ dt: Double) {
        guard !grains.isEmpty else { return }
        for i in grains.indices {
            var grain = grains[i]
            grain.life -= dt
            let gravity: Double
            switch grain.tint {
            case .sparkle: gravity = 120
            case .heart: gravity = -70
            case .red, .green, .gold, .blue: gravity = 520
            default: gravity = 900
            }
            grain.velocity.dy += gravity * dt
            grain.velocity.dx *= max(0, 1 - 1.8 * dt)
            grain.position.x += grain.velocity.dx * dt
            grain.position.y += grain.velocity.dy * dt
            grains[i] = grain
        }
        let bottom = size.height + 20
        grains.removeAll { $0.life <= 0 || $0.position.y > bottom }
    }

    // MARK: Hint

    /// Once ever: when a card has a good drift on it, "Drag the snow" for a few seconds.
    private func stepHint() {
        guard hintStart == nil, !UserDefaults.standard.bool(forKey: Self.hintKey), let since = snowingSince, now - since > 6 else { return }
        guard let card = visible.first(where: { card in
            guard !card.isBar, card.fade > 0.9, let drift = drifts[card.id] else { return false }
            return drift.heights.reduce(0, +) / Double(max(drift.heights.count, 1)) > 3
        }) else { return }
        hintCard = card.id
        hintStart = now
        UserDefaults.standard.set(true, forKey: Self.hintKey)
    }

    private func drawHint(dark: Bool, in context: inout GraphicsContext) {
        guard let start = hintStart, let id = hintCard, let card = visibleByID[id] else { return }
        let age = now - start
        guard age < 4.5 else { return }
        let alpha = min(1, age / 0.4) * min(1, (4.5 - age) / 0.5) * card.fade
        let text = context.resolve(
            Text("Drag the snow into a snowball")
                .font(Theme.sans(13, .semibold))
                .foregroundStyle(dark ? Color.black : Color.white)
        )
        let size = text.measure(in: CGSize(width: 300, height: 40))
        let bob = sin(age * 4) * 2
        let pill = CGRect(x: card.rect.midX - size.width / 2 - 12, y: card.rect.minY - 46 + bob, width: size.width + 24, height: size.height + 12)
        var layer = context
        layer.opacity = alpha
        layer.fill(Path(roundedRect: pill, cornerRadius: pill.height / 2), with: .color(dark ? .white : Color(white: 0.12)))
        layer.draw(text, at: CGPoint(x: pill.midX, y: pill.midY), anchor: .center)
    }

    // MARK: Flakes

    private func stepFlakes(_ dt: Double) {
        let across = size.width + 24
        // Gusts that come and go, sometimes back the other way; near flakes feel them most.
        let wind = 9 * sin(now * 0.11) + 5 * sin(now * 0.37 + 1.3) + 2.5 * sin(now * 1.1 + 0.4)
        for i in flakes.indices {
            var flake = flakes[i]
            let before = flake.y + flake.radius * 0.6
            // A flake flutters: it slows and quickens a little as it tips.
            let flutter = 1 + 0.18 * sin(now * (0.8 + flake.swaySpeed) + flake.phase * 1.7)
            flake.y += flake.speed * flutter * dt
            var x = (flake.x + (flake.drift + wind * (0.4 + flake.depth)) * dt).truncatingRemainder(dividingBy: across)
            if x < 0 { x += across }
            flake.x = x
            flake.drawnX = flake.x - 12
                + flake.sway * sin(now * flake.swaySpeed + flake.phase)
                + flake.sway * 0.35 * sin(now * flake.swaySpeed * 2.7 + flake.phase * 1.9)
            flake.rotation += flake.spin * dt
            let after = flake.y + flake.radius * 0.6
            if flake.settles, let card = landing(flake, from: before, to: after) {
                deposit(on: card, at: flake.drawnX - card.rect.minX, depth: flake.depth)
                respawn(&flake)
            } else if flake.y > size.height + 12 {
                respawn(&flake)
            }
            flakes[i] = flake
        }
    }

    private func makeFlakes() {
        let count = min(160, max(24, Int(size.width * size.height / 6000)))
        flakes = (0..<count).map { _ in
            Flake(
                x: rng.next() * (size.width + 24),
                y: rng.next() * (size.height + 24) - 12,
                depth: pow(rng.next(), 1.6), // mostly far, a few near
                sway: 6 + 16 * rng.next(),
                swaySpeed: 0.3 + 0.6 * rng.next(),
                phase: rng.next() * .pi * 2,
                opacity: 0.45 + 0.45 * rng.next(),
                rotation: rng.next() * .pi,
                spin: (rng.next() - 0.5) * 1.6
            )
        }
        // About one in five of the middle and near flakes is an ice crystal.
        for i in flakes.indices where flakes[i].depth > 0.33 && rng.next() < 0.22 {
            flakes[i].crystal = Int(rng.next() * Double(Self.crystals.count))
        }
    }

    private func respawn(_ flake: inout Flake) {
        flake.y = -12 - rng.next() * 60
        flake.x = rng.next() * (size.width + 24)
    }

    private func dot(_ flake: Flake) -> Path {
        let r = flake.radius
        return Path(ellipseIn: CGRect(x: flake.drawnX - r, y: flake.y - r, width: r * 2, height: r * 2))
    }

    // MARK: Drifts

    /// The first card the flake reached this frame, if any: it crossed the top of the snow there.
    private func landing(_ flake: Flake, from before: Double, to after: Double) -> Visible? {
        for card in visible where card.fade > 0.5 {
            // A card moving fast (a scroll) doesn't scoop up the flakes it passes.
            if let last = lastTops[card.id], abs(last - Double(card.rect.minY)) > 4 { continue }
            let x = flake.drawnX - Double(card.rect.minX)
            guard x > 0, x < Double(card.rect.width), let drift = drifts[card.id] else { continue }
            let surface = Double(card.rect.minY) + drift.drop(at: x) - height(drift, at: x)
            if before < surface && after >= surface { return card }
        }
        return nil
    }

    private func prepareDrift(_ id: UUID, width: Double, cornerRadius: Double) {
        if let drift = drifts[id], abs(drift.width - width) < 1 { return }
        let count = max(2, Int(width / Self.step) + 1)
        let seed = rng.next() * 100
        // Thinner where the corner curves away (snow slides off a slope), none at the very side.
        let edge = max(12, cornerRadius * 0.9)
        let limits = (0..<count).map { i -> Double in
            let x = Double(i) * Self.step
            let mounds = 0.6 * sin(x * 0.045 + seed) + 0.4 * sin(x * 0.13 + seed * 1.7)
            let fromEdge = min(x, width - x)
            let t = min(1, max(0, fromEdge / edge))
            let taper = t * t * (3 - 2 * t)
            return (7 + 2.5 * mounds) * taper
        }
        // A card already on screen keeps what it had (resampled); a new one starts with a dusting.
        let old = drifts[id]
        let heights = limits.indices.map { i -> Double in
            if let old { return min(limits[i], height(old, at: Double(i) * Self.step * old.width / max(width, 1))) }
            return limits[i] * 0.22
        }
        drifts[id] = Drift(heights: heights, limits: limits, width: width, cornerRadius: cornerRadius, seed: seed)
    }

    private func height(_ drift: Drift, at x: Double) -> Double {
        let position = min(max(x / Self.step, 0), Double(drift.heights.count - 1))
        let i = Int(position)
        let j = min(i + 1, drift.heights.count - 1)
        let t = position - Double(i)
        return drift.heights[i] * (1 - t) + drift.heights[j] * t
    }

    private func deposit(on card: Visible, at x: Double, depth: Double) {
        guard var drift = drifts[card.id] else { return }
        let center = x / Self.step
        let spread = 3.5 + 2.0 * depth // in steps
        let amount = 0.55 + 0.5 * depth
        let from = max(0, Int(center - spread * 3))
        let to = min(drift.heights.count - 1, Int(center + spread * 3))
        if from <= to {
            for i in from...to {
                let d = (Double(i) - center) / spread
                drift.heights[i] = min(drift.limits[i], drift.heights[i] + amount * exp(-d * d / 2))
            }
        }
        drifts[card.id] = drift
    }

    /// Snow added back to a drift (a burst snowball, a tap's scoop), spread around x.
    private func depositArea(_ id: UUID, at x: Double, area: Double, halfWidth: Double) {
        guard var drift = drifts[id] else { return }
        let from = max(0, Int((x - halfWidth) / Self.step))
        let to = min(drift.heights.count - 1, Int((x + halfWidth) / Self.step))
        guard from <= to else { return }
        let each = area / (Double(to - from + 1) * Self.step)
        for i in from...to {
            let fall = 1 - abs(Double(i) * Self.step - x) / max(halfWidth, 1)
            drift.heights[i] = min(drift.limits[i] * 1.2, drift.heights[i] + each * (0.5 + fall))
        }
        drifts[id] = drift
    }

    /// Takes snow from a drift around x (at most `amount` deep at the middle); returns the area taken.
    private func scoop(_ id: UUID, at x: Double, halfWidth: Double, amount: Double) -> Double {
        guard var drift = drifts[id], halfWidth > 0 else { return 0 }
        let from = max(0, Int((x - halfWidth) / Self.step))
        let to = min(drift.heights.count - 1, Int((x + halfWidth) / Self.step))
        guard from <= to else { return 0 }
        var taken = 0.0
        for i in from...to {
            let weight = max(0, 1 - abs(Double(i) * Self.step - x) / halfWidth)
            let take = min(drift.heights[i], amount * weight)
            drift.heights[i] -= take
            taken += take * Self.step
        }
        drifts[id] = drift
        return taken
    }

    /// Steep steps slide down a little, so the drift stays soft and rounded.
    private func settle(_ id: UUID) {
        guard var drift = drifts[id], drift.heights.count > 1 else { return }
        for i in 0..<(drift.heights.count - 1) {
            let difference = drift.heights[i] - drift.heights[i + 1]
            guard abs(difference) > 0.5 else { continue }
            let move = (abs(difference) - 0.5) * 0.3 * (difference > 0 ? 1 : -1)
            drift.heights[i] -= move
            drift.heights[i + 1] = min(drift.limits[i + 1] * 1.2, drift.heights[i + 1] + move)
        }
        drifts[id] = drift
    }

    // MARK: Publishing to SwiftUI

    private func publish() {
        var zones: [SnowZone] = []
        for card in visible where card.fade > 0.7 {
            guard let drift = drifts[card.id], let deepest = drift.heights.max(), deepest > 1.5 else { continue }
            let r = card.rect
            // A card's drift can be taken a little inside its edge; the tab bar's stops at the bar, whose buttons come first.
            let above = card.isBar ? 6.0 : 12.0
            let below = card.isBar ? 0.0 : 6.0
            zones.append(SnowZone(id: "drift-\(card.id)", target: .drift(card.id), rect: CGRect(x: r.minX + 10, y: r.minY - deepest - above, width: r.width - 20, height: deepest + above + below), round: false))
        }
        for body in bodies where !body.hidden && body.fade > 0.7 {
            let top = body.top - 6
            let bottom = Double(body.position.y) + body.radius + 6
            let reach = body.radius + 8
            zones.append(SnowZone(id: "body-\(body.id)", target: .body(body.id), rect: CGRect(x: Double(body.position.x) - reach, y: top, width: reach * 2, height: bottom - top), round: body.kind == .ball))
        }
        zones.append(contentsOf: cast.zones())
        // The zone a drag began on stays, wherever it went, or SwiftUI would end the drag.
        if let zone = dragZone, !zones.contains(where: { $0.id == zone.id }) { zones.append(zone) }

        let lively = heldID != nil || !grains.isEmpty || bodies.contains { $0.place == .free }
        guard lively != lastLively || differ(zones, lastPublished) else { return }
        lastPublished = zones
        lastLively = lively
        let touch = self.touch
        DispatchQueue.main.async {
            touch?.zones = zones
            touch?.lively = lively
        }
    }

    private func differ(_ a: [SnowZone], _ b: [SnowZone]) -> Bool {
        guard a.count == b.count else { return true }
        for (x, y) in zip(a, b) {
            if x.id != y.id || abs(x.rect.minX - y.rect.minX) > 1.5 || abs(x.rect.minY - y.rect.minY) > 1.5 || abs(x.rect.width - y.rect.width) > 1.5 || abs(x.rect.height - y.rect.height) > 1.5 {
                return true
            }
        }
        return false
    }

    // MARK: Drawing

    private func drawDrift(_ drift: Drift, on rect: CGRect, fade: Double, dark: Bool, in context: inout GraphicsContext) {
        // Along the card's edge (straight, then round the corners), just over its hairline.
        let n = drift.heights.count
        let xs = (0..<n).map { min(Double($0) * Self.step, Double(rect.width)) }
        let edgeY = xs.map { Double(rect.minY) + drift.drop(at: $0) + 0.5 }
        // Each height averaged with its neighbours, for a soft crest.
        let soft = (0..<n).map { i in
            (drift.heights[max(i - 1, 0)] + 2 * drift.heights[i] + drift.heights[min(i + 1, n - 1)]) / 4
        }
        let points = (0..<n).map { CGPoint(x: Double(rect.minX) + xs[$0], y: edgeY[$0] - 0.5 - soft[$0]) }
        guard let first = points.first, let last = points.last else { return }

        // A smooth line through the heights (curves between the midpoints).
        var crest = Path()
        crest.move(to: first)
        for i in 1..<points.count {
            let mid = CGPoint(x: (points[i - 1].x + points[i].x) / 2, y: (points[i - 1].y + points[i].y) / 2)
            crest.addQuadCurve(to: mid, control: points[i - 1])
        }
        crest.addLine(to: last)

        var shape = crest
        for i in stride(from: n - 1, through: 0, by: -1) {
            shape.addLine(to: CGPoint(x: Double(rect.minX) + xs[i], y: edgeY[i]))
        }
        shape.closeSubpath()

        let deepest = drift.limits.max() ?? 8
        let shade = dark ? Color(red: 0.80, green: 0.85, blue: 0.93) : Color(red: 0.84, green: 0.89, blue: 0.97)
        context.drawLayer { layer in
            layer.opacity = fade
            // A soft shadow lifts it off the card (in Light, white on a pale card would vanish without it).
            layer.addFilter(.shadow(color: .black.opacity(dark ? 0.35 : 0.16), radius: 1.5, y: 0.8))
            layer.fill(shape, with: .linearGradient(
                Gradient(colors: [.white, .white, shade]),
                startPoint: CGPoint(x: rect.midX, y: rect.minY - deepest),
                endPoint: CGPoint(x: rect.midX, y: rect.minY)
            ))
        }
        if !dark {
            context.stroke(crest, with: .color(Self.outline.opacity(0.8 * fade)), lineWidth: 0.6)
        }

        // Frost: a few glints along the crest, each catching the light for a moment, then another.
        let glint = dark ? Color.white : Color(red: 0.55, green: 0.70, blue: 0.98)
        for k in 0..<4 {
            let cycle = 1.6 + Double(k) * 0.37
            let slot = floor((now + Double(k) * 0.53) / cycle)
            let life = ((now + Double(k) * 0.53) / cycle) - slot
            let pick = abs(sin(slot * 12.9898 + drift.seed * 78.233 + Double(k) * 4.1)) // which point, this time
            let i = min(n - 1, max(0, Int(pick * Double(n))))
            guard soft[i] > 2.5 else { continue }
            let shine = pow(sin(life * .pi), 3) * fade
            let p = CGPoint(x: Double(points[i].x), y: Double(points[i].y) + 1.2)
            let arm = 2.2 + 2.2 * shine
            var star = Path()
            star.move(to: CGPoint(x: Double(p.x) - arm, y: Double(p.y)))
            star.addLine(to: CGPoint(x: Double(p.x) + arm, y: Double(p.y)))
            star.move(to: CGPoint(x: Double(p.x), y: Double(p.y) - arm))
            star.addLine(to: CGPoint(x: Double(p.x), y: Double(p.y) + arm))
            context.stroke(star, with: .color(glint.opacity(0.9 * shine)), style: StrokeStyle(lineWidth: 0.8, lineCap: .round))
            context.fill(Path(ellipseIn: CGRect(x: Double(p.x) - 1, y: Double(p.y) - 1, width: 2, height: 2)), with: .color(glint.opacity(shine)))
        }
    }

    private static let outline = Color(red: 0.70, green: 0.77, blue: 0.88)
    private static let coal = Color(red: 0.11, green: 0.11, blue: 0.13)
    private static let carrot = Color(red: 0.98, green: 0.55, blue: 0.15)
    private static let scarf = Color(red: 0.86, green: 0.20, blue: 0.22)
    private static let twig = Color(red: 0.45, green: 0.30, blue: 0.18)

    private func drawBody(_ body: Body, dark: Bool, in context: inout GraphicsContext) {
        let pop = body.kind == .snowman ? popIn(now - body.born) : 1
        var layer = context
        layer.opacity = body.fade
        // Scaled about the bottom of the ball, so a landing squashes it into the snow.
        layer.translateBy(x: body.position.x, y: Double(body.position.y) + body.radius)
        layer.scaleBy(x: (1 + 0.12 * body.squash) * pop, y: (1 - 0.16 * body.squash) * pop)
        let r = body.radius

        if body.id == mergeCandidate {
            let pulse = 0.55 + 0.3 * sin(now * 10)
            layer.stroke(Path(ellipseIn: CGRect(x: -r - 5, y: -2 * r - 5, width: 2 * r + 10, height: 2 * r + 10)), with: .color((dark ? Color.white : Self.outline).opacity(pulse)), lineWidth: 2)
        }
        layer.drawLayer { shadowed in
            shadowed.addFilter(.shadow(color: .black.opacity(dark ? 0.4 : 0.18), radius: 2, y: 1.2))
            if body.kind == .snowman {
                drawSnowman(body, dark: dark, in: &shadowed)
            } else {
                drawBall(center: CGPoint(x: 0, y: -r), radius: r, spin: body.spin, dark: dark, in: &shadowed)
            }
        }
    }

    private func drawBall(center c: CGPoint, radius r: Double, spin: Double, flecks: Bool = true, dark: Bool, in context: inout GraphicsContext) {
        let rect = CGRect(x: Double(c.x) - r, y: Double(c.y) - r, width: r * 2, height: r * 2)
        let shade = dark ? Color(red: 0.76, green: 0.82, blue: 0.92) : Color(red: 0.80, green: 0.86, blue: 0.95)
        context.fill(Path(ellipseIn: rect), with: .radialGradient(
            Gradient(colors: [.white, .white, shade]),
            center: CGPoint(x: Double(c.x) - r * 0.35, y: Double(c.y) - r * 0.4),
            startRadius: 0, endRadius: r * 1.6
        ))
        // A few flecks that turn as it rolls (not on a snowman, where they'd pass for buttons).
        for k in 0..<3 where flecks {
            let angle = spin + Double(k) * 2.1
            let p = CGPoint(x: Double(c.x) + cos(angle) * r * 0.55, y: Double(c.y) + sin(angle) * r * 0.5)
            let s = max(0.8, r * 0.07)
            context.fill(Path(ellipseIn: CGRect(x: Double(p.x) - s, y: Double(p.y) - s, width: s * 2, height: s * 2)), with: .color(shade))
        }
        if !dark {
            context.stroke(Path(ellipseIn: rect), with: .color(Self.outline.opacity(0.7)), lineWidth: 0.6)
        }
    }

    /// Base ball with buttons and twig arms, a red scarf, the head with coal eyes, a carrot and a smile, and a top hat.
    private func drawSnowman(_ body: Body, dark: Bool, in context: inout GraphicsContext) {
        let r = body.radius
        let h = body.head
        let waving = now < body.waveUntil
        let headY = -2 * r - h * 0.8

        // Arms first, behind the base. The right one waves.
        let arm = max(1.4, r * 0.09)
        for side in [-1.0, 1.0] {
            let lift = side > 0 && waving ? sin(now * 16) * r * 0.35 : 0
            let from = CGPoint(x: side * r * 0.75, y: -r * 1.45)
            let to = CGPoint(x: side * r * 1.6, y: -r * 2.05 - lift)
            var stick = Path()
            stick.move(to: from)
            stick.addLine(to: to)
            let fork = CGPoint(x: Double(from.x) + Double(to.x - from.x) * 0.68, y: Double(from.y) + Double(to.y - from.y) * 0.68)
            stick.move(to: fork)
            stick.addLine(to: CGPoint(x: Double(fork.x) + side * r * 0.12, y: Double(fork.y) - r * 0.32))
            context.stroke(stick, with: .color(Self.twig), style: StrokeStyle(lineWidth: arm, lineCap: .round))
        }

        drawBall(center: CGPoint(x: 0, y: -r), radius: r, spin: body.spin, flecks: false, dark: dark, in: &context)
        for y in [-1.4, -1.0, -0.6] {
            let s = max(1, r * 0.075)
            context.fill(Path(ellipseIn: CGRect(x: -s, y: r * y - s, width: s * 2, height: s * 2)), with: .color(Self.coal))
        }

        drawBall(center: CGPoint(x: 0, y: headY), radius: h, spin: 0, flecks: false, dark: dark, in: &context)

        // Scarf: a band at the neck and a tail.
        let neck = -2 * r + h * 0.05
        context.fill(Path(roundedRect: CGRect(x: -h * 0.95, y: neck - h * 0.2, width: h * 1.9, height: h * 0.34), cornerRadius: h * 0.14), with: .color(Self.scarf))
        var tail = Path()
        tail.move(to: CGPoint(x: h * 0.35, y: neck))
        tail.addLine(to: CGPoint(x: h * 0.7, y: neck))
        tail.addLine(to: CGPoint(x: h * 0.8, y: neck + h * 0.85))
        tail.addLine(to: CGPoint(x: h * 0.45, y: neck + h * 0.8))
        tail.closeSubpath()
        context.fill(tail, with: .color(Self.scarf.opacity(0.92)))

        // Face: rosy cheeks, coal eyes (that blink), a carrot nose and a smile of coal.
        for side in [-1.0, 1.0] {
            context.fill(Path(ellipseIn: CGRect(x: side * h * 0.55 - h * 0.13, y: headY + h * 0.12, width: h * 0.26, height: h * 0.2)), with: .color(Color(red: 1, green: 0.55, blue: 0.6).opacity(0.35)))
        }
        let blinking = (now + body.blinkPhase).truncatingRemainder(dividingBy: 3.8) < 0.13
        let eye = h * 0.1
        for side in [-1.0, 1.0] {
            let height = blinking ? eye * 0.35 : eye * 2
            context.fill(Path(ellipseIn: CGRect(x: side * h * 0.32 - eye, y: headY - h * 0.2 - height / 2, width: eye * 2, height: height)), with: .color(Self.coal))
        }
        var nose = Path()
        nose.move(to: CGPoint(x: h * 0.02, y: headY - h * 0.11))
        nose.addLine(to: CGPoint(x: h * 0.8, y: headY + h * 0.02))
        nose.addLine(to: CGPoint(x: h * 0.02, y: headY + h * 0.09))
        nose.closeSubpath()
        context.fill(nose, with: .color(Self.carrot))
        for k in 0..<5 {
            let angle = Double.pi * (0.2 + 0.15 * Double(k))
            let s = max(0.7, h * 0.05)
            let p = CGPoint(x: cos(angle) * h * 0.42, y: headY + h * 0.2 + sin(angle) * h * 0.2)
            context.fill(Path(ellipseIn: CGRect(x: Double(p.x) - s, y: Double(p.y) - s, width: s * 2, height: s * 2)), with: .color(Self.coal))
        }

        // Top hat, with a red band; a faint rim so it shows on a dark page.
        let brimY = headY - h * 0.78
        let brim = CGRect(x: -h * 0.95, y: brimY - h * 0.1, width: h * 1.9, height: h * 0.2)
        let crown = CGRect(x: -h * 0.6, y: brimY - h * 1.0, width: h * 1.2, height: h * 0.95)
        context.fill(Path(roundedRect: crown, cornerRadius: h * 0.08), with: .color(Self.coal))
        context.fill(Path(CGRect(x: crown.minX, y: crown.maxY - h * 0.24, width: crown.width, height: h * 0.16)), with: .color(Self.scarf))
        context.fill(Path(roundedRect: brim, cornerRadius: h * 0.1), with: .color(Self.coal))
        if dark {
            context.stroke(Path(roundedRect: crown, cornerRadius: h * 0.08), with: .color(.white.opacity(0.25)), lineWidth: 0.6)
            context.stroke(Path(roundedRect: brim, cornerRadius: h * 0.1), with: .color(.white.opacity(0.25)), lineWidth: 0.6)
        }
    }

    private func drawGrains(dark: Bool, in context: inout GraphicsContext) {
        for grain in grains {
            let alpha = min(1, grain.life / grain.total * 1.6)
            let color: Color
            switch grain.tint {
            case .snow: color = dark ? .white : Color(red: 0.72, green: 0.80, blue: 0.92)
            case .sparkle: color = Color(red: 1, green: 0.9, blue: 0.55)
            case .carrot: color = Self.carrot
            case .coal: color = Self.coal
            case .scarf, .red: color = Self.scarf
            case .heart: color = Color(red: 1, green: 0.42, blue: 0.55)
            case .green: color = Color(red: 0.16, green: 0.68, blue: 0.4)
            case .gold: color = Color(red: 0.97, green: 0.78, blue: 0.3)
            case .blue: color = Color(red: 0.3, green: 0.58, blue: 0.98)
            }
            let s = grain.size
            switch grain.tint {
            case .heart:
                context.fill(snowHeart(at: grain.position, size: s), with: .color(color.opacity(alpha)))
            case .red, .green, .gold, .blue:
                // Confetti: little slips of paper, turning as they fall.
                var slip = context
                slip.translateBy(x: grain.position.x, y: grain.position.y)
                slip.rotate(by: .radians(grain.life * 9 + s * 7))
                slip.fill(Path(CGRect(x: -s, y: -s * 0.55, width: s * 2, height: s * 1.1)), with: .color(color.opacity(alpha)))
            default:
                context.fill(Path(ellipseIn: CGRect(x: Double(grain.position.x) - s, y: Double(grain.position.y) - s, width: s * 2, height: s * 2)), with: .color(color.opacity(alpha)))
            }
        }
    }

    /// 0 to 1 with a little overshoot: the snowman pops into place.
    private func popIn(_ t: Double) -> Double {
        let x = min(max(t / 0.45, 0), 1)
        let c1 = 1.70158
        let c3 = c1 + 1
        return 1 + c3 * pow(x - 1, 3) + c1 * pow(x - 1, 2)
    }
}

/// Haptics for the snow, at most one every 45 ms so a quick run of them stays a texture, not a buzz.
enum SnowHaptics {
    static let soft = UIImpactFeedbackGenerator(style: .soft)
    static let light = UIImpactFeedbackGenerator(style: .light)
    static let rigid = UIImpactFeedbackGenerator(style: .rigid)
    static let medium = UIImpactFeedbackGenerator(style: .medium)
    static let notice = UINotificationFeedbackGenerator()
    static let selection = UISelectionFeedbackGenerator()
    private static var last = 0.0

    static func play(_ generator: UIImpactFeedbackGenerator, _ intensity: Double) {
        let time = CACurrentMediaTime()
        guard time - last > 0.045 else { return }
        last = time
        generator.impactOccurred(intensity: min(1, max(0.1, intensity)))
    }
}

/// A small seeded generator, so the snow looks the same on every launch.
private struct SplitMix {
    var state: UInt64
    init(seed: UInt64) { state = seed }

    /// A Double in 0..<1.
    mutating func next() -> Double {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        z ^= z >> 31
        return Double(z >> 11) / Double(1 << 53)
    }
}
