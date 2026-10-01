import Foundation

/// The prepared morning call, as served by GET /api/call/briefing.
nonisolated struct Briefing: Codable, Equatable, Sendable {
    struct Section: Codable, Equatable, Identifiable, Sendable {
        let id: String
        let title: String
        let text: String
        /// The quick version: a sentence or two.
        var quick: String? = nil
        /// What the detailed version adds after `text`.
        var more: String? = nil

        func text(for length: BriefingLength) -> String {
            switch length {
            case .quick: quick ?? text
            case .standard: text
            case .detailed: [text, more].compactMap { $0 }.joined(separator: " ")
            }
        }
    }

    /// Things to do after the call.
    struct FollowUps: Codable, Equatable, Sendable {
        struct Email: Codable, Equatable, Identifiable, Sendable {
            let id: String
            let from: String
            let subject: String
            let category: String
            var url: String? = nil
        }

        struct Event: Codable, Equatable, Identifiable, Sendable {
            let id: String
            let title: String
            let at: String
            let start: String
            var joinUrl: String? = nil
            var url: String? = nil
        }

        var emails: [Email] = []
        var events: [Event] = []
    }

    struct Attention: Codable, Equatable, Hashable, Sendable {
        let kind: String
        let title: String
        let detail: String

        var symbol: String {
            switch kind {
            case "clash": "exclamationmark.2"
            case "meeting_email": "envelope.badge"
            case "urgent": "bolt.fill"
            case "soon": "clock.fill"
            case "back_to_back": "arrow.left.and.right"
            case "approval": "checkmark.seal"
            case "phishing": "exclamationmark.shield.fill"
            default: "sparkle"
            }
        }
    }

    struct Stats: Codable, Equatable, Sendable {
        let events: Int
        let unread: Int
        let urgent: Int
        let waiting: Int
    }

    struct Owner: Codable, Equatable, Sendable {
        let name: String
    }

    let id: String
    let date: String
    let callAt: String
    let by: String
    let owner: Owner
    /// "One update since I prepared this: ..." when the calendar changed after preparation.
    let update: String?
    let sections: [Section]
    let attention: [Attention]
    let stats: Stats
    var followUps: FollowUps? = nil

    /// What to say, in order, with the late update spoken right after the greeting.
    var spokenSections: [Section] {
        guard let update, let first = sections.first else { return sections }
        return [first, Section(id: "update", title: "Update", text: update)] + sections.dropFirst()
    }
}

nonisolated struct CallSettings: Codable, Equatable, Sendable {
    var enabled: Bool
    /// "HH:mm".
    var time: String
    /// 0 = Sunday.
    var days: [Int]
    var timeZone: String?
    var next: String?
    /// "alarm" (AlarmKit, rings on Silent) or "call" (a real call, via Apple push).
    var ring: String?

    /// A different "HH:mm" on some days, keyed by day ("6" = Saturday).
    var perDay: [String: String]? = nil
    /// One-off times for single dates, "YYYY-MM-DD" -> "HH:mm".
    var overrides: [String: String]? = nil
    /// Whose data the call reads: "google" (your real calendar and Gmail) or "demo" (the sample workspace).
    var mode: String? = nil
    /// The ElevenLabs voice the phone speaks with (the server makes the call's audio ahead of time).
    var voice: String? = nil

    var ringStyle: String { ring ?? "alarm" }

    static let `default` = CallSettings(enabled: false, time: "06:00", days: Array(0...6), timeZone: TimeZone.current.identifier, next: nil, ring: "alarm")

    var hour: Int { Int(time.prefix(2)) ?? 6 }
    var minute: Int { Int(time.suffix(2)) ?? 0 }

    /// When it rings on a weekday (0 = Sunday), or nil on an off day.
    func time(onDay day: Int) -> String? {
        guard days.contains(day) else { return nil }
        return perDay?[String(day)] ?? time
    }

    /// When it rings on this date: a one-off time, the day's own, or nil.
    func time(on date: Date, calendar: Calendar = .current) -> String? {
        if let once = overrides?[Self.dayKey(date, calendar: calendar)] { return once }
        return time(onDay: calendar.component(.weekday, from: date) - 1)
    }

    /// The next time it rings, from now (within a week and a day).
    func nextRing(after now: Date = .now, calendar: Calendar = .current) -> Date? {
        for offset in 0...8 {
            guard let day = calendar.date(byAdding: .day, value: offset, to: calendar.startOfDay(for: now)), let t = time(on: day, calendar: calendar),
                  let at = calendar.date(bySettingHour: Int(t.prefix(2)) ?? 6, minute: Int(t.suffix(2)) ?? 0, second: 0, of: day), at > now else { continue }
            return at
        }
        return nil
    }

    var hasPerDay: Bool { !(perDay ?? [:]).isEmpty }

    static func dayKey(_ date: Date, calendar: Calendar = .current) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }
}

/// How much of the briefing to hear.
nonisolated enum BriefingLength: String, CaseIterable, Codable, Identifiable, Sendable {
    case quick, standard, detailed

    var id: String { rawValue }
    var name: String {
        switch self {
        case .quick: "Quick"
        case .standard: "Standard"
        case .detailed: "Detailed"
        }
    }

    var detail: String {
        switch self {
        case .quick: "About 30 seconds"
        case .standard: "A minute or two"
        case .detailed: "Every meeting and email"
        }
    }
}

/// A change Vaani drafted (on the call, or by a routine), waiting for an OK.
nonisolated struct Proposal: Codable, Equatable, Identifiable, Sendable {
    struct Draft: Codable, Equatable, Sendable {
        let to: String?
        let subject: String?
        let body: String?
    }

    let id: String
    let tool: String
    let summary: String
    let warning: String?
    var status: String
    let draft: Draft?

    var symbol: String {
        switch tool {
        case "send_email": "paperplane.fill"
        case "delete_event": "calendar.badge.minus"
        case "create_event": "calendar.badge.plus"
        default: "calendar.badge.clock"
        }
    }
}

nonisolated struct AskResult: Codable, Sendable {
    let reply: String
    let proposals: [Proposal]
}

nonisolated struct SnoozeResult: Codable, Sendable {
    let id: String
    let callAt: String
    let at: String
}

/// Smart wake: the next call, the first meeting that day, and an earlier time when it's tight.
nonisolated struct CallPlan: Codable, Equatable, Sendable {
    struct First: Codable, Equatable, Sendable {
        let title: String
        let start: String
        let at: String
    }

    let callAt: String
    let first: First?
    let suggest: String?
}

nonisolated struct PairResult: Codable, Sendable {
    struct Owner: Codable, Sendable {
        let name: String
        let email: String
    }

    let token: String
    let owner: Owner
    let mode: String
}

nonisolated struct ServerError: Codable, Sendable {
    let error: String
}

/// The realistic voice (ElevenLabs): whether this account can use it, and with which voices.
nonisolated struct RealisticStatus: Decodable, Sendable {
    struct Voice: Decodable, Identifiable, Hashable, Sendable {
        let id: String
        let name: String
        let style: String
        let gender: String
        let accent: String
        let preview: String?
    }

    struct Credits: Decodable, Sendable {
        let used: Int
        let limit: Int
        let resetsAt: String?
        let tier: String
    }

    let available: Bool
    var forCalls: Bool? = nil
    let reason: String?
    let voices: [Voice]
    let defaultVoice: String
    var credits: Credits? = nil
    let attribution: String
}

/// One turn of the live conversation on the call, as the server keeps the thread.
nonisolated struct AgentTurn: Codable, Sendable {
    let role: String
    let text: String
}

/// Changes she read back and is waiting on a yes for.
nonisolated struct PendingConfirm: Equatable, Sendable {
    let ids: [String]
    let summary: String
    let warning: String?
}

nonisolated enum AgentEvent: Sendable {
    /// A sentence to say now.
    case say(String)
    /// A look-up started ("Checking your calendar.").
    case working(String)
    case confirm(PendingConfirm)
    case done
}

nonisolated struct ConfirmResult: Decodable, Sendable {
    let say: String
    let proposals: [Proposal]
}
