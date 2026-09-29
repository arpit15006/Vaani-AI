import AlarmKit
import Foundation
import SwiftUI

/// The morning call on the phone: a real system alarm (AlarmKit) that rings on
/// Silent and through Focus, full screen on the lock screen, with Answer and
/// Decline. Scheduled on the device, so no push service is needed.
@Observable
final class AlarmScheduler {
    private(set) var authorization: AlarmManager.AuthorizationState = AlarmManager.shared.authorizationState
    private(set) var scheduled: Alarm?

    private static let morningKey = "vaani.morningAlarmID"
    private static let testKey = "vaani.testAlarmID"

    private static func id(for key: String) -> UUID {
        if let s = UserDefaults.standard.string(forKey: key), let id = UUID(uuidString: s) { return id }
        let id = UUID()
        UserDefaults.standard.set(id.uuidString, forKey: key)
        return id
    }

    var morningID: UUID { Self.id(for: Self.morningKey) }
    var testID: UUID { Self.id(for: Self.testKey) }

    init() {
        refresh()
        Task { [weak self] in
            for await state in AlarmManager.shared.authorizationUpdates {
                self?.authorization = state
            }
        }
        Task { [weak self] in
            for await _ in AlarmManager.shared.alarmUpdates {
                self?.refresh()
            }
        }
    }

    private func refresh() {
        authorization = AlarmManager.shared.authorizationState
        let id = morningID
        scheduled = (try? AlarmManager.shared.alarms)?.first { $0.id == id }
    }

    /// Asks once; afterwards the answer lives in Settings.
    func requestAuthorization() async -> Bool {
        await AlarmBook.authorize()
    }

    /// Replaces the morning alarm with one for these settings (or just cancels it when off).
    func apply(_ settings: CallSettings) async throws {
        try? AlarmManager.shared.cancel(id: morningID)
        guard settings.enabled else {
            refresh()
            return
        }
        guard await AlarmBook.authorize() else { throw SchedulerError.notAllowed }
        try await AlarmBook.scheduleMorning(id: morningID, hour: settings.hour, minute: settings.minute, days: settings.days)
        refresh()
    }

    /// Rings in a few seconds with a fresh briefing: lock the phone to see the real thing.
    func testCall(in seconds: TimeInterval = 8) async throws {
        guard await AlarmBook.authorize() else { throw SchedulerError.notAllowed }
        try? AlarmManager.shared.cancel(id: testID)
        try await AlarmBook.scheduleTest(id: testID, at: Date().addingTimeInterval(seconds))
    }

    func cancelAll() {
        try? AlarmManager.shared.cancel(id: morningID)
        try? AlarmManager.shared.cancel(id: testID)
        refresh()
    }

    enum SchedulerError: LocalizedError {
        case notAllowed
        var errorDescription: String? { "Vaani isn't allowed to ring. Turn on Alarms for Vaani in Settings." }
    }
}

/// Building and scheduling the alarms, away from the main actor (AlarmKit's
/// manager isn't Sendable, so only plain values cross over).
nonisolated enum AlarmBook {
    private static let weekdays: [Locale.Weekday] = [.sunday, .monday, .tuesday, .wednesday, .thursday, .friday, .saturday]

    static func authorize() async -> Bool {
        switch AlarmManager.shared.authorizationState {
        case .authorized: return true
        case .denied: return false
        default: return (try? await AlarmManager.shared.requestAuthorization()) == .authorized
        }
    }

    /// "Vaani is calling" with Answer (opens the call) and Decline, in Vaani's own ringtone.
    private static func attributes(test: Bool) -> AlarmAttributes<VaaniCallMetadata> {
        let alert = AlarmPresentation.Alert(
            title: test ? "Vaani is calling · test" : "Vaani is calling",
            stopButton: AlarmButton(text: "Decline", textColor: .white, systemImageName: "phone.down.fill"),
            secondaryButton: AlarmButton(text: "Answer", textColor: .white, systemImageName: "phone.fill"),
            secondaryButtonBehavior: .custom
        )
        return AlarmAttributes(presentation: AlarmPresentation(alert: alert), metadata: VaaniCallMetadata(test: test), tintColor: Theme.answer)
    }

    static func scheduleMorning(id: UUID, hour: Int, minute: Int, days: [Int]) async throws {
        let repeats = days.sorted().compactMap { weekdays[safe: $0] }
        let schedule = Alarm.Schedule.relative(.init(time: .init(hour: hour, minute: minute), repeats: .weekly(repeats)))
        let config = AlarmManager.AlarmConfiguration.alarm(schedule: schedule, attributes: attributes(test: false), secondaryIntent: AnswerCallIntent(alarmID: id, test: false), sound: .named("vaani-ring.caf"))
        _ = try await AlarmManager.shared.schedule(id: id, configuration: config)
    }

    static func scheduleTest(id: UUID, at date: Date) async throws {
        let config = AlarmManager.AlarmConfiguration.alarm(schedule: .fixed(date), attributes: attributes(test: true), secondaryIntent: AnswerCallIntent(alarmID: id, test: true), sound: .named("vaani-ring.caf"))
        _ = try await AlarmManager.shared.schedule(id: id, configuration: config)
    }
}

extension Array {
    nonisolated subscript(safe index: Int) -> Element? { indices.contains(index) ? self[index] : nil }
}
