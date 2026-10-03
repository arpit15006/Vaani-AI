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
                            .strokeBorder((mode == .thinking ? Theme.live : Theme.orbRing).opacity(0.35 * (1 - phase)), lineWidth: 1.2)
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

                // Halo: soft at rest, a breath of the site's blue while she talks (green while she listens).
                Circle()
                    .fill(RadialGradient(colors: [halo(energy), .clear], center: .center, startRadius: size * 0.2, endRadius: size * 0.95))
                    .frame(width: size * 2, height: size * 2)
                    .blur(radius: 12)

                Circle()
                    .fill(
                        RadialGradient(
                            stops: Theme.orbStops,
                            center: UnitPoint(x: 0.3 + 0.03 * sin(t * 0.6), y: 0.3 + 0.03 * cos(t * 0.5)),
                            startRadius: 0,
                            endRadius: size * 0.78
                        )
                    )
                    .overlay(
                        // A slow sheen that turns while she speaks.
                        Circle()
                            .fill(AngularGradient(colors: [.clear, Theme.orbSheen.opacity(0.10 + energy * 0.15), .clear, .clear], center: .center, angle: .radians(t * 0.8)))
                            // Light added to a dark sphere; on the pearl it simply lies on top.
                            .blendMode(scheme == .dark ? .plusLighter : .normal)
                            .opacity(mode == .speaking ? 1 : 0.35)
                    )
                    .overlay(
                        Ellipse()
                            .fill(Theme.orbHighlight)
                            .frame(width: size * 0.22, height: size * 0.12)
                            .blur(radius: size * 0.04)
                            .offset(x: -size * 0.17, y: -size * 0.24)
                    )
                    .overlay(Circle().strokeBorder(Theme.orbRim, lineWidth: 0.8))
                    // A long shadow on black; a short, soft one on white.
                    .shadow(color: Theme.orbShadow, radius: scheme == .dark ? 30 : 22, y: scheme == .dark ? 18 : 12)
                    .frame(width: size, height: size)
                    .scaleEffect(scale)
            }
            .frame(width: size * 1.9, height: size * 1.9)
        }
        .accessibilityHidden(true)
    }

    private func halo(_ energy: Double) -> Color {
        switch mode {
        case .speaking: Theme.live.opacity(0.28 + energy * 0.35)
        case .listening: Theme.answer.opacity(0.28 + energy * 0.35)
        default: Theme.orbHalo
        }
    }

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

