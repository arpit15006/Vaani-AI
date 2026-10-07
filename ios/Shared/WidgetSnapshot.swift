import Foundation

/// What the home-screen and lock-screen widgets show: the next call and
/// today's top "needs attention". The app writes it into the shared App Group
/// whenever the schedule or the briefing changes; the widget only reads.
nonisolated struct WidgetSnapshot: Codable, Equatable, Sendable {
    struct Item: Codable, Equatable, Sendable {
        let title: String
        let detail: String
        let kind: String
    }

    var paired = false
    var enabled = false
    var nextCall: Date?
    /// The next few calls in order (the first is `nextCall`), so the widget moves on after each rings.
    var upcoming: [Date]?
    var ringStyle = "alarm"
    /// The date ("yyyy-MM-dd") the briefing below is for.
    var briefingDate: String?
    var attention: [Item] = []
    var meetings: Int?
    var unread: Int?

    /// The Today widget: what's next and what's due, from the app's last look.
    struct Glance: Codable, Equatable, Sendable {
        var nextTitle: String?
        var nextStart: Date?
        var nextPlace: String?
        var due: [String] = []
        var todos: [String] = []
        var tripTitle: String?
        var tripStart: Date?
        var tripLine: String?
        var at: Date
    }
    var glance: Glance?

    static let appGroup = "group.com.arpit15006.vaani"
    private static let key = "vaani.widget"

    private static var store: UserDefaults? { UserDefaults(suiteName: appGroup) }

    static func load() -> WidgetSnapshot {
        guard let data = store?.data(forKey: key), let snapshot = try? JSONDecoder().decode(WidgetSnapshot.self, from: data) else { return WidgetSnapshot() }
        return snapshot
    }

    /// Saves it; returns whether anything changed (so the widgets reload only then).
    @discardableResult
    func save() -> Bool {
        guard self != Self.load(), let data = try? JSONEncoder().encode(self) else { return false }
        Self.store?.set(data, forKey: Self.key)
        return true
    }

    static func dayKey(_ date: Date, calendar: Calendar = .current) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    /// The first call after `date`.
    func firstCall(after date: Date) -> Date? {
        (upcoming ?? nextCall.map { [$0] } ?? []).first { $0 > date }
    }

    /// Today's briefing is the one the phone has.
    func hasToday(now: Date = .now) -> Bool { briefingDate == Self.dayKey(now) }

    static let sample = WidgetSnapshot(
        paired: true,
        enabled: true,
        nextCall: Calendar.current.date(bySettingHour: 6, minute: 0, second: 0, of: .now.addingTimeInterval(86_400)),
        ringStyle: "alarm",
        briefingDate: dayKey(.now),
        attention: [
            .init(title: "Priya, before your 4 PM meeting", detail: "The updated Figma link for the design review.", kind: "meeting_email"),
            .init(title: "Possible phishing", detail: "One email looks like phishing.", kind: "phishing"),
        ],
        meetings: 2,
        unread: 3
    )
}
