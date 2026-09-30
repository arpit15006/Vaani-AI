import Foundation

/// What the call asks and covers. Kept on the phone: the server prepares every
/// version, and the phone picks what to say.
nonisolated enum CallPreferences {
    /// When a section is read: every day, only on weekdays or weekends, or never.
    enum Rule: String, CaseIterable, Identifiable, Sendable {
        case always, weekdays, weekends, never

        var id: String { rawValue }
        var name: String {
            switch self {
            case .always: "Every day"
            case .weekdays: "Weekdays"
            case .weekends: "Weekends"
            case .never: "Never"
            }
        }

        func applies(on date: Date, calendar: Calendar = .current) -> Bool {
            let weekend = calendar.isDateInWeekend(date)
            switch self {
            case .always: return true
            case .weekdays: return !weekend
            case .weekends: return weekend
            case .never: return false
            }
        }
    }

    /// The sections you can switch off. "Needs attention" is always read.
    static let optional: [(id: String, name: String, symbol: String)] = [
        ("today", "Your day", "calendar"),
        ("inbox", "Inbox", "tray.full.fill"),
        ("weather", "Weather", "cloud.sun.fill"),
    ]

    private static var defaults: UserDefaults { .standard }

    static var length: BriefingLength {
        get { defaults.string(forKey: "vaani.length").flatMap(BriefingLength.init(rawValue:)) ?? .standard }
        set { defaults.set(newValue.rawValue, forKey: "vaani.length") }
    }

    static func rule(_ section: String) -> Rule {
        defaults.string(forKey: "vaani.section.\(section)").flatMap(Rule.init(rawValue:)) ?? .always
    }

    static func setRule(_ rule: Rule, for section: String) {
        defaults.set(rule.rawValue, forKey: "vaani.section.\(section)")
    }

    /// Before the greeting: "Ready, or should I call back in ten minutes?"
    static var askSnooze: Bool {
        get { defaults.object(forKey: "vaani.askSnooze") as? Bool ?? true }
        set { defaults.set(newValue, forKey: "vaani.askSnooze") }
    }

    /// After the greeting: "Quick, standard, or all the details?"
    static var askLength: Bool {
        get { defaults.object(forKey: "vaani.askLength") as? Bool ?? true }
        set { defaults.set(newValue, forKey: "vaani.askLength") }
    }

    /// At the end: "Anything you'd like me to do?"
    static var talkBack: Bool {
        get { defaults.object(forKey: "vaani.talkBack") as? Bool ?? true }
        set { defaults.set(newValue, forKey: "vaani.talkBack") }
    }

    /// Calls start on the loudspeaker instead of the earpiece at the top.
    static var startOnSpeaker: Bool {
        get { defaults.object(forKey: "vaani.startOnSpeaker") as? Bool ?? false }
        set { defaults.set(newValue, forKey: "vaani.startOnSpeaker") }
    }

    static var snoozeMinutes: Int {
        get { defaults.object(forKey: "vaani.snoozeMinutes") as? Int ?? 10 }
        set { defaults.set(newValue, forKey: "vaani.snoozeMinutes") }
    }

    /// The sections to read today, in order, without the greeting and sign-off (spoken on their own).
    static func body(of briefing: Briefing, on date: Date = .now, skipping skip: Set<String> = [], only: Set<String>? = nil) -> [Briefing.Section] {
        briefing.sections.filter { s in
            guard s.id != "hello", s.id != "close" else { return false }
            if s.id == "attention" { return only == nil || only!.contains("attention") }
            if skip.contains(s.id) { return false }
            if let only { return only.contains(s.id) }
            return rule(s.id).applies(on: date)
        }
    }
}
