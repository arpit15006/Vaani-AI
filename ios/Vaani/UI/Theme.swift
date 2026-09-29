import SwiftUI

/// Vaani's look, carried over from the website: near-black ink, white type,
/// greys for everything secondary, a faint grid and a soft light at the top.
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

    static func sans(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
        .custom("Geist", size: size).weight(weight)
    }

    /// The wordmark face (Orbitron), as on the site.
    static func display(_ size: CGFloat, _ weight: Font.Weight = .heavy) -> Font {
        .custom("Orbitron", size: size).weight(weight)
    }

    static func mono(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
        .system(size: size, weight: weight, design: .monospaced)
    }
}

/// The app's backdrop: ink, a 44-point grid that fades out from the top, and a soft light, like the website.
struct Backdrop: View {
    var glow: Double = 1

    var body: some View {
        ZStack {
            Theme.ink
            Canvas { context, size in
                let step: CGFloat = 44
                var path = Path()
                var x: CGFloat = 0
                while x <= size.width {
                    path.move(to: CGPoint(x: x, y: 0))
                    path.addLine(to: CGPoint(x: x, y: size.height))
                    x += step
                }
                var y: CGFloat = 0
                while y <= size.height {
                    path.move(to: CGPoint(x: 0, y: y))
                    path.addLine(to: CGPoint(x: size.width, y: y))
                    y += step
                }
                context.stroke(path, with: .color(.white.opacity(0.05)), lineWidth: 0.5)
            }
            .mask(RadialGradient(colors: [.black, .black.opacity(0.3), .clear], center: .top, startRadius: 0, endRadius: 520))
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

/// A quiet card: dark glass on the grid, a hairline edge.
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

extension View {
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
