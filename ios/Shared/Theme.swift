import SwiftUI

/// Vaani's look, carried over from the website: near-black ink, white type,
/// greys for everything secondary and a soft light at the top.
/// Colour is rare and means something: green to answer, red to hang up,
/// amber for "needs attention", and the site's cool blue for live moments.
///
/// Every colour is an asset (Shared/Colors.xcassets) with light, dark and Increase Contrast variants.
/// The app itself stays dark for now; the widget and Live Activity follow the system appearance.
nonisolated enum Theme {
    static let ink = Color("VaaniInk")
    static let surface = Color("VaaniSurface")
    static let raised = Color("VaaniRaised")
    static let hairline = Color("VaaniHairline")
    static let text = Color("VaaniText")
    static let secondary = Color("VaaniSecondary")
    /// At least 4.5:1 on every surface (it was 3.6:1 on raised cards).
    static let tertiary = Color("VaaniTertiary")
    static let live = Color("VaaniLive") // the landing page's glass blue
    static let answer = Color("VaaniAnswer")
    static let hangUp = Color("VaaniHangUp")
    static let attention = Color("VaaniAttention")
    /// A faint lift for list rows and chips.
    static let rowFill = Color("VaaniRowFill")
    /// A light fill for quiet controls and code blocks.
    static let fill = Color("VaaniFill")
    /// WhatsApp's own green, and the dark label that reads on it (10.3:1).
    static let whatsApp = Color("VaaniWhatsApp")
    static let onWhatsApp = Color("VaaniOnWhatsApp")
    /// Your messages in chat: a raised bubble with a slight fall-off.
    static let bubble = Color("VaaniBubble")
    static let bubbleEdge = Color("VaaniBubbleEdge")
    /// Secondary text in lists and empty states (headers, footers, values). iOS's own secondary grey is
    /// 3.4:1 on white; this is Vaani's Secondary in Light (7.5:1) and the system's grey in Dark.
    static let listSecondary = Color("VaaniListSecondary")
    /// Placeholder text in fields: 6:1 in Light and in Dark (the system's was 1.7:1 and 2.5:1).
    static let placeholder = Color("VaaniPlaceholder")

    // Artwork (H-01 b). Dark is the approved look; Light is the chosen treatment: a pearl orb and portrait,
    // a faint blue light at the top of the page and behind the intro robot.
    static let orbStops: [Gradient.Stop] = [
        .init(color: Color("VaaniOrbStop1"), location: 0),
        .init(color: Color("VaaniOrbStop2"), location: 0.42),
        .init(color: Color("VaaniOrbStop3"), location: 0.78),
        .init(color: Color("VaaniOrbStop4"), location: 1),
    ]
    static let orbHighlight = Color("VaaniOrbHighlight")
    static let orbRim = Color("VaaniOrbRim")
    static let orbShadow = Color("VaaniOrbShadow")
    /// The orb's halo at rest (her voice and yours light it Live blue and Answer green).
    static let orbHalo = Color("VaaniOrbHalo")
    static let orbRing = Color("VaaniOrbRing")
    static let orbSheen = Color("VaaniOrbSheen")
    /// The pass of light over "Checking your calendar…" (darker in Light, where white would vanish).
    static let shimmer = Color("VaaniShimmer")
    /// The dimming over the camera (the QR scanner), and what's drawn on it: the same in both appearances.
    static let scrim = Color("VaaniScrim")
    static let onScrim = Color("VaaniOnScrim")
    /// Glyphs on Live, Answer and Hang Up fills (at least 6.4:1 in every appearance).
    static let onAccent = Color("VaaniOnAccent")
    static let widgetGlow = Color("VaaniWidgetGlow")
    static let avatarGlow = Color("VaaniAvatarGlow")
    static let avatarRim = Color("VaaniAvatarRim")
    static let dotColors = [Color("VaaniDotStop1"), Color("VaaniDotStop2"), Color("VaaniDotStop3")]
    static let portraitColors = [Color("VaaniPortraitStop1"), Color("VaaniPortraitStop2"), Color("VaaniPortraitStop3")]
    static let portraitText = Color("VaaniPortraitText")
    static let portraitShadow = Color("VaaniPortraitShadow")
    static let backdropLight = Color("VaaniBackdropLight")
    static let introAccent = Color("VaaniIntroAccent")
    static let studioLight = Color("VaaniStudioLight")

    /// Geist at the given default size. It scales with Dynamic Type along the curve of the text style
    /// that size matches (a 34 pt title grows like Large Title, 13 pt like Footnote), not all like Body.
    static func sans(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
        .custom("Geist", size: size, relativeTo: textStyle(for: size)).weight(legible(weight))
    }

    /// The wordmark face (Orbitron), as on the site.
    static func display(_ size: CGFloat, _ weight: Font.Weight = .heavy) -> Font {
        .custom("Orbitron", size: size, relativeTo: textStyle(for: size)).weight(legible(weight))
    }

    /// Bold Text (Settings › Accessibility › Display & Text Size). System fonts follow it by themselves;
    /// the custom fonts (Geist, Orbitron) don't, so `BoldTextAware` sets this from the environment's
    /// `legibilityWeight` and every custom font is drawn a step heavier while it's on.
    nonisolated(unsafe) static var boldText = false

    /// One weight step heavier with Bold Text on, as the system fonts do.
    static func legible(_ weight: Font.Weight) -> Font.Weight {
        guard boldText else { return weight }
        if weight == .ultraLight || weight == .thin || weight == .light { return .regular }
        if weight == .regular { return .semibold }
        if weight == .medium || weight == .semibold { return .bold }
        if weight == .bold { return .heavy }
        return .black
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

/// The app's backdrop: the page colour with a soft light at the top, like the website (no grid):
/// white light on near-black in Dark, a faint wash of the site's blue on white in Light.
struct Backdrop: View {
    var glow: Double = 1

    var body: some View {
        ZStack {
            Theme.ink
            RadialGradient(colors: [Theme.backdropLight.opacity(glow), .clear], center: UnitPoint(x: 0.5, y: -0.05), startRadius: 0, endRadius: 460)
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
            .cardBackground(cornerRadius: 28)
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

/// A system font (for SF Symbols, mostly) at a default size that grows with Dynamic Type along the
/// curve of the matching text style, so meaningful icons keep pace with the text beside them.
struct ScaledSystemFont: ViewModifier {
    @ScaledMetric private var size: CGFloat
    let weight: Font.Weight
    let design: Font.Design

    init(size: CGFloat, weight: Font.Weight, design: Font.Design) {
        _size = ScaledMetric(wrappedValue: size, relativeTo: Theme.textStyle(for: size))
        self.weight = weight
        self.design = design
    }

    func body(content: Content) -> some View {
        content.font(.system(size: size, weight: weight, design: design))
    }
}

/// Follows the Bold Text setting for the custom fonts: records it for `Theme.legible`, and rebuilds the
/// views below when it changes (their fonts were made with the old weight).
struct BoldTextAware: ViewModifier {
    @Environment(\.legibilityWeight) private var legibility

    func body(content: Content) -> some View {
        Theme.boldText = legibility == .bold
        return content.id(legibility == .bold)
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

/// Side by side normally; stacked at the accessibility text sizes, where a row of words and a button
/// would squeeze the words until they break mid-word (HIG 2.17: stacked layouts at large sizes).
struct AdaptiveStack<Content: View>: View {
    @Environment(\.dynamicTypeSize) private var size
    var spacing: CGFloat = 8
    @ViewBuilder var content: Content

    var body: some View {
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: spacing))
            : AnyLayout(HStackLayout(spacing: spacing))
        layout { content }
    }
}

/// One line in a list row normally; at the accessibility text sizes, as many as the text needs.
struct RowLineLimit: ViewModifier {
    @Environment(\.dynamicTypeSize) private var size
    let lines: Int

    func body(content: Content) -> some View {
        content.lineLimit(size.isAccessibilitySize ? nil : lines)
    }
}

extension View {
    /// See `BoldTextAware`.
    func boldTextAware() -> some View { modifier(BoldTextAware()) }

    /// See `RowLineLimit`.
    func rowLineLimit(_ lines: Int = 1) -> some View { modifier(RowLineLimit(lines: lines)) }

    /// List rows on Vaani's backdrop: a faint lift instead of the system's opaque grouped fill.
    func vaaniRows() -> some View { listRowBackground(Theme.rowFill) }

    /// A sheet's background: in Light the system background (solid; iOS elevates it), so a busy page
    /// behind doesn't show through the glass; in Dark the system's own glass, unchanged (HIG 2.5, 2.11).
    /// Set from an empty background view, so the sheet's content (and an edit in progress) is untouched
    /// when the appearance changes while it's open.
    func vaaniSheetBackground() -> some View { background(SheetBackground()) }


    /// A content card: a flat raised surface, optionally tinted. Liquid Glass is for the controls that
    /// float above content, not for content itself (HIG 2.11), so cards are solid.
    func cardBackground(cornerRadius: CGFloat, tint: Color? = nil) -> some View {
        background {
            let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
            shape.fill(Theme.surface)
                .overlay { if let tint { shape.fill(tint) } }
        }
        .modifier(SnowSurfaceReporter(cornerRadius: cornerRadius))
    }

    /// See `ScaledSystemFont`.
    func scaledSystemFont(_ size: CGFloat, _ weight: Font.Weight = .regular, design: Font.Design = .default) -> some View {
        modifier(ScaledSystemFont(size: size, weight: weight, design: design))
    }

    /// See `ScrollsAtAccessibilitySizes`.
    func scrollsAtAccessibilitySizes() -> some View { modifier(ScrollsAtAccessibilitySizes()) }

    /// A springy press: scales a touch down while held.
    func pressable() -> some View { buttonStyle(PressStyle()) }
}

/// Where the cards are on screen, so the holiday snow can settle on their tops. The app's snowfall
/// sets it in season; elsewhere (widgets, the rest of the year) it's nil and cards report nothing.
final class SnowSurfaces {
    struct Surface {
        var frame: CGRect // global coordinates
        var cornerRadius: CGFloat
    }

    var surfaces: [UUID: Surface] = [:]
    /// Cards on a page that's out of sight (another tab, a pushed screen), kept for when it comes back:
    /// a card that reappears where it was doesn't report a geometry change.
    private var parked: [UUID: Surface] = [:]

    /// Where a card is now (kept aside if its page is out of sight).
    func update(_ id: UUID, _ surface: Surface) {
        if parked[id] != nil { parked[id] = surface } else { surfaces[id] = surface }
    }

    func park(_ id: UUID) {
        if let surface = surfaces.removeValue(forKey: id) { parked[id] = surface }
    }

    func unpark(_ id: UUID) {
        if surfaces[id] == nil, let surface = parked.removeValue(forKey: id) { surfaces[id] = surface }
    }
}

extension EnvironmentValues {
    @Entry var snowSurfaces: SnowSurfaces? = nil
}

/// A card telling the snowfall where it is, as it scrolls; set aside while its page is out of sight.
private struct SnowSurfaceReporter: ViewModifier {
    @Environment(\.snowSurfaces) private var snow
    let cornerRadius: CGFloat
    @State private var id = UUID()

    func body(content: Content) -> some View {
        if let snow {
            content
                .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { frame in
                    snow.update(id, .init(frame: frame, cornerRadius: cornerRadius))
                }
                .onAppear { snow.unpark(id) }
                .onDisappear { snow.park(id) }
        } else {
            content
        }
    }
}

struct PressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.96 : 1)
            .animation(.spring(response: 0.28, dampingFraction: 0.7), value: configuration.isPressed)
    }
}

/// See `vaaniSheetBackground()`.
private struct SheetBackground: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        if scheme == .light {
            Color.clear.presentationBackground(.background)
        } else {
            Color.clear
        }
    }
}
