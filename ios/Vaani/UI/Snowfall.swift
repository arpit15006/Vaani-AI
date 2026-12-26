import Combine
import SwiftUI
import UIKit

/// The holiday season the snowfall shows in: December 1 to January 6, every year.
enum SnowSeason {
    static func contains(_ date: Date = .now, calendar: Calendar = .current) -> Bool {
        let day = calendar.dateComponents([.month, .day], from: date)
        return day.month == 12 || (day.month == 1 && (day.day ?? 32) <= 6)
    }
}

/// Snow over the app in the holiday season, settling into drifts on top of the cards and the tab bar
/// (the bar's is left off on Talk, where the chat's message box sits on it).
/// Drag a drift into a snowball, put two together for a snowman, throw them, shake the phone to clear
/// it all. Each page has its own visitor (see `SnowCast`), and Santa's sleigh passes now and then.
///
/// Only the snow and its visitors take touches; everywhere else touches go to the app as usual.
/// Hidden from VoiceOver, and stops for Reduce Motion, Low Power Mode, in the background, or when
/// switched off in Settings.
struct Snowfall: View {
    /// Where the cards are (they report it themselves, see `cardBackground`).
    let surfaces: SnowSurfaces
    /// The page showing: each has its own visitor.
    let tab: AppTab

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var scheme
    @Environment(\.scenePhase) private var phase
    @AppStorage(Snowfall.key) private var enabled = true
    @State private var lowPower = ProcessInfo.processInfo.isLowPowerModeEnabled
    /// Everything that's falling, settled or built, kept between frames (and while switched off).
    @State private var snow = SnowSimulation()
    @State private var touch = SnowTouch()
    @GestureState private var dragging = false

    /// The Settings switch (on by default).
    static let key = "vaani.snow"

    private var falling: Bool {
        enabled && SnowSeason.contains() && !reduceMotion && !lowPower && phase == .active && !Self.disabledForTests
    }

    private var scene: SnowScene {
        switch tab {
        case .today: .today
        case .briefings: .briefings
        case .talk: .talk
        case .people: .people
        case .settings: .settings
        }
    }

    var body: some View {
        ZStack {
            if falling {
                GeometryReader { proxy in
                    let origin = proxy.frame(in: .global).origin
                    let scene = scene
                    ZStack(alignment: .topLeading) {
                        TimelineView(.animation(minimumInterval: touch.lively ? nil : 1.0 / 30)) { timeline in
                            Canvas { context, size in
                                let window = Self.window
                                snow.step(
                                    to: timeline.date.timeIntervalSinceReferenceDate,
                                    size: size,
                                    origin: origin,
                                    insets: window?.safeAreaInsets ?? .zero,
                                    surfaces: surfaces.surfaces,
                                    // Not on Talk: the chat's message box sits right on the tab bar, and nothing may lie over it.
                                    bar: scene == .talk ? nil : TabBarLedge.surface(in: window),
                                    scene: scene
                                )
                                snow.draw(in: &context, dark: scheme == .dark)
                            }
                        }
                        .allowsHitTesting(false)

                        ForEach(touch.zones) { zone in
                            grabbable(zone)
                        }
                    }
                    .frame(width: proxy.size.width, height: proxy.size.height)
                    .coordinateSpace(.named(Self.space))
                }
                .transition(.opacity)
                .onAppear { snow.touch = touch }
            }
        }
        .animation(.easeInOut(duration: 0.8), value: falling)
        .ignoresSafeArea()
        .accessibilityHidden(true)
        // The drag was cut short (the snow switched off, a call came in): let go of what's held.
        .onChange(of: dragging) { _, now in if !now { snow.cancel() } }
        .onReceive(NotificationCenter.default.publisher(for: .vaaniShake)) { _ in
            if falling { snow.shake() }
        }
        .onReceive(NotificationCenter.default.publisher(for: .NSProcessInfoPowerStateDidChange).receive(on: RunLoop.main)) { _ in
            lowPower = ProcessInfo.processInfo.isLowPowerModeEnabled
        }
    }

    /// A drift, snowball, snowman or visitor a finger can take: only its own shape takes the touch.
    private func grabbable(_ zone: SnowZone) -> some View {
        Color.clear
            .contentShape(zone.round ? AnyShape(Circle()) : AnyShape(Rectangle()))
            .frame(width: zone.rect.width, height: zone.rect.height)
            .position(x: zone.rect.midX, y: zone.rect.midY)
            .gesture(
                DragGesture(minimumDistance: 0, coordinateSpace: .named(Self.space))
                    .updating($dragging) { _, state, _ in state = true }
                    .onChanged { value in snow.grab(zone, at: value.location) }
                    .onEnded { value in snow.release(at: value.location, velocity: value.velocity) }
            )
    }

    private static let space = "snow"

    /// The app's window: its safe area (drifts fade out under the navigation bar), and the tab bar in it.
    private static var window: UIWindow? {
        let scene = UIApplication.shared.connectedScenes.first { $0.activationState == .foregroundActive } as? UIWindowScene
        return scene?.keyWindow
    }

    /// UI tests wait for the app to go idle, which a never-ending animation would stop.
    static let disabledForTests = ProcessInfo.processInfo.arguments.contains("-noSnow")
}

/// The floating tab bar, as a ledge for the snow: its glass capsule, in window coordinates.
/// Only a bar along the bottom counts (an iPad's is at the top, and there's none in a sidebar).
private enum TabBarLedge {
    private static weak var bar: UITabBar?
    private static var lookedAt = 0.0

    static func surface(in window: UIWindow?) -> SnowSurfaces.Surface? {
        guard let window else { return nil }
        if bar?.window !== window {
            // Not found yet (or gone): look again, but not on every frame.
            let now = CACurrentMediaTime()
            guard now - lookedAt > 1 else { return nil }
            lookedAt = now
            bar = find(in: window)
        }
        guard let bar, !bar.isHidden, bar.alpha > 0.5 else { return nil }
        // The capsule is the bar's widest child that's narrower than the bar; an edge-to-edge bar is used whole.
        let children = bar.subviews.filter { !$0.isHidden && $0.alpha > 0.5 && $0.bounds.width > 120 && $0.bounds.height >= 40 }
        let capsule = children.first { String(describing: type(of: $0)).contains("Platter") }
            ?? children.filter { $0.bounds.width < bar.bounds.width - 8 }.max { $0.bounds.width < $1.bounds.width }
        let view: UIView = capsule ?? bar
        let frame = view.convert(view.bounds, to: nil)
        guard frame.minY > window.bounds.height * 0.6, frame.maxY <= window.bounds.height + 1, frame.width > 120 else { return nil }
        return SnowSurfaces.Surface(frame: frame, cornerRadius: capsule == nil ? 0 : frame.height / 2)
    }

    private static func find(in view: UIView) -> UITabBar? {
        if let bar = view as? UITabBar { return bar }
        for child in view.subviews {
            if let bar = find(in: child) { return bar }
        }
        return nil
    }
}

/// In season, Vaani's orb wears a Santa hat (it sways a little; still under Reduce Motion). Goes with
/// the Snowfall switch.
struct SantaHat: View {
    /// The orb's size.
    let size: CGFloat

    @AppStorage(Snowfall.key) private var enabled = true
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var sway = false

    var body: some View {
        if enabled, SnowSeason.contains(), !Snowfall.disabledForTests {
            Canvas { context, _ in
                Self.draw(in: &context, unit: size)
            }
            .frame(width: size, height: size)
            .rotationEffect(.degrees(sway ? 2.4 : -2.4), anchor: UnitPoint(x: 0.47, y: 0.47))
            // Above the orb, its brim round the top of the sphere.
            .offset(y: -size * 0.385)
            .onAppear {
                guard !reduceMotion else { return }
                withAnimation(.easeInOut(duration: 2.6).repeatForever(autoreverses: true)) { sway = true }
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
    }

    /// The hat in a square `unit` across: the brim's middle at (0.47, 0.47), tilted, its tip flopped to the right.
    private static func draw(in context: inout GraphicsContext, unit u: CGFloat) {
        var hat = context
        hat.translateBy(x: 0.47 * u, y: 0.47 * u)
        hat.rotate(by: .degrees(-13))
        hat.scaleBy(x: 0.86, y: 0.86)

        var cone = Path()
        cone.move(to: CGPoint(x: -0.27 * u, y: 0.02 * u))
        cone.addCurve(to: CGPoint(x: 0.04 * u, y: -0.40 * u), control1: CGPoint(x: -0.25 * u, y: -0.20 * u), control2: CGPoint(x: -0.13 * u, y: -0.38 * u))
        cone.addCurve(to: CGPoint(x: 0.40 * u, y: -0.15 * u), control1: CGPoint(x: 0.20 * u, y: -0.42 * u), control2: CGPoint(x: 0.34 * u, y: -0.32 * u))
        cone.addCurve(to: CGPoint(x: 0.27 * u, y: 0.02 * u), control1: CGPoint(x: 0.30 * u, y: -0.21 * u), control2: CGPoint(x: 0.24 * u, y: -0.14 * u))
        cone.closeSubpath()
        hat.fill(cone, with: .linearGradient(
            Gradient(colors: [Color(red: 0.92, green: 0.18, blue: 0.2), Color(red: 0.68, green: 0.08, blue: 0.12)]),
            startPoint: CGPoint(x: -0.1 * u, y: -0.4 * u),
            endPoint: CGPoint(x: 0.2 * u, y: 0.05 * u)
        ))

        let fur = Color(white: 0.98)
        let shade = Color(red: 0.84, green: 0.87, blue: 0.93)
        hat.drawLayer { layer in
            layer.addFilter(.shadow(color: .black.opacity(0.35), radius: 0.02 * u, y: 0.012 * u))
            let brim = Path(roundedRect: CGRect(x: -0.31 * u, y: -0.045 * u, width: 0.62 * u, height: 0.13 * u), cornerRadius: 0.065 * u)
            layer.fill(brim, with: .linearGradient(Gradient(colors: [fur, fur, shade]), startPoint: CGPoint(x: 0, y: -0.045 * u), endPoint: CGPoint(x: 0, y: 0.085 * u)))
            let pom = Path(ellipseIn: CGRect(x: 0.33 * u, y: -0.215 * u, width: 0.135 * u, height: 0.135 * u))
            layer.fill(pom, with: .radialGradient(Gradient(colors: [fur, fur, shade]), center: CGPoint(x: 0.385 * u, y: -0.165 * u), startRadius: 0, endRadius: 0.09 * u))
        }
    }
}

extension View {
    /// See `SantaHat`.
    func santaHat(size: CGFloat) -> some View {
        overlay { SantaHat(size: size) }
    }
}

extension Notification.Name {
    /// The phone was shaken (posted by the window).
    static let vaaniShake = Notification.Name("vaani.shake")
}

extension UIWindow {
    /// Shakes reach the window when nothing else handles them (a text field's undo still comes first).
    override open func motionEnded(_ motion: UIEvent.EventSubtype, with event: UIEvent?) {
        if motion == .motionShake {
            NotificationCenter.default.post(name: .vaaniShake, object: nil)
        }
        super.motionEnded(motion, with: event)
    }
}
