import ActivityKit
import AppIntents
import Foundation

/// The call on the lock screen and in the Dynamic Island: the chapter, the
/// sentence she's saying, and how far through she is. Shared by the app
/// (which starts and updates it) and the widget extension (which draws it).
nonisolated struct CallActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable, Sendable {
        var chapter: String
        var caption: String
        var progress: Double
        var listening: Bool
        var paused: Bool
        /// Set when the call is over ("Calling back at 6:11 AM", or nil).
        var ended: Bool = false
        var snoozedTo: String? = nil
    }

    /// The words under "Vaani" ("Your morning briefing").
    var message: String
    var startedAt: Date
}

/// Pause or carry on, from the lock screen. Runs in the app.
struct ToggleCallPauseIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Pause or resume Vaani"
    static let isDiscoverable = false

    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        await MainActor.run { CallControl.togglePause() }
        #endif
        return .result()
    }
}

/// Skip to the next chapter, from the lock screen. Runs in the app.
struct SkipChapterIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Next chapter"
    static let isDiscoverable = false

    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        await MainActor.run { CallControl.next() }
        #endif
        return .result()
    }
}

/// End the call, from the lock screen. Runs in the app.
struct EndCallIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "End Vaani's call"
    static let isDiscoverable = false

    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        await MainActor.run { CallControl.end() }
        #endif
        return .result()
    }
}
