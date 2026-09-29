import AVFoundation
import BackgroundTasks
import Foundation
import SwiftUI
import WidgetKit

/// Opening the call screen: from the alarm's Answer, Siri, "Test call" or "Play now".
struct CallPresentation: Identifiable, Equatable {
    let id = UUID()
    let test: Bool
    /// Straight to speaking (answered from the alarm), or ring on screen first.
    let answered: Bool
    /// Attached to a live system call (CallKit): the call's conversation, not a new one.
    var callKit = false
    /// Which call: a one-off date or a snooze's id; nil for today's.
    var callID: String? = nil
    /// Playing a saved briefing again, from the history.
    var replay: Briefing? = nil
}

@Observable
final class AppState {
    private(set) var token: String? = Keychain.read("token")
    var server: URL = UserDefaults.standard.url(forKey: "vaani.server") ?? VaaniAPI.defaultServer {
        didSet { UserDefaults.standard.set(server, forKey: "vaani.server") }
    }
    private(set) var ownerName: String = UserDefaults.standard.string(forKey: "vaani.owner") ?? ""
    private(set) var mode: String = UserDefaults.standard.string(forKey: "vaani.mode") ?? "demo"
    private(set) var settings: CallSettings = AppState.cachedSettings ?? .default
    var syncMessage: String?
    var call: CallPresentation?
    /// Smart wake: the next call and an earlier time to suggest, when it's tight.
    private(set) var plan: CallPlan?
    let scheduler = AlarmScheduler()
    /// Screenshots and previews: sample data, no network.
    let demo = ProcessInfo.processInfo.arguments.contains("-demo")

    var isPaired: Bool { token != nil }
    /// Paired with a session that has no Google account: calls read the sample workspace.
    var usesSampleData: Bool { isPaired && !demo && mode != "google" }
    var api: VaaniAPI { VaaniAPI(server: server, token: token) }
    var firstName: String { ownerName.split(separator: " ").first.map(String.init) ?? ownerName }

    init() {
        CallManager.shared.api = { [weak self] in self?.isPaired == true && self?.demo == false ? self?.api : nil }
        CallManager.shared.start()
        if demo {
            token = "demo"
            ownerName = "Arpit Patel"
            settings = CallSettings(enabled: true, time: "06:00", days: [1, 2, 3, 4, 5, 6], timeZone: TimeZone.current.identifier, next: nil, ring: "call", perDay: ["6": "08:30"])
            let tomorrow = Calendar.current.date(byAdding: .day, value: 1, to: .now)!
            plan = CallPlan(callAt: "\(CallSettings.dayKey(tomorrow))T06:00", first: .init(title: "Design sync with Priya", start: "\(CallSettings.dayKey(tomorrow))T06:30", at: "6:30 AM"), suggest: "05:30")
            if let screen = UserDefaults.standard.string(forKey: "screen"), screen == "onboarding" || screen == "scan" { token = nil }
        }
    }

    // MARK: Pairing

    func pair(code: String, server: URL? = nil) async throws {
        if let server { self.server = server }
        let result = try await VaaniAPI(server: self.server, token: nil).pair(code: code)
        Keychain.write(result.token, for: "token")
        token = result.token
        ownerName = result.owner.name
        mode = result.mode
        UserDefaults.standard.set(ownerName, forKey: "vaani.owner")
        UserDefaults.standard.set(mode, forKey: "vaani.mode")
        await refresh()
        await CallManager.shared.uploadToken()
    }

    func unpair() {
        Keychain.delete("token")
        token = nil
        scheduler.cancelAll()
        settings = .default
        plan = nil
        Self.cachedSettings = nil
        Self.publishWidget()
    }

    /// vaani://pair?code=123456&server=https://... (the QR code on the web).
    func handle(_ url: URL) async -> String? {
        // From the widget: "Play now".
        if url.scheme == "vaani", url.host() == "play", isPaired {
            startCall(test: false)
            return nil
        }
        guard url.scheme == "vaani", url.host() == "pair", let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return nil }
        guard let code = items.first(where: { $0.name == "code" })?.value else { return nil }
        let server = items.first(where: { $0.name == "server" })?.value.flatMap(URL.init(string:))
        do {
            try await pair(code: code, server: server.flatMap { $0.scheme == "https" || $0.host() == "localhost" ? $0 : nil })
            return nil
        } catch {
            return error.localizedDescription
        }
    }

    // MARK: Settings: the phone rings, the server prepares

    /// The server's settings win (they may have been changed on the web); the alarm follows.
    func refresh() async {
        guard isPaired, !demo else { return }
        do {
            let remote = try await api.settings()
            // Connecting Google on the web switches this same session to real data.
            if let m = remote.mode, m != mode {
                mode = m
                UserDefaults.standard.set(m, forKey: "vaani.mode")
            }
            if remote.time != settings.time || remote.days != settings.days || remote.enabled != settings.enabled || remote.ringStyle != settings.ringStyle {
                settings = remote
                Self.cachedSettings = remote
                // Never pop a permission prompt from a background sync: the permission card asks when the user taps it.
                if scheduler.authorization == .authorized || !remote.enabled { try? await scheduler.apply(alarmPart(remote)) }
            } else {
                settings.next = remote.next
                if remote.perDay != settings.perDay || remote.overrides != settings.overrides {
                    settings.perDay = remote.perDay
                    settings.overrides = remote.overrides
                    Self.cachedSettings = settings
                    if scheduler.authorization == .authorized { try? await scheduler.apply(alarmPart(settings)) }
                }
            }
            syncMessage = nil
            plan = try? await api.plan()
        } catch VaaniAPI.Failure.notPaired {
            unpair()
        } catch {
            syncMessage = error.localizedDescription
        }
    }

    /// In Call mode the server rings (VoIP push); the daily alarm is only for Alarm mode.
    private func alarmPart(_ s: CallSettings) -> CallSettings {
        var a = s
        if s.ringStyle == "call" { a.enabled = false }
        return a
    }

    /// A new sound or message: reschedule the alarm and refresh the call's ringtone.
    func ringPreferencesChanged() async {
        CallManager.shared.refreshRingtone()
        if settings.enabled, scheduler.authorization == .authorized { try? await scheduler.apply(alarmPart(settings)) }
    }

    /// Schedules the alarm first (the part that must work offline), then tells the server.
    func update(_ new: CallSettings) async {
        defer {
            Self.publishWidget()
            scheduleBriefingDownload()
        }
        let old = settings
        settings = new
        // A system call uses the phone's call audio, which needs the microphone permission (Vaani doesn't record).
        if new.ringStyle == "call", new.enabled, AVAudioApplication.shared.recordPermission == .undetermined {
            _ = await AVAudioApplication.requestRecordPermission()
        }
        do {
            try await scheduler.apply(alarmPart(new))
        } catch {
            settings = CallSettings(enabled: false, time: new.time, days: new.days, timeZone: new.timeZone, next: nil, ring: new.ring)
            syncMessage = error.localizedDescription
            return
        }
        Self.cachedSettings = new
        guard !demo else { return }
        do {
            let saved = try await api.save(new)
            settings.next = saved.next
            syncMessage = nil
            plan = try? await api.plan()
        } catch VaaniAPI.Failure.notPaired {
            unpair()
        } catch {
            // The alarm still rings; the server catches up on the next refresh.
            syncMessage = "Saved on this iPhone. Vaani will sync it when you're back online."
            if old.enabled && !new.enabled { syncMessage = nil }
        }
    }

    /// The permission card's button: ask the first time, then schedule what's already set.
    func allowRinging() async {
        if await scheduler.requestAuthorization() {
            try? await scheduler.apply(alarmPart(settings))
            syncMessage = nil
        }
    }

    // MARK: The call

    func takeCallRequest() {
        if let request = CallRequest.take() {
            call = CallPresentation(test: request.test, answered: true, callKit: request.callKit, callID: request.callID)
        } else if CallManager.shared.activeCall != nil, CallManager.shared.answered, call == nil {
            // Answered on the lock screen, app opened later: show the live call.
            call = CallPresentation(test: CallManager.shared.callID == "test", answered: true, callKit: true)
        }
    }

    /// Alarm mode rings on the phone in a few seconds; Call mode asks the server to ring it through Apple.
    func testCall() async throws -> String {
        if settings.ringStyle == "call" {
            await CallManager.shared.uploadToken()
            try await api.ringTest()
            return "Calling you now. Lock your iPhone to see it ring."
        }
        try await scheduler.testCall()
        return "Calling in 8 seconds. Lock your iPhone to see it ring."
    }

    func startCall(test: Bool) {
        call = CallPresentation(test: test, answered: false)
    }

    /// A saved briefing, played again from the history.
    func replay(_ saved: SavedCall) {
        call = CallPresentation(test: false, answered: true, replay: saved.briefing)
    }

    // MARK: Smart wake

    /// "Call me at 5:30 tomorrow instead": a one-off time for that date only.
    func acceptEarlier(_ plan: CallPlan) async {
        guard let suggest = plan.suggest else { return }
        var s = settings
        var once = s.overrides ?? [:]
        once[String(plan.callAt.prefix(10))] = suggest
        s.overrides = once
        await update(s)
        self.plan = nil
    }

    func dismissSuggestion(_ plan: CallPlan) {
        UserDefaults.standard.set(plan.callAt, forKey: "vaani.dismissedSuggestion")
        self.plan = nil
    }

    var suggestion: CallPlan? {
        guard let plan, plan.suggest != nil, UserDefaults.standard.string(forKey: "vaani.dismissedSuggestion") != plan.callAt else { return nil }
        return plan
    }

    /// Removes a one-off time ("Tomorrow at 5:30").
    func removeOverride(_ date: String) async {
        var s = settings
        s.overrides?[date] = nil
        await update(s)
    }

    // MARK: Ahead of the call

    static let prefetchTask = "com.arpit15006.vaani.prefetch"

    /// Asks iOS to wake Vaani just before the next call to download the briefing (iOS decides exactly when).
    func scheduleBriefingDownload() {
        guard isPaired, !demo, settings.enabled, let next = settings.nextRing() else { return }
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: Self.prefetchTask)
        let request = BGAppRefreshTaskRequest(identifier: Self.prefetchTask)
        request.earliestBeginDate = next.addingTimeInterval(-9 * 60)
        try? BGTaskScheduler.shared.submit(request)
    }

    /// Downloads the briefing when the call is close (it's prepared 15 to 5 minutes before),
    /// so the call starts instantly even with a weak connection. Earlier than that, nothing.
    func downloadBriefingIfDue() async {
        guard isPaired, !demo, settings.enabled, let next = settings.nextRing(after: .now.addingTimeInterval(-20 * 60)) else { return }
        let minutes = next.timeIntervalSinceNow / 60
        guard minutes <= 14, minutes > -20 else { return }
        let date = CallSettings.dayKey(next)
        guard !BriefingStore.shared.calls.contains(where: { $0.id == date }) else { return }
        if let b = try? await api.briefing(date: date, timeout: 25) { BriefingStore.shared.keep(b) }
    }

    /// Everything the widgets show: the next call, and today's briefing if it's on the phone.
    static func publishWidget() {
        let s = cachedSettings ?? .default
        var snapshot = WidgetSnapshot()
        snapshot.paired = Keychain.read("token") != nil
        snapshot.enabled = s.enabled && snapshot.paired
        snapshot.nextCall = s.enabled ? s.nextRing() : nil
        snapshot.ringStyle = s.ringStyle
        let today = CallSettings.dayKey(.now)
        if let b = BriefingStore.shared.calls.first(where: { $0.briefing.date == today && $0.id != "test" })?.briefing {
            snapshot.briefingDate = today
            snapshot.attention = b.attention.map { .init(title: $0.title, detail: $0.detail, kind: $0.kind) }
            snapshot.meetings = b.stats.events
            snapshot.unread = b.stats.unread
        }
        if snapshot.save() { WidgetCenter.shared.reloadAllTimelines() }
    }

    private static var cachedSettings: CallSettings? {
        get { UserDefaults.standard.data(forKey: "vaani.settings").flatMap { try? JSONDecoder().decode(CallSettings.self, from: $0) } }
        set { UserDefaults.standard.set(newValue.flatMap { try? JSONEncoder().encode($0) }, forKey: "vaani.settings") }
    }
}
