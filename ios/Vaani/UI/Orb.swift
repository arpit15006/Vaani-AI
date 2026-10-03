import SwiftUI

/// Vaani's voice orb: the website's graphite pearl, alive. It breathes when
/// idle, sends out rings while calling, and swells with each word she speaks
/// (driven by the speech engine's word timing, not a fake loop). While she
/// listens, rings draw inward and it swells with your voice. With Reduce Motion
/// on it holds still: no breathing, rings or swelling, only the glow brightening.
struct Orb: View {
    enum Mode: Equatable { case idle, ringing, connecting, speaking, paused, listening, thinking }

    var mode: Mode
    /// When the last word started, and roughly how long it is (for how big the pulse is).
    var lastWord: (at: Date, weight: Double)? = nil
    /// Microphone level, 0...1, while listening.
    var level: Double = 0
    var size: CGFloat = 220
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let art = OrbArt.current(scheme)
        // Reduce Motion: a slower clock, and everything that moves is held (the glow still follows her voice and yours).
        TimelineView(.animation(minimumInterval: reduceMotion ? 1.0 / 12 : nil)) { timeline in
            let t = reduceMotion ? 0 : timeline.date.timeIntervalSinceReferenceDate
            let energy = energyNow(timeline.date)
            let breathe = mode == .paused || reduceMotion ? 0 : 0.018 * sin(t * 1.7)
            let scale = 1 + breathe + (reduceMotion ? 0 : energy * 0.07)

            ZStack {
                if !reduceMotion, mode == .ringing || mode == .connecting || mode == .thinking {
                    ForEach(0..<3, id: \.self) { i in
                        let phase = (t / (mode == .ringing ? 1.8 : mode == .thinking ? 1.4 : 2.6) + Double(i) / 3).truncatingRemainder(dividingBy: 1)
                        Circle()
                            .strokeBorder((mode == .thinking ? Theme.live : art.ring).opacity(0.35 * (1 - phase)), lineWidth: 1.2)
                            .frame(width: size, height: size)
                            .scaleEffect(1 + phase * 0.95)
                    }
                }
                if !reduceMotion, mode == .listening {
                    // Rings drawing in: she's taking in what you say.
                    ForEach(0..<3, id: \.self) { i in
                        let phase = (t / 1.6 + Double(i) / 3).truncatingRemainder(dividingBy: 1)
                        Circle()
                            .strokeBorder(Theme.answer.opacity(0.5 * phase), lineWidth: 1.4)
                            .frame(width: size, height: size)
                            .scaleEffect(1.9 - phase * 0.85)
                    }
                }

                // Halo: white at rest, a breath of the site's blue while she talks.
                Circle()
                    .fill(RadialGradient(colors: [haloColor(art).opacity((mode == .speaking || mode == .listening ? 0.28 : art.haloStrength) + energy * 0.35), .clear], center: .center, startRadius: size * 0.2, endRadius: size * 0.95))
                    .frame(width: size * 2, height: size * 2)
                    .blur(radius: 12)

                Circle()
                    .fill(
                        RadialGradient(
                            stops: art.stops,
                            center: UnitPoint(x: 0.3 + 0.03 * sin(t * 0.6), y: 0.3 + 0.03 * cos(t * 0.5)),
                            startRadius: 0,
                            endRadius: size * 0.78
                        )
                    )
                    .overlay(
                        // A slow sheen that turns while she speaks.
                        Circle()
                            .fill(AngularGradient(colors: [.clear, art.sheen.opacity(0.10 + energy * 0.15), .clear, .clear], center: .center, angle: .radians(t * 0.8)))
                            .blendMode(art.sheenBlend)
                            .opacity(mode == .speaking ? 1 : 0.35)
                    )
                    .overlay(
                        Ellipse()
                            .fill(art.highlight)
                            .frame(width: size * 0.22, height: size * 0.12)
                            .blur(radius: size * 0.04)
                            .offset(x: -size * 0.17, y: -size * 0.24)
                    )
                    .overlay(Circle().strokeBorder(art.rim, lineWidth: 0.8))
                    .shadow(color: art.shadow, radius: art.shadowRadius, y: art.shadowY)
                    .frame(width: size, height: size)
                    .scaleEffect(scale)
            }
            .frame(width: size * 1.9, height: size * 1.9)
        }
        .accessibilityHidden(true)
    }

    private func haloColor(_ art: OrbArt) -> Color { mode == .speaking ? Theme.live : mode == .listening ? Theme.answer : art.idleHalo }

    private func energyNow(_ now: Date) -> Double {
        if mode == .listening { return min(1, level * 1.3) }
        guard mode == .speaking, let word = lastWord else { return 0 }
        let since = now.timeIntervalSince(word.at)
        return max(0, min(1, word.weight)) * exp(-since / 0.22)
    }
}

#Preview {
    VStack(spacing: 40) {
        Orb(mode: .ringing, size: 140)
        Orb(mode: .speaking, lastWord: (Date(), 0.8), size: 140)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(Backdrop())
}

/// How the orb (and the spheres that echo it: the chat avatar, the About credit) is drawn in each
/// appearance. Dark is the approved look, unchanged. Light has two candidates for H-01(b), chosen
/// with the temporary `LightArt` switch until one is picked.
struct OrbArt {
    var stops: [Gradient.Stop]
    var sheen: Color
    var sheenBlend: BlendMode
    var highlight: Color
    var rim: Color
    var shadow: Color
    var shadowRadius: CGFloat
    var shadowY: CGFloat
    /// The halo at rest, and how strong it is before her voice adds to it.
    var idleHalo: Color
    var haloStrength: Double
    /// The rings sent out while calling or connecting.
    var ring: Color

    static func current(_ scheme: ColorScheme) -> OrbArt {
        scheme == .dark ? .dark : LightArt.current == .b ? .graphite : .pearl
    }

    private static func stops(_ values: [(Double, Double)]) -> [Gradient.Stop] {
        values.map { .init(color: Color(white: $0.0), location: $0.1) }
    }

    /// The website's graphite pearl on near-black (the approved Dark look).
    static let dark = OrbArt(
        stops: stops([(0.98, 0), (0.64, 0.42), (0.15, 0.78), (0.04, 1)]),
        sheen: .white, sheenBlend: .plusLighter, highlight: .white.opacity(0.55), rim: .white.opacity(0.12),
        shadow: .black.opacity(0.6), shadowRadius: 30, shadowY: 18,
        idleHalo: .white, haloStrength: 0.28, ring: .white
    )

    /// Option A, "Pearl": the same sphere in daylight, light all over, with a soft contact shadow.
    static let pearl = OrbArt(
        stops: stops([(1.0, 0), (0.93, 0.42), (0.78, 0.78), (0.66, 1)]),
        sheen: .white, sheenBlend: .normal, highlight: .white.opacity(0.9), rim: .black.opacity(0.10),
        shadow: .black.opacity(0.16), shadowRadius: 22, shadowY: 12,
        idleHalo: Theme.live, haloStrength: 0.10, ring: Theme.text
    )

    /// Option B, "Graphite": the dark brand sphere kept, standing on light with a tight shadow.
    static let graphite = OrbArt(
        stops: stops([(0.98, 0), (0.64, 0.42), (0.15, 0.78), (0.04, 1)]),
        sheen: .white, sheenBlend: .plusLighter, highlight: .white.opacity(0.55), rim: .black.opacity(0.35),
        shadow: .black.opacity(0.22), shadowRadius: 14, shadowY: 10,
        idleHalo: .black, haloStrength: 0.06, ring: Theme.text
    )
}
