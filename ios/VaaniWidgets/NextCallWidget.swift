import SwiftUI
import WidgetKit

/// Home screen and lock screen: when Vaani calls next, and what needs
/// attention today (once today's briefing is on the phone).
struct NextCallWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "NextCall", provider: NextCallProvider()) { entry in
            NextCallView(entry: entry)
                .boldTextAware()
                .containerBackground(for: .widget) { WidgetBackdrop() }
                .widgetURL(URL(string: "vaani://home"))
        }
        .configurationDisplayName("Morning call")
        .description("See when Vaani calls next and what needs your attention today.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline, .accessoryCircular])
    }
}

nonisolated struct NextCallEntry: TimelineEntry {
    let date: Date
    let snapshot: WidgetSnapshot
}

nonisolated struct NextCallProvider: TimelineProvider {
    func placeholder(in context: Context) -> NextCallEntry {
        NextCallEntry(date: .now, snapshot: .sample)
    }

    func getSnapshot(in context: Context, completion: @escaping (NextCallEntry) -> Void) {
        let saved = WidgetSnapshot.load()
        completion(NextCallEntry(date: .now, snapshot: context.isPreview && !saved.paired ? .sample : saved))
    }

    /// Now, then again after each call rings (so "next" moves on) and each midnight (so yesterday's items go).
    func getTimeline(in context: Context, completion: @escaping (Timeline<NextCallEntry>) -> Void) {
        let snapshot = WidgetSnapshot.load()
        let now = Date.now
        var dates = [now]
        let rings = (snapshot.upcoming ?? snapshot.nextCall.map { [$0] } ?? []).filter { $0 > now }
        dates += rings.map { $0.addingTimeInterval(60) }
        var midnight = now
        let last = rings.last ?? now
        repeat {
            guard let next = Calendar.current.nextDate(after: midnight, matching: DateComponents(hour: 0, minute: 1), matchingPolicy: .nextTime) else { break }
            dates.append(next)
            midnight = next
        } while midnight < last
        let entries = dates.sorted().map { NextCallEntry(date: $0, snapshot: snapshot) }
        completion(Timeline(entries: entries, policy: .after(dates.max()!.addingTimeInterval(60))))
    }
}

/// Full colour (light or dark Home Screen), accented (clear and tinted Home Screens: two groups, each
/// given one solid colour, the accent group marked with `widgetAccentable`), or vibrant (Lock Screen,
/// StandBy at night: monochrome on the wallpaper). The layout is the same; only the colour treatment changes.
struct NextCallView: View {
    let entry: NextCallEntry
    @Environment(\.widgetFamily) private var family
    @Environment(\.widgetRenderingMode) private var mode

    /// In accented and vibrant modes every view becomes one solid colour, so the mark is drawn
    /// without its tile (a filled tile would swallow the V).
    private var fullColor: Bool { mode == .fullColor }

    private var s: WidgetSnapshot { entry.snapshot }
    /// The call time, if it's still ahead at this entry's moment.
    private var next: Date? { s.enabled ? s.firstCall(after: entry.date) : nil }
    private var items: [WidgetSnapshot.Item] { s.hasToday(now: entry.date) ? s.attention : [] }

    var body: some View {
        switch family {
        case .systemMedium: medium
        case .accessoryRectangular: rectangular
        case .accessoryInline: inline
        case .accessoryCircular: circular
        default: small
        }
    }

    // MARK: Home screen

    private var small: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                VaaniMark(size: 18, tile: fullColor)
                Text(s.enabled ? "Next call" : "Morning call")
                    .font(Theme.sans(12, .medium))
                    .foregroundStyle(Theme.secondary)
            }
            .widgetAccentable()
            Spacer(minLength: 6)
            timeBlock(size: 38)
            Spacer(minLength: 6)
            if let first = items.first {
                HStack(alignment: .top, spacing: 6) {
                    Circle().fill(Theme.attention).frame(width: 6, height: 6).padding(.top, 5).widgetAccentable()
                    Text(first.title)
                        .font(Theme.sans(12, .medium))
                        .foregroundStyle(Theme.text)
                        .lineLimit(2)
                }
            } else {
                Text(whenText)
                    .font(Theme.sans(12))
                    .foregroundStyle(Theme.secondary)
                    .lineLimit(2)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    private var medium: some View {
        HStack(alignment: .top, spacing: 16) {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 6) {
                    VaaniMark(size: 18, tile: fullColor)
                    Text("Vaani").font(Theme.display(13)).foregroundStyle(Theme.text)
                }
                .widgetAccentable()
                Spacer(minLength: 6)
                timeBlock(size: 40)
                Text(whenText)
                    .font(Theme.sans(12))
                    .foregroundStyle(Theme.secondary)
                    .lineLimit(1)
                Spacer(minLength: 6)
                // Only when there's a briefing to play (the app does nothing with it unpaired).
                if s.paired, let play = URL(string: "vaani://play") {
                    Link(destination: play) {
                        Label("Play Now", systemImage: "play.fill")
                            .font(Theme.sans(12, .semibold))
                            .foregroundStyle(Theme.ink)
                            .padding(.horizontal, 12)
                            .frame(minHeight: 28)
                            // Tinted as the accent in accented mode, so the label (the primary colour) stays readable on it.
                            .background(Capsule().fill(Theme.text).widgetAccentable())
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            VStack(alignment: .leading, spacing: 8) {
                Text(items.isEmpty ? "TODAY" : "NEEDS ATTENTION")
                    .font(Theme.sans(11, .semibold))
                    .tracking(1.2)
                    .foregroundStyle(Theme.tertiary)
                if items.isEmpty {
                    Text(summaryText)
                        .font(Theme.sans(13))
                        .foregroundStyle(Theme.secondary)
                        .lineLimit(4)
                } else {
                    ForEach(Array(items.prefix(2).enumerated()), id: \.offset) { _, item in
                        HStack(alignment: .top, spacing: 7) {
                            Circle().fill(Theme.attention).frame(width: 6, height: 6).padding(.top, 5).widgetAccentable()
                            VStack(alignment: .leading, spacing: 1) {
                                Text(item.title).font(Theme.sans(12, .semibold)).foregroundStyle(Theme.text).lineLimit(1)
                                Text(item.detail).font(Theme.sans(11)).foregroundStyle(Theme.secondary).lineLimit(2)
                            }
                        }
                    }
                }
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }

    @ViewBuilder private func timeBlock(size: CGFloat) -> some View {
        if let next {
            HStack(alignment: .firstTextBaseline, spacing: 3) {
                Text(next.formatted(.dateTime.hour(.defaultDigits(amPM: .omitted)).minute()))
                    .font(.custom("Geist", size: size, relativeTo: .largeTitle).weight(.regular))
                    .tracking(-1.5)
                    .monospacedDigit()
                    .foregroundStyle(Theme.text)
                Text(next.formatted(.dateTime.hour(.defaultDigits(amPM: .abbreviated))).filter { $0.isLetter })
                    .font(Theme.sans(size * 0.34, .medium))
                    .foregroundStyle(Theme.secondary)
            }
            .minimumScaleFactor(0.7)
            .lineLimit(1)
        } else {
            Text(s.paired ? "Off" : "Not paired")
                .font(.custom("Geist", size: size * 0.8, relativeTo: .title).weight(.regular))
                .foregroundStyle(Theme.tertiary)
        }
    }

    private var whenText: String {
        guard let next else { return s.paired ? "Turn it on in Vaani" : "Open Vaani to pair" }
        let cal = Calendar.current
        let day = cal.isDate(next, inSameDayAs: entry.date) ? "Today" : cal.isDate(next, inSameDayAs: entry.date.addingTimeInterval(86_400)) ? "Tomorrow" : next.formatted(.dateTime.weekday(.wide))
        return "\(day) · \(s.ringStyle == "call" ? "as a call" : "rings on Silent")"
    }

    /// With today's briefing: "Nothing urgent. 2 meetings, 3 unread." Before it: when it'll be ready.
    private var summaryText: String {
        if s.hasToday(now: entry.date), let meetings = s.meetings, let unread = s.unread {
            return "Nothing urgent. \(meetings == 1 ? "1 meeting" : "\(meetings) meetings"), \(unread) unread."
        }
        return next.map { "Your briefing will be ready by \($0.addingTimeInterval(-300).formatted(date: .omitted, time: .shortened))." } ?? "Nothing scheduled."
    }

    // MARK: Lock screen

    private var rectangular: some View {
        VStack(alignment: .leading, spacing: 1) {
            HStack(spacing: 4) {
                Image(systemName: "phone.fill").scaledSystemFont(11, .semibold)
                Text(next.map { "Vaani · \($0.formatted(date: .omitted, time: .shortened))" } ?? "Vaani")
                    .scaledSystemFont(14, .semibold)
            }
            .widgetAccentable()
            if let first = items.first {
                Text(first.title).scaledSystemFont(13).lineLimit(2)
            } else {
                Text(whenText).scaledSystemFont(13).foregroundStyle(.secondary).lineLimit(2)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var inline: some View {
        Label(next.map { "Vaani \($0.formatted(date: .omitted, time: .shortened))" } ?? (s.paired ? "Vaani off" : "Vaani not paired"), systemImage: "phone.fill")
    }

    private var circular: some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: 0) {
                Image(systemName: "phone.fill").scaledSystemFont(11, .semibold).widgetAccentable()
                Text(next.map { $0.formatted(.dateTime.hour(.defaultDigits(amPM: .omitted)).minute()) } ?? "Off")
                    .scaledSystemFont(14, .semibold)
                    .minimumScaleFactor(0.6)
            }
        }
    }
}

/// Home screen and lock screen: the next meeting, what's due, the to-do list and the next trip.
struct TodayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "VaaniToday", provider: TodayProvider()) { entry in
            TodayWidgetView(entry: entry)
                .boldTextAware()
                .containerBackground(for: .widget) { WidgetBackdrop() }
                .widgetURL(URL(string: "vaani://home"))
        }
        .configurationDisplayName("Vaani Today")
        .description("Your next meeting, what's due, your to-do list and your next trip.")
        .supportedFamilies([.systemMedium, .systemLarge, .accessoryRectangular])
    }
}

nonisolated struct TodayProvider: TimelineProvider {
    func placeholder(in context: Context) -> NextCallEntry { NextCallEntry(date: .now, snapshot: Self.sample) }

    func getSnapshot(in context: Context, completion: @escaping (NextCallEntry) -> Void) {
        let saved = WidgetSnapshot.load()
        completion(NextCallEntry(date: .now, snapshot: context.isPreview && saved.glance == nil ? Self.sample : saved))
    }

    /// Now, then when the next meeting starts (it moves on to "now"), and every half hour after.
    func getTimeline(in context: Context, completion: @escaping (Timeline<NextCallEntry>) -> Void) {
        let s = WidgetSnapshot.load()
        var dates = [Date.now]
        if let start = s.glance?.nextStart, start > .now { dates.append(start) }
        completion(Timeline(entries: dates.map { NextCallEntry(date: $0, snapshot: s) }, policy: .after(.now.addingTimeInterval(30 * 60))))
    }

    static let sample: WidgetSnapshot = {
        var s = WidgetSnapshot.sample
        s.glance = .init(nextTitle: "Design review with Priya", nextStart: .now.addingTimeInterval(3600), nextPlace: "Google Meet", due: ["Pay the HDFC Bank bill (₹4,200)"], todos: ["Call the bank", "Book train tickets"], tripTitle: "Train 12951 to Mumbai", tripStart: .now.addingTimeInterval(86_400), tripLine: nil, at: .now)
        return s
    }()
}

struct TodayWidgetView: View {
    let entry: NextCallEntry
    @Environment(\.widgetFamily) private var family
    private var g: WidgetSnapshot.Glance? { entry.snapshot.glance }

    var body: some View {
        if family == .accessoryRectangular {
            VStack(alignment: .leading, spacing: 1) {
                Text(nextLine ?? "Nothing next").scaledSystemFont(14, .semibold).lineLimit(1).widgetAccentable()
                Text(g?.due.first ?? g?.todos.first.map { "To do: \($0)" } ?? "Nothing due").scaledSystemFont(13).lineLimit(2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            VStack(alignment: .leading, spacing: family == .systemLarge ? 12 : 8) {
                HStack(spacing: 6) {
                    VaaniMark(size: 16, tile: true)
                    Text("Today").font(Theme.display(13)).foregroundStyle(Theme.text)
                    Spacer()
                    if let at = g?.at { Text(at, style: .relative).font(Theme.sans(10)).foregroundStyle(Theme.tertiary).lineLimit(1) }
                }
                .widgetAccentable()
                if g == nil {
                    Text(entry.snapshot.paired ? "Open Vaani once to fill this in." : "Open Vaani to pair.").font(Theme.sans(13)).foregroundStyle(Theme.secondary)
                } else {
                    row("calendar", nextLine ?? "Nothing else on your calendar today", strong: nextLine != nil)
                    ForEach(Array((g?.due ?? []).prefix(family == .systemLarge ? 3 : 1).enumerated()), id: \.offset) { _, d in row("exclamationmark.circle", d, tint: Theme.attention) }
                    if let todos = g?.todos, !todos.isEmpty {
                        row("checklist", family == .systemLarge ? todos.prefix(4).joined(separator: " · ") : "\(todos.count) to do: \(todos[0])")
                    }
                    if let trip = g?.tripTitle, let start = g?.tripStart, start > entry.date {
                        row("tram.fill", "\(trip) · \(start.formatted(.dateTime.weekday(.abbreviated).hour().minute()))")
                    }
                }
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }

    /// "Design review at 4:00 PM", or "Now: Design review" once it's started.
    private var nextLine: String? {
        guard let g, let title = g.nextTitle, let start = g.nextStart else { return nil }
        return start <= entry.date ? "Now: \(title)" : "\(title) at \(start.formatted(date: .omitted, time: .shortened))"
    }

    private func row(_ symbol: String, _ text: String, strong: Bool = false, tint: Color = Theme.secondary) -> some View {
        HStack(alignment: .top, spacing: 7) {
            Image(systemName: symbol).font(.system(size: 11, weight: .semibold)).foregroundStyle(tint).frame(width: 14).padding(.top, 2).widgetAccentable()
            Text(text).font(Theme.sans(12, strong ? .semibold : .regular)).foregroundStyle(Theme.text).lineLimit(2)
        }
    }
}

/// The app's backdrop, for widgets: ink with a soft light at the top.
struct WidgetBackdrop: View {
    var body: some View {
        ZStack {
            Theme.ink
            RadialGradient(colors: [Theme.widgetGlow, .clear], center: UnitPoint(x: 0.5, y: -0.1), startRadius: 0, endRadius: 220)
        }
    }
}

// Every family. Use the canvas's variants (Color Scheme, and the Home Screen appearances
// Default, Dark, Clear and Tinted) to check light, dark, accented and vibrant rendering.
#Preview("Small", as: .systemSmall) {
    NextCallWidget()
} timeline: {
    NextCallEntry(date: .now, snapshot: .sample)
}

#Preview("Medium", as: .systemMedium) {
    NextCallWidget()
} timeline: {
    NextCallEntry(date: .now, snapshot: .sample)
}

#Preview("Lock Screen: rectangular", as: .accessoryRectangular) {
    NextCallWidget()
} timeline: {
    NextCallEntry(date: .now, snapshot: .sample)
}

#Preview("Lock Screen: circular", as: .accessoryCircular) {
    NextCallWidget()
} timeline: {
    NextCallEntry(date: .now, snapshot: .sample)
}

#Preview("Lock Screen: inline", as: .accessoryInline) {
    NextCallWidget()
} timeline: {
    NextCallEntry(date: .now, snapshot: .sample)
}
