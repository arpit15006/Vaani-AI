import SwiftUI

/// Three pages every time Vaani opens: meet her (the 3D robot from the website),
/// how she calls, and what she tells you. Swipe, tap Next, or Skip.
struct IntroView: View {
    var onDone: () -> Void

    // Sample mode (screenshots): "-introPage 2" opens on that page.
    @State private var page: Int? = ProcessInfo.processInfo.arguments.contains("-demo") ? UserDefaults.standard.integer(forKey: "introPage") : 0
    @State private var robotReady = false
    @State private var appeared = false
    @Environment(\.dynamicTypeSize) private var textSize
    @Environment(\.colorScheme) private var scheme
    private let count = 3

    private var current: Int { page ?? 0 }

    /// Each page lights the top in its own accent: white, the green of Answer, the amber of attention.
    private var accent: Color {
        switch current {
        case 1: Theme.answer
        case 2: Theme.attention
        // White light is invisible on white: in Light, option A lights page one with the site's blue, option B not at all.
        default: scheme == .dark ? .white : LightArt.current == .a ? Theme.live : .clear
        }
    }

    var body: some View {
        ZStack {
            Theme.ink.ignoresSafeArea()
            RadialGradient(colors: [accent.opacity(current == 0 ? 0.10 : 0.14), .clear], center: UnitPoint(x: 0.5, y: -0.05), startRadius: 0, endRadius: 520)
                .ignoresSafeArea()
                .animation(.smooth(duration: 0.8), value: current)

            ScrollView(.horizontal) {
                LazyHStack(spacing: 0) {
                    MeetPage(robotReady: $robotReady, active: current == 0).containerRelativeFrame(.horizontal).id(0)
                    CallsPage(active: current == 1).containerRelativeFrame(.horizontal).id(1)
                    MattersPage(active: current == 2).containerRelativeFrame(.horizontal).id(2)
                }
                .scrollTargetLayout()
            }
            .scrollTargetBehavior(.paging)
            .scrollPosition(id: $page)
            .scrollIndicators(.hidden)
            .ignoresSafeArea(edges: .top)

            VStack {
                HStack {
                    Wordmark(size: 16)
                    Spacer()
                    Button(action: onDone) {
                        Text("Skip")
                            .font(Theme.sans(15, .medium))
                            .foregroundStyle(Theme.text)
                            .padding(.horizontal, 16)
                            .frame(minHeight: 36)
                            .glassEffect(.regular.interactive(), in: .capsule)
                            // A 44 pt tap target around the 36 pt capsule.
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    // Hidden on the last page (Get Started is there): not tappable or read out either.
                    .opacity(current == count - 1 ? 0 : 1)
                    .allowsHitTesting(current != count - 1)
                    .accessibilityHidden(current == count - 1)
                    .animation(.smooth, value: current)
                }
                .padding(.horizontal, 22)
                .padding(.top, 6)
                Spacer()
                controls
            }
            .opacity(appeared ? 1 : 0)
        }
        .sensoryFeedback(.selection, trigger: current)
        .onAppear { withAnimation(.smooth(duration: 1).delay(0.15)) { appeared = true } }
    }

    private var controls: some View {
        VStack(spacing: 22) {
            // The system page control: tap or scrub to move, and VoiceOver reads "page 1 of 3".
            PageDots(count: count, current: current) { i in
                withAnimation(.smooth(duration: 0.5)) { page = i }
            }
            .frame(height: 26)

            Button {
                if current == count - 1 {
                    onDone()
                } else {
                    withAnimation(.smooth(duration: 0.5)) { page = current + 1 }
                }
            } label: {
                HStack(spacing: 8) {
                    Text(current == count - 1 ? "Get Started" : "Next")
                        .contentTransition(.interpolate)
                    Image(systemName: "arrow.forward")
                        .scaledSystemFont(15, .semibold)
                }
                .font(Theme.sans(17, .semibold))
                .foregroundStyle(Theme.ink)
                .frame(maxWidth: .infinity, minHeight: 56)
                .animation(.smooth, value: current)
            }
            .buttonStyle(.glassProminent)
            .tint(Theme.text)
        }
        .padding(.horizontal, 22)
        .padding(.bottom, 12)
        .padding(.top, textSize.isAccessibilitySize ? 40 : 0)
        // At the accessibility sizes the words scroll under the controls: they fade into the page there.
        .background {
            if textSize.isAccessibilitySize {
                LinearGradient(colors: [Theme.ink.opacity(0), Theme.ink, Theme.ink], startPoint: .top, endPoint: .bottom)
                    .ignoresSafeArea()
                    .allowsHitTesting(false)
            }
        }
    }
}

// MARK: - Shared page layout

/// A hero on top, a headline and a line below, with a parallax slide as pages move.
private struct IntroPage<Hero: View>: View {
    let eyebrow: String
    let title: String
    let detail: String
    @ViewBuilder var hero: Hero
    @Environment(\.dynamicTypeSize) private var textSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        // Read here, so the scroll-transition closures capture a plain value. At the accessibility text
        // sizes the page scrolls vertically, and these page-swipe effects would react to that instead: off.
        let still = reduceMotion || textSize.isAccessibilitySize
        GeometryReader { geo in
            VStack(spacing: 0) {
                // The hero gives up room when the words need it (larger text, a smaller iPhone).
                hero
                    .frame(minHeight: geo.size.height * (textSize.isAccessibilitySize ? 0.2 : 0.32), maxHeight: geo.size.height * 0.58)
                    .frame(maxWidth: .infinity)
                    .scrollTransition(.interactive) { view, phase in
                        // Parallax as pages move; with Reduce Motion, none.
                        view.offset(x: still ? 0 : phase.value * -90).scaleEffect(still ? 1 : 1 - abs(phase.value) * 0.08)
                    }
                VStack(alignment: .leading, spacing: 12) {
                    Eyebrow(text: eyebrow)
                    Text(title)
                        .font(Theme.sans(38, .semibold))
                        .tracking(-1.2)
                        .foregroundStyle(Theme.text)
                        .minimumScaleFactor(0.7)
                        .lineLimit(textSize.isAccessibilitySize ? nil : 2)
                    Text(detail)
                        .font(Theme.sans(17))
                        .foregroundStyle(Theme.secondary)
                        .lineSpacing(3)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 26)
                .layoutPriority(1)
                .scrollTransition(.interactive) { view, phase in
                    view.offset(x: still ? 0 : phase.value * 40).opacity(textSize.isAccessibilitySize ? 1 : 1 - abs(phase.value) * 1.4)
                }
                // Clear of the page dots and the Next button over the bottom.
                Spacer(minLength: 150)
            }
            // At the accessibility text sizes the page scrolls rather than capping the text.
            .scrollsAtAccessibilitySizes()
        }
    }
}

// MARK: - 1. Meet Vaani

private struct MeetPage: View {
    @Environment(\.colorScheme) private var scheme
    @Binding var robotReady: Bool
    var active: Bool
    @State private var hint = false

    var body: some View {
        IntroPage(eyebrow: "Meet Vaani", title: "Your voice-first\nassistant.", detail: "Your calendar and inbox, handled by voice in English, Hinglish and more. She never sends or changes anything without your OK.") {
            ZStack {
                // A studio light, so the black robot reads on black, with the site's blue as a rim.
                // In Light the robot already reads on white: option A sets it in a soft grey studio light with a faint
                // blue rim, option B in a wash of the site's blue.
                RadialGradient(colors: scheme == .dark ? [.white.opacity(0.20), .white.opacity(0.04), .clear] : LightArt.current == .a ? [.black.opacity(0.06), .black.opacity(0.015), .clear] : [Theme.live.opacity(0.12), Theme.live.opacity(0.03), .clear], center: UnitPoint(x: 0.5, y: 0.4), startRadius: 0, endRadius: 260)
                RadialGradient(colors: [Theme.live.opacity(scheme == .dark ? 0.18 : LightArt.current == .a ? 0.10 : 0.16), .clear], center: UnitPoint(x: 0.5, y: 0.85), startRadius: 0, endRadius: 200)

                if !robotReady {
                    Orb(mode: .connecting, size: 120)
                        .transition(.opacity.combined(with: .scale(scale: 0.9)))
                }
                SplineRobot(zoom: 0.48, active: active) {
                    withAnimation(.smooth(duration: 1.2)) { robotReady = true }
                    withAnimation(.smooth.delay(1.6)) { hint = true }
                }
                .opacity(robotReady ? 1 : 0)
                // Web content ignores SwiftUI masks, so the fade into the page is painted on top.
                VStack {
                    Spacer()
                    LinearGradient(colors: [Theme.ink.opacity(0), Theme.ink], startPoint: .top, endPoint: .bottom)
                        .frame(height: 140)
                }
                .allowsHitTesting(false)

                VStack {
                    Spacer()
                    Label("Tilt your phone. She's watching.", systemImage: "iphone.gen3.radiowaves.left.and.right")
                        .font(Theme.sans(12, .medium))
                        .foregroundStyle(Theme.secondary)
                        .padding(.horizontal, 12)
                        .frame(height: 30)
                        .background(.thinMaterial, in: .capsule)
                        .opacity(hint ? 1 : 0)
                        .offset(y: hint ? 0 : 8)
                        .padding(.bottom, 10)
                }
            }
            .padding(.top, 40)
        }
    }
}

// MARK: - 2. She calls you

private struct CallsPage: View {
    var active: Bool
    @State private var shown = false

    var body: some View {
        IntroPage(eyebrow: "The morning call", title: "She calls you.", detail: "At the time you choose, Vaani rings like an alarm, even on Silent and through Focus. Tap Answer and she starts talking.") {
            ZStack {
                Orb(mode: .ringing, size: 118)
                    .offset(y: -34)
                    .opacity(0.9)

                VStack(spacing: 18) {
                    HStack(spacing: 10) {
                        VaaniMark(size: 30)
                        VStack(alignment: .leading, spacing: 1) {
                            Text("Vaani is calling").font(Theme.sans(16, .semibold)).foregroundStyle(Theme.text)
                            Text("Morning briefing · 6:00 AM").font(Theme.sans(13)).foregroundStyle(Theme.secondary)
                        }
                        Spacer()
                        Image(systemName: "bell.slash.fill")
                            .scaledSystemFont(15)
                            .foregroundStyle(Theme.secondary)
                            .symbolEffect(.wiggle, options: .repeat(.periodic(delay: 1.4)), isActive: active)
                    }
                    HStack(spacing: 12) {
                        pill("Decline", "phone.down.fill", Theme.hangUp, pulse: false)
                        pill("Answer", "phone.fill", Theme.answer, pulse: true)
                    }
                }
                .padding(18)
                .cardBackground(cornerRadius: 30)
                .overlay(RoundedRectangle(cornerRadius: 30).strokeBorder(Theme.hairline, lineWidth: 0.5))
                .padding(.horizontal, 26)
                .offset(y: shown ? 92 : 150)
                .opacity(shown ? 1 : 0)
            }
            .padding(.top, 50)
        }
        .onChange(of: active, initial: true) { _, on in
            withAnimation(on ? .spring(response: 0.7, dampingFraction: 0.78).delay(0.15) : .smooth(duration: 0.2)) { shown = on }
        }
    }

    private func pill(_ title: String, _ symbol: String, _ color: Color, pulse: Bool) -> some View {
        Label(title, systemImage: symbol)
            .font(Theme.sans(15, .semibold))
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity, minHeight: 46)
            .background(Capsule().fill(color))
            .overlay {
                if pulse {
                    Capsule()
                        .strokeBorder(color.opacity(0.7), lineWidth: 2)
                        .phaseAnimator([false, true]) { view, on in
                            view.scaleEffect(on ? 1.16 : 1).opacity(on ? 0 : 1)
                        } animation: { on in on ? .easeOut(duration: 1.3) : .linear(duration: 0.01) }
                }
            }
    }
}

// MARK: - 3. What matters, first

private struct MattersPage: View {
    var active: Bool
    @State private var visible = 0
    @State private var spoken = 0

    private let cards: [(symbol: String, title: String, detail: String)] = [
        ("envelope.badge", "Priya, before your 4 PM meeting", "The updated Figma link for today's review."),
        ("exclamationmark.shield.fill", "Possible phishing", "One email looks suspicious. Don't act on it."),
        ("clock.fill", "Free from 10:15 to 4 PM", "A good block for deep work."),
    ]
    private let line = "Priya sent the Figma link you'll want before your 4 PM review."

    var body: some View {
        IntroPage(eyebrow: "Every morning", title: "What matters,\nfirst.", detail: "Before she calls, Vaani sorts your inbox and checks your day, then tells you what needs attention before anything else.") {
            VStack(spacing: 10) {
                ForEach(Array(cards.enumerated()), id: \.offset) { index, card in
                    HStack(spacing: 12) {
                        Image(systemName: card.symbol)
                            .scaledSystemFont(14, .semibold)
                            .foregroundStyle(Theme.attention)
                            .frame(minWidth: 34, minHeight: 34)
                            .background(Circle().fill(Theme.attention.opacity(0.14)))
                        VStack(alignment: .leading, spacing: 2) {
                            Text(card.title).font(Theme.sans(15, .semibold)).foregroundStyle(Theme.text).lineLimit(1)
                            Text(card.detail).font(Theme.sans(13)).foregroundStyle(Theme.secondary).lineLimit(1)
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(13)
                    .cardBackground(cornerRadius: 20)
                    .opacity(index < visible ? 1 : 0)
                    .offset(y: index < visible ? 0 : 18)
                    .scaleEffect(index < visible ? 1 : 0.97)
                }
                caption
                    .padding(.top, 14)
                    .opacity(visible >= cards.count ? 1 : 0)
            }
            .padding(.horizontal, 26)
            .padding(.top, 70)
        }
        .task(id: active) {
            guard active else {
                visible = 0
                spoken = 0
                return
            }
            for i in 1...cards.count {
                try? await Task.sleep(for: .milliseconds(i == 1 ? 250 : 380))
                withAnimation(.spring(response: 0.55, dampingFraction: 0.8)) { visible = i }
            }
            // The caption lights up word by word, like the real call, and loops.
            let words = line.split(separator: " ").count
            while !Task.isCancelled {
                for w in 0...words {
                    try? await Task.sleep(for: .milliseconds(w == 0 ? 500 : 260))
                    if Task.isCancelled { return }
                    withAnimation(.easeOut(duration: 0.15)) { spoken = w }
                }
                try? await Task.sleep(for: .seconds(1.6))
            }
        }
    }

    private var caption: some View {
        let words = line.split(separator: " ").map(String.init)
        var text = AttributedString()
        for (i, w) in words.enumerated() {
            var part = AttributedString(w + (i < words.count - 1 ? " " : ""))
            part.foregroundColor = i < spoken ? Theme.text : Theme.text.opacity(0.28)
            text += part
        }
        return Text(text)
            .font(Theme.sans(19, .medium))
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
    }
}

/// UIPageControl, bound to the intro's page.
private struct PageDots: UIViewRepresentable {
    let count: Int
    let current: Int
    var select: (Int) -> Void

    func makeUIView(context: Context) -> UIPageControl {
        let control = UIPageControl()
        control.numberOfPages = count
        // A background only while it's being used: the intro's main navigation is swiping and Next.
        control.backgroundStyle = .automatic
        control.addAction(UIAction { [weak control] _ in
            guard let control else { return }
            context.coordinator.select(control.currentPage)
        }, for: .valueChanged)
        return control
    }

    func updateUIView(_ control: UIPageControl, context: Context) {
        context.coordinator.select = select
        if control.currentPage != current { control.currentPage = current }
    }

    func makeCoordinator() -> Coordinator { Coordinator(select: select) }

    final class Coordinator {
        var select: (Int) -> Void
        init(select: @escaping (Int) -> Void) { self.select = select }
    }
}
