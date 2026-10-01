import ActivityKit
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
    /// People she reaches for you (calls and talk links): whether she can, the minutes left, and the recent ones.
    var voice: VoiceStatus?
    /// The people she may reach.
    var contacts: [PhoneContact] = []
    /// Calls on the line right now, each polled until it ends.
    private var watching: [String: Task<Void, Never>] = [:]
    let scheduler = AlarmScheduler()
    /// Screenshots and previews: sample data, no network.
    let demo = ProcessInfo.processInfo.arguments.contains("-demo")
    /// Changed on this iPhone but not yet on the server (it was offline): the next refresh sends it first.
    private var pendingSync = UserDefaults.standard.bool(forKey: "vaani.pendingSync") {
        didSet { UserDefaults.standard.set(pendingSync, forKey: "vaani.pendingSync") }
    }
    /// Bumped by every edit: a refresh that started before one doesn't overwrite it.
    private var edits = 0

    var isPaired: Bool { token != nil }
    /// Paired with a session that has no Google account: calls read the sample workspace.
    var usesSampleData: Bool { isPaired && !demo && mode != "google" }
    var api: VaaniAPI { VaaniAPI(server: server, token: token) }
    var firstName: String { ownerName.split(separator: " ").first.map(String.init) ?? ownerName }

    init() {
        CallManager.shared.api = { [weak self] in self?.isPaired == true && self?.demo == false ? self?.api : nil }
        CallManager.shared.onCanRingAsCall = { [weak self] in
            guard let self, self.settings.ringStyle == "call" else { return }
            Task { await self.reapply() }
        }
        CallManager.shared.start()
        if !demo {
            CallActivityController.endStale()
            // Travelling: the server and the alarms follow the new time zone.
            NotificationCenter.default.addObserver(forName: .NSSystemTimeZoneDidChange, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated {
                    guard let self else { return }
                    Task { await self.timeZoneChanged() }
                }
            }
        }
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

    /// Unpairs: revokes this phone's key on the server, and forgets everything here
    /// (alarms, call-backs, the backup, the saved calls and the chat).
    func unpair() {
        // Best effort: the token is gone from the phone either way.
        if isPaired, !demo {
            let api = self.api
            Task { await api.revokeSelf() }
        }
        Keychain.delete("token")
        token = nil
        CallManager.shared.hangUp()
        scheduler.cancelAll()
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: Self.prefetchTask)
        settings = .default
        plan = nil
        voice = nil
        contacts = []
        watching.values.forEach { $0.cancel() }
        watching = [:]
        pendingSync = false
        edits += 1
        Self.cachedSettings = nil
        BriefingStore.shared.deleteAll()
        ChatSession.deleteSaved()
        Self.resetOpenedTabs()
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
    /// Then the calls she makes, and who she may call.
    func refresh() async {
        guard isPaired, !demo else { return }
        await syncSettings()
        await loadVoice()
    }

    private func syncSettings() async {
        do {
            // An edit made offline goes up first, so the server's older copy doesn't undo it.
            if pendingSync {
                let edit = edits
                let saved = try await api.save(settings)
                if edit == edits {
                    pendingSync = false
                    settings.next = saved.next
                }
            }
            let edit = edits
            let remote = try await api.settings()
            // Changed on the phone meanwhile: that edit is being saved and wins.
            guard edit == edits, isPaired else { return }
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

    /// In Call mode the server rings (VoIP push); the daily alarm is only for Alarm mode, or for
    /// a phone that can't be rung as a call yet (no VoIP token), which would otherwise never ring.
    private func alarmPart(_ s: CallSettings) -> CallSettings {
        var a = s
        if s.ringStyle == "call", CallManager.shared.canRingAsCall { a.enabled = false }
        return a
    }

    /// Schedules the alarms for the current settings again (never asks for permission).
    private func reapply() async {
        guard isPaired, !demo, scheduler.authorization == .authorized else { return }
        try? await scheduler.apply(alarmPart(settings))
    }

    /// The week-ahead plan runs out: made again once a day, when the app opens or wakes in the background.
    func replanIfStale() async {
        guard isPaired, !demo, settings.enabled, AlarmScheduler.plannedOn != CallSettings.dayKey(.now) else { return }
        await reapply()
    }

    /// A new time zone: the server prepares calls for it, and the one-off alarms move with it.
    private func timeZoneChanged() async {
        NSTimeZone.resetSystemTimeZone()
        guard isPaired, !demo, settings.timeZone != TimeZone.current.identifier else { return }
        var s = settings
        s.timeZone = TimeZone.current.identifier
        if scheduler.authorization == .authorized || !alarmPart(s).enabled {
            await update(s)
        } else {
            // No alarms to move, and no permission prompt out of the blue: just tell the server.
            settings = s
            edits += 1
            Self.cachedSettings = s
            pendingSync = true
            await refresh()
        }
    }

    /// A new sound or message: reschedule the alarm and refresh the call's ringtone.
    func ringPreferencesChanged() async {
        CallManager.shared.refreshRingtone()
        if settings.enabled { await reapply() }
    }

    /// The voice changed: the server keeps it, so it can make the call's audio ahead of time.
    func voiceChanged() {
        guard isPaired, !demo else { return }
        let api = self.api
        let settings = self.settings
        Task { _ = try? await api.save(settings) }
    }

    /// Schedules the alarm first (the part that must work offline), then tells the server.
    func update(_ new: CallSettings) async {
        defer {
            Self.publishWidget()
            scheduleBriefingDownload()
        }
        let old = settings
        settings = new
        edits += 1
        let edit = edits
        // Screenshots and previews: nothing is scheduled or kept.
        guard !demo else { return }
        // A system call uses the phone's call audio, which needs the microphone permission (Vaani doesn't record).
        if new.ringStyle == "call", new.enabled, AVAudioApplication.shared.recordPermission == .undetermined {
            _ = await AVAudioApplication.requestRecordPermission()
        }
        do {
            try await scheduler.apply(alarmPart(new))
        } catch {
            // Everything else stays as chosen (the per-day times, the one-offs); it's just off.
            if edit == edits {
                var off = new
                off.enabled = false
                off.next = nil
                settings = off
            }
            syncMessage = error.localizedDescription
            return
        }
        // A newer edit (or unpairing) came in meanwhile: it's the one to keep and send.
        guard edit == edits else { return }
        Self.cachedSettings = new
        do {
            let saved = try await api.save(new)
            guard edit == edits else { return }
            pendingSync = false
            settings.next = saved.next
            syncMessage = nil
            plan = try? await api.plan()
        } catch VaaniAPI.Failure.notPaired {
            unpair()
        } catch {
            guard edit == edits else { return }
            // The alarm still rings; the server catches up on the next refresh.
            pendingSync = true
            syncMessage = "Saved on this iPhone. Vaani will sync it when you're back online."
            if old.enabled && !new.enabled { syncMessage = nil }
        }
    }

    /// The permission card's button: ask the first time, then schedule what's already set.
    func allowRinging() async {
        guard !demo else { return }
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
        guard !demo else { return "Test calls ring on a paired iPhone." }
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

    // MARK: Calls she makes

    /// The calls she's making and the people she may call. Quiet when it fails: the card just keeps what it had.
    func loadVoice() async {
        guard isPaired, !demo else { return }
        let api = self.api
        async let status = try? api.voiceStatus()
        async let people = try? api.phoneContacts()
        if let status = await status {
            voice = status
            for call in status.calls where call.isLive { watch(call: call.id) }
        }
        if let people = await people { contacts = people }
    }

    /// Follows one call every few seconds until it's over, then shows the outcome and,
    /// when she wants to ask something about it, rings on screen if nothing else is.
    func watch(call id: String) {
        guard watching[id] == nil, !demo else { return }
        watching[id] = Task { [weak self] in
            defer { self?.watching[id] = nil }
            var finished: OutboundCall?
            while !Task.isCancelled {
                guard let self, self.isPaired else { return }
                if let call = try? await self.api.outboundCall(id) {
                    self.replace(call)
                    if !call.isLive {
                        finished = call
                        break
                    }
                }
                try? await Task.sleep(for: .seconds(3))
            }
            guard let self, let finished, !Task.isCancelled else { return }
            await self.loadVoice()
            if let callback = finished.followUp?.callbackId, self.call == nil, UIApplication.shared.applicationState == .active {
                self.call = CallPresentation(test: false, answered: true, callKit: false, callID: callback)
            }
        }
    }

    private func replace(_ call: OutboundCall) {
        guard var v = voice else { return }
        if let i = v.calls.firstIndex(where: { $0.id == call.id }) { v.calls[i] = call } else { v.calls.insert(call, at: 0) }
        voice = v
    }

    func add(contacts people: [(name: String, phone: String, email: String?)]) async throws -> [String] {
        let out = try await api.addContacts(people)
        contacts = try await api.phoneContacts()
        return out.problems
    }

    func remove(contact: PhoneContact) async throws {
        try await api.removeContact(id: contact.id)
        contacts.removeAll { $0.id == contact.id }
    }

    // MARK: Smart wake

    /// "Call me at 5:30 tomorrow instead": a one-off time for that date only.
    func acceptEarlier(_ plan: CallPlan) async {
        // Still worth it? Left open, the card can outlive its time, and a past time would drop that day's call.
        guard suggestion(at: .now) == plan, let suggest = plan.suggest else {
            if self.plan == plan { self.plan = nil }
            return
        }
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

    /// The smart-wake suggestion, while it still makes sense: not dismissed, and the
    /// earlier time still at least 15 minutes away (so the briefing can be prepared).
    var suggestion: CallPlan? { suggestion(at: .now) }

    func suggestion(at now: Date) -> CallPlan? {
        guard let plan, let suggest = plan.suggest, UserDefaults.standard.string(forKey: "vaani.dismissedSuggestion") != plan.callAt else { return nil }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd'T'HH:mm"
        guard let at = f.date(from: "\(plan.callAt.prefix(10))T\(suggest)"), at > now.addingTimeInterval(15 * 60) else { return nil }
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
        // The next few calls, so the widget moves on to the next one by itself after each rings.
        var rings: [Date] = []
        while s.enabled, rings.count < 8, let next = s.nextRing(after: rings.last ?? .now) { rings.append(next) }
        snapshot.nextCall = rings.first
        snapshot.upcoming = rings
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
