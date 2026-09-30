import ActivityKit
import AlarmKit
import Foundation
import SwiftUI

/// The morning call on the phone: a real system alarm (AlarmKit) that rings on
/// Silent and through Focus, full screen on the lock screen, with Answer and
/// Decline. Scheduled on the device, so no push service is needed.
///
/// One weekly alarm per distinct time (6:00 on weekdays, 8:30 on Saturdays),
/// plus one-off alarms for single dates ("call me earlier tomorrow"). A weekly
/// alarm can't skip one day, so a weekday with a one-off date in the coming
/// week leaves its weekly alarm and gets two one-offs instead: the special
/// date, and the usual time a week later. The plan is rebuilt whenever the app
/// opens or a call is answered, so it's always a week ahead.
@Observable
final class AlarmScheduler {
    private(set) var authorization: AlarmManager.AuthorizationState = AlarmManager.shared.authorizationState
    private(set) var scheduled: [Alarm] = []

    private static let morningKey = "vaani.morningAlarmIDs"
    private static let legacyKey = "vaani.morningAlarmID"
    private static let testKey = "vaani.testAlarmID"

    private static func id(for key: String) -> UUID {
        if let s = UserDefaults.standard.string(forKey: key), let id = UUID(uuidString: s) { return id }
        let id = UUID()
        UserDefaults.standard.set(id.uuidString, forKey: key)
        return id
    }

    var testID: UUID { Self.id(for: Self.testKey) }

    private var morningIDs: [UUID] {
        get {
            var ids = (UserDefaults.standard.stringArray(forKey: Self.morningKey) ?? []).compactMap(UUID.init(uuidString:))
            if let legacy = UserDefaults.standard.string(forKey: Self.legacyKey).flatMap(UUID.init(uuidString:)) { ids.append(legacy) }
            return ids
        }
        set {
            UserDefaults.standard.set(newValue.map(\.uuidString), forKey: Self.morningKey)
            UserDefaults.standard.removeObject(forKey: Self.legacyKey)
        }
    }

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
        let ids = Set(morningIDs)
        scheduled = ((try? AlarmManager.shared.alarms) ?? []).filter { ids.contains($0.id) }
    }

    /// Asks once; afterwards the answer lives in Settings.
    func requestAuthorization() async -> Bool {
        await AlarmBook.authorize()
    }

    /// The apply in progress: applies run one after another, so two quick edits can't leave extra alarms.
    private var applying: Task<Void, any Error>?

    /// Replaces the morning alarms with ones for these settings (or just cancels them when off).
    func apply(_ settings: CallSettings) async throws {
        let previous = applying
        let task = Task { [weak self] in
            _ = await previous?.result
            try await self?.replace(settings)
        }
        applying = task
        try await task.value
    }

    private func replace(_ settings: CallSettings) async throws {
        // Every alarm Vaani owns, including any a crashed or overlapping apply left behind,
        // except the test call, the call-backs and the call's backup.
        let keep = AlarmBook.reserved
        for alarm in (try? AlarmManager.shared.alarms) ?? [] where !keep.contains(alarm.id) { try? AlarmManager.shared.cancel(id: alarm.id) }
        for id in morningIDs { try? AlarmManager.shared.cancel(id: id) }
        morningIDs = []
        guard settings.enabled else {
            refresh()
            return
        }
        guard await AlarmBook.authorize() else { throw SchedulerError.notAllowed }
        let now = Date.now
        var rang = Self.rang
        var ids: [UUID] = []
        for alarm in Self.plan(settings, now: now, rang: Set(rang.filter { $0.value <= now.timeIntervalSince1970 }.keys)) {
            let id = UUID()
            switch alarm {
            case .weekly(let hour, let minute, let days):
                try await AlarmBook.scheduleMorning(id: id, hour: hour, minute: minute, days: days)
            case .once(let date, let callID):
                try await AlarmBook.scheduleOnce(id: id, at: date, callID: callID)
                if settings.overrides?[callID] != nil { rang[callID] = date.timeIntervalSince1970 }
            }
            ids.append(id)
            morningIDs = ids
        }
        Self.rang = rang.filter { $0.value > now.timeIntervalSince1970 - 8 * 86_400 }
        UserDefaults.standard.set(CallSettings.dayKey(now), forKey: Self.plannedKey)
        refresh()
    }

    private static let plannedKey = "vaani.plannedOn"
    private static let onceKey = "vaani.plannedOnce"

    /// The day the week ahead was last planned: a plan made days ago runs out, so it's made again.
    static var plannedOn: String? { UserDefaults.standard.string(forKey: plannedKey) }

    /// One-off times that were set as alarms (date -> when): once past, they've rung.
    private static var rang: [String: Double] {
        get { UserDefaults.standard.dictionary(forKey: onceKey) as? [String: Double] ?? [:] }
        set { UserDefaults.standard.set(newValue, forKey: onceKey) }
    }

    enum Planned: Equatable {
        case weekly(hour: Int, minute: Int, days: [Int])
        case once(Date, callID: String)
    }

    /// The alarms for these settings, from `now` (see the type's comment). `rang` holds the
    /// dates whose one-off time already rang: that day's usual call stays off.
    static func plan(_ s: CallSettings, now: Date = .now, calendar: Calendar = .current, rang: Set<String> = []) -> [Planned] {
        let today = calendar.startOfDay(for: now)
        let at = { (day: Date, time: String) in
            calendar.date(bySettingHour: Int(time.prefix(2)) ?? 6, minute: Int(time.suffix(2)) ?? 0, second: 0, of: day)
        }
        var planned: [Planned] = []
        var special = Set<Int>()
        for offset in 0..<7 {
            guard let day = calendar.date(byAdding: .day, value: offset, to: today) else { continue }
            let key = CallSettings.dayKey(day, calendar: calendar)
            guard let once = s.overrides?[key] else { continue }
            let weekday = calendar.component(.weekday, from: day) - 1
            let ahead = at(day, once).map { $0 > now } ?? false
            if ahead, let date = at(day, once) { planned.append(.once(date, callID: key)) }
            guard let usual = s.time(onDay: weekday) else { continue }
            // A one-off time that has passed without ringing (set too late) leaves the usual call alone.
            let usualPassed = at(day, usual).map { $0 <= now } ?? true
            guard ahead || usualPassed || rang.contains(key) else { continue }
            // The usual call that weekday next week, since its weekly alarm is off for now.
            if let nextWeek = calendar.date(byAdding: .day, value: 7, to: day), let date = at(nextWeek, usual) {
                special.insert(weekday)
                planned.append(.once(date, callID: CallSettings.dayKey(nextWeek, calendar: calendar)))
            }
        }
        var byTime: [String: [Int]] = [:]
        for day in s.days where !special.contains(day) {
            if let t = s.time(onDay: day) { byTime[t, default: []].append(day) }
        }
        for (time, days) in byTime.sorted(by: { $0.key < $1.key }) {
            planned.append(.weekly(hour: Int(time.prefix(2)) ?? 6, minute: Int(time.suffix(2)) ?? 0, days: days.sorted()))
        }
        return planned
    }

    /// Rings in a few seconds with a fresh briefing: lock the phone to see the real thing.
    func testCall(in seconds: TimeInterval = 8) async throws {
        guard await AlarmBook.authorize() else { throw SchedulerError.notAllowed }
        try? AlarmManager.shared.cancel(id: testID)
        try await AlarmBook.scheduleTest(id: testID, at: Date().addingTimeInterval(seconds))
    }

    /// Unpairing: every alarm Vaani set, now and once an apply in progress is done.
    func cancelAll() {
        let clear = { [weak self] in
            for alarm in (try? AlarmManager.shared.alarms) ?? [] { try? AlarmManager.shared.cancel(id: alarm.id) }
            self?.morningIDs = []
            AlarmBook.cancelSnooze()
            AlarmBook.cancelSnooze(test: true)
            AlarmBook.cancelBackup()
            UserDefaults.standard.removeObject(forKey: Self.plannedKey)
            UserDefaults.standard.removeObject(forKey: Self.onceKey)
            self?.refresh()
        }
        clear()
        let previous = applying
        applying = Task {
            _ = await previous?.result
            clear()
        }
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
    private static let snoozeKey = "vaani.snoozeAlarmID"
    private static let testSnoozeKey = "vaani.testSnoozeAlarmID"
    private static let backupKey = "vaani.backupAlarmID"
    private static let testKey = "vaani.testAlarmID"

    private static func saved(_ key: String) -> UUID? {
        UserDefaults.standard.string(forKey: key).flatMap(UUID.init(uuidString:))
    }

    /// The alarms a new morning plan leaves alone: the test call, the call-backs and the call's backup.
    static var reserved: Set<UUID> {
        Set([testKey, snoozeKey, testSnoozeKey, backupKey].compactMap(saved))
    }

    static func authorize() async -> Bool {
        switch AlarmManager.shared.authorizationState {
        case .authorized: return true
        case .denied: return false
        default: return (try? await AlarmManager.shared.requestAuthorization()) == .authorized
        }
    }

    /// The user's message ("Your morning briefing") with Answer (opens the call) and Decline.
    private static func attributes(test: Bool, snooze: Bool = false) -> AlarmAttributes<VaaniCallMetadata> {
        let message = RingPreferences.message
        let title = test ? "\(message) · test" : snooze ? "Vaani, calling back" : message
        let alert = AlarmPresentation.Alert(
            title: LocalizedStringResource(stringLiteral: title),
            stopButton: AlarmButton(text: "Decline", textColor: .white, systemImageName: "phone.down.fill"),
            secondaryButton: AlarmButton(text: "Answer", textColor: .white, systemImageName: "phone.fill"),
            secondaryButtonBehavior: .custom
        )
        return AlarmAttributes(presentation: AlarmPresentation(alert: alert), metadata: VaaniCallMetadata(test: test), tintColor: Theme.answer)
    }

    /// The chosen sound, or the iPhone's default alarm.
    private static var sound: AlertConfiguration.AlertSound {
        RingPreferences.sound.file.map { .named($0) } ?? .default
    }

    static func scheduleMorning(id: UUID, hour: Int, minute: Int, days: [Int]) async throws {
        let repeats = days.sorted().compactMap { weekdays[safe: $0] }
        let schedule = Alarm.Schedule.relative(.init(time: .init(hour: hour, minute: minute), repeats: .weekly(repeats)))
        let config = AlarmManager.AlarmConfiguration.alarm(schedule: schedule, attributes: attributes(test: false), secondaryIntent: AnswerCallIntent(alarmID: id, test: false), sound: sound)
        _ = try await AlarmManager.shared.schedule(id: id, configuration: config)
    }

    /// A single date's call (a one-off time); `callID` is the date, so the right briefing plays.
    static func scheduleOnce(id: UUID, at date: Date, callID: String) async throws {
        let config = AlarmManager.AlarmConfiguration.alarm(schedule: .fixed(date), attributes: attributes(test: false), secondaryIntent: AnswerCallIntent(alarmID: id, test: false, callID: callID), sound: sound)
        _ = try await AlarmManager.shared.schedule(id: id, configuration: config)
    }

    static func scheduleTest(id: UUID, at date: Date) async throws {
        let config = AlarmManager.AlarmConfiguration.alarm(schedule: .fixed(date), attributes: attributes(test: true), secondaryIntent: AnswerCallIntent(alarmID: id, test: true), sound: sound)
        _ = try await AlarmManager.shared.schedule(id: id, configuration: config)
    }

    /// A call that may not have been heard (Silent, Focus) rings again as an alarm: the same call,
    /// so the briefing the server prepared for it plays. Only a test call plays the test briefing.
    static func scheduleBackup(at date: Date, callID: String) async throws {
        cancelBackup()
        let id = UUID()
        UserDefaults.standard.set(id.uuidString, forKey: backupKey)
        let test = callID == "test"
        let config = AlarmManager.AlarmConfiguration.alarm(schedule: .fixed(date), attributes: attributes(test: test), secondaryIntent: AnswerCallIntent(alarmID: id, test: test, callID: callID == "today" ? "" : callID), sound: sound)
        _ = try await AlarmManager.shared.schedule(id: id, configuration: config)
    }

    static func cancelBackup() {
        if let id = saved(backupKey) { try? AlarmManager.shared.cancel(id: id) }
        UserDefaults.standard.removeObject(forKey: backupKey)
    }

    /// "Call me back in 10 minutes." `callID` is the snoozed call the server prepares ("2026-09-29~0610").
    /// A test call's call-back is kept apart, so it never replaces a real one.
    static func scheduleSnooze(at date: Date, callID: String?, test: Bool = false) async throws {
        guard await authorize() else { throw AlarmScheduler.SchedulerError.notAllowed }
        cancelSnooze(test: test)
        let id = UUID()
        UserDefaults.standard.set(id.uuidString, forKey: test ? testSnoozeKey : snoozeKey)
        let config = AlarmManager.AlarmConfiguration.alarm(schedule: .fixed(date), attributes: attributes(test: false, snooze: true), secondaryIntent: AnswerCallIntent(alarmID: id, test: false, callID: callID ?? ""), sound: sound)
        _ = try await AlarmManager.shared.schedule(id: id, configuration: config)
    }

    static func cancelSnooze(test: Bool = false) {
        let key = test ? testSnoozeKey : snoozeKey
        if let id = saved(key) { try? AlarmManager.shared.cancel(id: id) }
        UserDefaults.standard.removeObject(forKey: key)
    }
}

extension Array {
    nonisolated subscript(safe index: Int) -> Element? { indices.contains(index) ? self[index] : nil }
}
