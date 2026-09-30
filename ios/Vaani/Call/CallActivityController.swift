import ActivityKit
import Foundation

/// The call in progress, for the lock-screen buttons (they run in the app).
@MainActor
enum CallControl {
    static weak var current: CallSession?

    static func togglePause() { current?.player.togglePause() }
    static func next() { current?.player.nextSection() }
    static func end() { current?.end() }
}

/// Starts, updates and ends the call's Live Activity. Updates are throttled to
/// one a second; a sentence rarely lasts less.
@MainActor
final class CallActivityController {
    /// The running activity's id (the activity itself isn't Sendable, so it's looked up where it's used).
    private var activityID: String?
    private var last: CallActivityAttributes.ContentState?
    private var lastSent = Date.distantPast
    private var pendingUpdate: Task<Void, Never>?

    func start(message: String) {
        guard activityID == nil, ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        let state = CallActivityAttributes.ContentState(chapter: "Vaani", caption: "", progress: 0, listening: false, paused: false)
        activityID = (try? Activity.request(attributes: CallActivityAttributes(message: message, startedAt: .now), content: .init(state: state, staleDate: nil), pushType: nil))?.id
        last = state
    }

    func update(chapter: String, caption: String, progress: Double, listening: Bool, paused: Bool = false) {
        guard let id = activityID else { return }
        let state = CallActivityAttributes.ContentState(chapter: chapter, caption: caption, progress: progress, listening: listening, paused: paused)
        guard state != last else { return }
        last = state
        pendingUpdate?.cancel()
        let wait = max(0, 1 - Date().timeIntervalSince(lastSent))
        pendingUpdate = Task { [weak self] in
            if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
            guard !Task.isCancelled, let self, self.activityID == id else { return }
            self.lastSent = .now
            await Self.send(id, state, end: false)
        }
    }

    func end(snoozedTo: String?) {
        pendingUpdate?.cancel()
        guard let id = activityID else { return }
        var state = last ?? .init(chapter: "Vaani", caption: "", progress: 1, listening: false, paused: false)
        state.ended = true
        state.snoozedTo = snoozedTo
        state.caption = snoozedTo.map { "Calling you back at \($0)" } ?? "Call ended"
        state.progress = 1
        state.listening = false
        activityID = nil
        Task { await Self.send(id, state, end: true, dismissAfter: snoozedTo == nil ? 4 : 600) }
    }

    /// A call's Live Activity left on the lock screen (the app was closed mid-call): ended at launch.
    static func endStale() {
        let ids = Activity<CallActivityAttributes>.activities.filter { $0.activityState == .active || $0.activityState == .stale }.map(\.id)
        guard !ids.isEmpty else { return }
        Task { for id in ids { await endNow(id) } }
    }

    private nonisolated static func endNow(_ id: String) async {
        guard let activity = Activity<CallActivityAttributes>.activities.first(where: { $0.id == id }) else { return }
        await activity.end(nil, dismissalPolicy: .immediate)
    }

    private nonisolated static func send(_ id: String, _ state: CallActivityAttributes.ContentState, end: Bool, dismissAfter: TimeInterval = 0) async {
        guard let activity = Activity<CallActivityAttributes>.activities.first(where: { $0.id == id }) else { return }
        if end {
            await activity.end(.init(state: state, staleDate: nil), dismissalPolicy: .after(.now.addingTimeInterval(dismissAfter)))
        } else {
            await activity.update(.init(state: state, staleDate: nil))
        }
    }
}
