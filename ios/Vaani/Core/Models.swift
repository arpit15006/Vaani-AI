import Foundation

/// The prepared morning call, as served by GET /api/call/briefing.
nonisolated struct Briefing: Codable, Equatable, Sendable {
    struct Section: Codable, Equatable, Identifiable, Sendable {
        let id: String
        let title: String
        let text: String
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

    static let `default` = CallSettings(enabled: false, time: "06:00", days: Array(0...6), timeZone: TimeZone.current.identifier, next: nil)

    var hour: Int { Int(time.prefix(2)) ?? 6 }
    var minute: Int { Int(time.suffix(2)) ?? 0 }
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
