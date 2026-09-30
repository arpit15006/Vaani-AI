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

    static func post(test: Bool, callKit: Bool = false, callID: String? = nil) {
        UserDefaults.standard.set(["at": Date().timeIntervalSince1970, "test": test, "callKit": callKit, "callID": callID ?? ""], forKey: key)
        NotificationCenter.default.post(name: .vaaniCallRequested, object: nil)
    }

    /// The pending request if it's fresh (a few minutes: unlocking can take a while), consumed.
    static func take() -> (test: Bool, callKit: Bool, callID: String?, at: Date)? {
        guard let raw = UserDefaults.standard.dictionary(forKey: key), let at = raw["at"] as? Double else { return nil }
        UserDefaults.standard.removeObject(forKey: key)
        let date = Date(timeIntervalSince1970: at)
        guard Date().timeIntervalSince(date) < 300 else { return nil }
        let callID = (raw["callID"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        return (raw["test"] as? Bool ?? false, raw["callKit"] as? Bool ?? false, callID, date)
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
    /// Which call: a date for a one-off, a snooze's id, or empty for today's.
    @Parameter(title: "Call") var callID: String

    init() {
        alarmID = ""
        test = false
        callID = ""
    }

    init(alarmID: UUID, test: Bool, callID: String = "") {
        self.alarmID = alarmID.uuidString
        self.test = test
        self.callID = callID
    }

    func perform() async throws -> some IntentResult {
        if let id = UUID(uuidString: alarmID) { try? AlarmManager.shared.stop(id: id) }
        CallRequest.post(test: test, callID: callID)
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
