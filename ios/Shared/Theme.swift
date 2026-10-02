import SwiftUI

/// Vaani's look, carried over from the website: near-black ink, white type,
/// greys for everything secondary and a soft light at the top.
/// Colour is rare and means something: green to answer, red to hang up,
/// amber for "needs attention", and the site's cool blue for live moments.
nonisolated enum Theme {
    static let ink = Color(red: 0.02, green: 0.02, blue: 0.02)
    static let surface = Color(red: 0.075, green: 0.075, blue: 0.075)
    static let raised = Color(red: 0.11, green: 0.11, blue: 0.11)
    static let hairline = Color.white.opacity(0.09)
    static let text = Color(red: 0.98, green: 0.98, blue: 0.98)
    static let secondary = Color(red: 0.64, green: 0.64, blue: 0.64)
    static let tertiary = Color(red: 0.45, green: 0.45, blue: 0.45)
    static let live = Color(red: 0.098, green: 0.686, blue: 0.992) // the landing page's glass blue
    static let answer = Color(red: 0.2, green: 0.78, blue: 0.35)
    static let hangUp = Color(red: 1.0, green: 0.27, blue: 0.23)
    static let attention = Color(red: 1.0, green: 0.72, blue: 0.24)

    /// Geist at the given default size. It scales with Dynamic Type along the curve of the text style
    /// that size matches (a 34 pt title grows like Large Title, 13 pt like Footnote), not all like Body.
    static func sans(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
        .custom("Geist", size: size, relativeTo: textStyle(for: size)).weight(weight)
    }

    /// The wordmark face (Orbitron), as on the site.
    static func display(_ size: CGFloat, _ weight: Font.Weight = .heavy) -> Font {
        .custom("Orbitron", size: size, relativeTo: textStyle(for: size)).weight(weight)
    }

    /// Monospaced, scaling with Dynamic Type like the text style of its size.
    static func mono(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
        .system(textStyle(for: size), design: .monospaced).weight(weight)
    }

    /// The system text style whose default (Large) size is closest below `size`.
    static func textStyle(for size: CGFloat) -> Font.TextStyle {
        switch size {
        case 34...: .largeTitle
        case 28...: .title
        case 22...: .title2
        case 20...: .title3
        case 17...: .body
        case 16...: .callout
        case 15...: .subheadline
        case 13...: .footnote
        case 12...: .caption
        default: .caption2
        }
    }
}

/// The app's backdrop: near-black ink with a soft light at the top, like the website (no grid).
struct Backdrop: View {
    var glow: Double = 1

    var body: some View {
        ZStack {
            Theme.ink
            RadialGradient(colors: [.white.opacity(0.10 * glow), .clear], center: UnitPoint(x: 0.5, y: -0.05), startRadius: 0, endRadius: 460)
        }
        .ignoresSafeArea()
    }
}

/// The Vaani mark (the "V" and two voice bars), drawn from the same geometry as the web logo.
struct VaaniMark: View {
    var size: CGFloat = 28
    var tile = true

    var body: some View {
        Canvas { context, canvas in
            let s = canvas.width / 32
            if tile {
                context.fill(Path(roundedRect: CGRect(origin: .zero, size: canvas), cornerRadius: 8 * s), with: .color(Theme.text))
            }
            let ink: GraphicsContext.Shading = .color(tile ? Theme.ink : Theme.text)
            var v = Path()
            v.move(to: CGPoint(x: 6.6 * s, y: 9.6 * s))
            v.addLine(to: CGPoint(x: 12.4 * s, y: 21.5 * s))
            v.addLine(to: CGPoint(x: 17.1 * s, y: 12.1 * s))
            context.stroke(v, with: ink, style: StrokeStyle(lineWidth: 2.75 * s, lineCap: .round, lineJoin: .round))
            context.fill(Path(roundedRect: CGRect(x: 19.7 * s, y: 12.4 * s, width: 2.4 * s, height: 6.3 * s), cornerRadius: 1.2 * s), with: ink)
            context.fill(Path(roundedRect: CGRect(x: 24 * s, y: 9 * s, width: 2.4 * s, height: 13.1 * s), cornerRadius: 1.2 * s), with: ink)
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

struct Wordmark: View {
    var size: CGFloat = 22

    var body: some View {
        HStack(spacing: size * 0.4) {
            VaaniMark(size: size * 1.25)
            Text("Vaani")
                .font(Theme.display(size))
                .tracking(-0.3)
                .foregroundStyle(Theme.text)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Vaani")
    }
}

/// A quiet card: dark glass, a hairline edge.
struct Card<Content: View>: View {
    var padding: CGFloat = 20
    @ViewBuilder var content: Content

    var body: some View {
        content
            .padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .glassEffect(.regular.tint(Theme.surface.opacity(0.55)), in: .rect(cornerRadius: 28))
            .overlay(RoundedRectangle(cornerRadius: 28).strokeBorder(Theme.hairline, lineWidth: 0.5))
    }
}

/// Small uppercase label above a group, like the site's section headers.
struct Eyebrow: View {
    let text: String

    var body: some View {
        Text(text.uppercased())
            .font(Theme.sans(11, .semibold))
            .tracking(1.4)
            .foregroundStyle(Theme.tertiary)
    }
}

/// A screen laid out to fit without scrolling scrolls at the accessibility text sizes instead, so the
/// largest text is never capped or cut off.
struct ScrollsAtAccessibilitySizes: ViewModifier {
    @Environment(\.dynamicTypeSize) private var size

    func body(content: Content) -> some View {
        if size.isAccessibilitySize {
            ScrollView { content }
        } else {
            content
        }
    }
}

extension View {
    /// See `ScrollsAtAccessibilitySizes`.
    func scrollsAtAccessibilitySizes() -> some View { modifier(ScrollsAtAccessibilitySizes()) }

    /// A springy press: scales a touch down while held.
    func pressable() -> some View { buttonStyle(PressStyle()) }
}

struct PressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.96 : 1)
            .animation(.spring(response: 0.28, dampingFraction: 0.7), value: configuration.isPressed)
    }
}
