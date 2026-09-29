import AlarmKit
import AppIntents
import Foundation

/// AlarmKit requires metadata; the call needs none beyond which kind it is.
nonisolated struct VaaniCallMetadata: AlarmMetadata {
    var test = false
}

/// A request to open straight into the call, from the alarm's Answer button or from Siri.
/// Kept in UserDefaults so it survives the app being launched cold by the intent.
nonisolated enum CallRequest {
    private static let key = "vaani.callRequest"

    static func post(test: Bool) {
        UserDefaults.standard.set(["at": Date().timeIntervalSince1970, "test": test], forKey: key)
        NotificationCenter.default.post(name: .vaaniCallRequested, object: nil)
    }

    /// The pending request if it's fresh (a minute), consumed.
    static func take() -> (test: Bool, at: Date)? {
        guard let raw = UserDefaults.standard.dictionary(forKey: key), let at = raw["at"] as? Double else { return nil }
        UserDefaults.standard.removeObject(forKey: key)
        let date = Date(timeIntervalSince1970: at)
        guard Date().timeIntervalSince(date) < 60 else { return nil }
        return (raw["test"] as? Bool ?? false, date)
    }
}

nonisolated extension Notification.Name {
    static let vaaniCallRequested = Notification.Name("vaaniCallRequested")
}

/// The alarm's "Answer" button: stop ringing and open Vaani into the call.
struct AnswerCallIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Answer Vaani's call"
    static let openAppWhenRun = true
    static let isDiscoverable = false

    @Parameter(title: "Alarm") var alarmID: String
    @Parameter(title: "Test") var test: Bool

    init() {
        alarmID = ""
        test = false
    }

    init(alarmID: UUID, test: Bool) {
        self.alarmID = alarmID.uuidString
        self.test = test
    }

    func perform() async throws -> some IntentResult {
        if let id = UUID(uuidString: alarmID) { try? AlarmManager.shared.stop(id: id) }
        CallRequest.post(test: test)
        return .result()
    }
}

/// "Hey Siri, brief me with Vaani": today's briefing, any time.
struct PlayBriefingIntent: AppIntent {
    static let title: LocalizedStringResource = "Play my morning briefing"
    static let description = IntentDescription("Vaani calls you with today's briefing: what needs attention, your day, your inbox and the weather.")
    static let openAppWhenRun = true

    func perform() async throws -> some IntentResult {
        CallRequest.post(test: false)
        return .result()
    }
}

struct VaaniShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: PlayBriefingIntent(),
            phrases: ["Brief me with \(.applicationName)", "Play my \(.applicationName) briefing", "Call me \(.applicationName)"],
            shortTitle: "Morning briefing",
            systemImageName: "phone.fill"
        )
    }
}
