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

/// The lists Siri can add to.
enum VaaniListKind: String, AppEnum {
    case shopping, todo
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "List"
    static let caseDisplayRepresentations: [VaaniListKind: DisplayRepresentation] = [.shopping: "Shopping list", .todo: "To-do list"]
    var key: String { self == .todo ? "to-do" : "shopping" }
}

/// "Hey Siri, add to my shopping list in Vaani": Siri asks what, and it's on the list (no app opened).
struct AddToListIntent: AppIntent {
    static let title: LocalizedStringResource = "Add to a Vaani list"
    static let description = IntentDescription("Adds something to your shopping or to-do list in Vaani.")

    @Parameter(title: "Item", requestValueDialog: "What should I add?") var item: String
    @Parameter(title: "List", default: .shopping) var list: VaaniListKind

    @MainActor func perform() async throws -> some IntentResult & ProvidesDialog {
        guard let api = VaaniAPI.paired else { return .result(dialog: "Pair Vaani with your account first, in the app.") }
        try await api.addToList(item, list: list.key)
        return .result(dialog: "Added \(item) to your \(list == .todo ? "to-do" : "shopping") list.")
    }
}

/// "Hey Siri, what's next in Vaani": the next meeting, and what's due today.
struct WhatsNextIntent: AppIntent {
    static let title: LocalizedStringResource = "What's next"
    static let description = IntentDescription("Your next meeting, and what's due today.")

    @MainActor func perform() async throws -> some IntentResult & ProvidesDialog {
        guard let api = VaaniAPI.paired else { return .result(dialog: "Pair Vaani with your account first, in the app.") }
        let g = try await api.glance()
        return .result(dialog: IntentDialog(stringLiteral: g.say))
    }
}

/// "Hey Siri, ask Vaani": anything, answered aloud. A change she proposes waits in the app for your OK.
struct AskVaaniIntent: AppIntent {
    static let title: LocalizedStringResource = "Ask Vaani"
    static let description = IntentDescription("Ask Vaani anything: your day, your email, the weather, or to do something for you.")

    @Parameter(title: "Question", requestValueDialog: "What would you like to ask?") var question: String

    @MainActor func perform() async throws -> some IntentResult & ProvidesDialog {
        guard let api = VaaniAPI.paired else { return .result(dialog: "Pair Vaani with your account first, in the app.") }
        var said = ""
        var waiting = false
        for try await event in api.agent(question, history: [], callID: nil, pending: nil, mode: "chat") {
            switch event {
            case .say(let line): said += (said.isEmpty ? "" : " ") + line
            case .confirm: waiting = true
            default: break
            }
        }
        // Changes are never made from Siri: they wait in the app for a tap.
        if waiting { said += " It's waiting for your OK in the Vaani app." }
        return .result(dialog: IntentDialog(stringLiteral: said.isEmpty ? "Sorry, I couldn't answer that just now." : said))
    }
}

struct VaaniShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: PlayBriefingIntent(),
            phrases: ["Brief me with \(.applicationName)", "Play my \(.applicationName) briefing", "Call me \(.applicationName)"],
            shortTitle: "Play Briefing",
            systemImageName: "phone.fill"
        )
        AppShortcut(
            intent: WhatsNextIntent(),
            phrases: ["What's next in \(.applicationName)", "What's next on \(.applicationName)", "Ask \(.applicationName) what's next"],
            shortTitle: "What's Next",
            systemImageName: "calendar"
        )
        AppShortcut(
            intent: AddToListIntent(),
            phrases: ["Add to my \(\.$list) in \(.applicationName)", "Add to my list in \(.applicationName)", "\(.applicationName) add to my \(\.$list)"],
            shortTitle: "Add to List",
            systemImageName: "checklist"
        )
        AppShortcut(
            intent: AskVaaniIntent(),
            phrases: ["Ask \(.applicationName)", "Ask \(.applicationName) something", "Talk to \(.applicationName)"],
            shortTitle: "Ask Vaani",
            systemImageName: "waveform"
        )
    }
}
