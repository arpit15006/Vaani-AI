import ActivityKit
import AVFoundation
import BackgroundTasks
import CoreLocation
import MapKit
import Foundation
import SwiftUI
import UserNotifications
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
    private(set) var token: String? = AppState.storedToken
    /// The server this iPhone is paired with. Changed only by a pairing that succeeded, and kept in the
    /// Keychain beside the key, so the key is only ever sent to the server that issued it.
    private(set) var server: URL = AppState.storedServer
    /// Development builds only: a different server for the next pairing (the hidden server field).
    var pairingServer: URL?
    /// Development builds only: a pairing link naming another server, waiting for the user's OK.
    var pendingPair: (code: String, server: URL)?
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
    /// Why the People page couldn't load (offline, the server); nil once it has.
    private(set) var voiceProblem: String?
    /// What Vaani told you lately on her own ("Yagnik replied"), newest first: on Today.
    private(set) var notices: [Notice] = []
    /// Who promised what (open ones, soonest due first): on Today.
    private(set) var promises: [PromiseItem] = []
    /// Places saved on this iPhone (where they are never leaves it).
    private(set) var places: [SavedPlace] = AppState.storedPlaces
    /// Reminders waiting for a place, from the server.
    private(set) var placeReminders: [PlaceReminder] = []
    /// Birthdays in the next week: on Today.
    private(set) var birthdays: [BirthdayItem] = []
    /// The evening wrap-up's setting (kept here too, so the daily notification follows it offline).
    private(set) var wrapUp = AppState.storedWrapUp
    /// The weekly spending summary from bank alerts (off unless turned on).
    private(set) var moneySummary = false
    /// Which updates notify you; what this iPhone schedules itself follows it too.
    private(set) var notify: NotifyPrefs = (UserDefaults.standard.data(forKey: "vaani.notify")).flatMap { try? JSONDecoder().decode(NotifyPrefs.self, from: $0) } ?? NotifyPrefs()
    /// Trains, flights and shows coming up: on Today, with a reminder before each.
    private(set) var trips: [Trip] = []
    /// Your lists (shopping, to-do...): on Today.
    private(set) var lists: [UserList] = []
    /// After-meeting check-ins ("How did it go?") are on.
    private(set) var checkinsEnabled = UserDefaults.standard.object(forKey: "vaani.checkins") as? Bool ?? true
    /// A check-in that was tapped: Talk opens the chat with this question asked.
    var pendingCheckin: String?
    /// Notices you cleared from Today (kept on this iPhone).
    private(set) var dismissedNotices = Set(UserDefaults.standard.stringArray(forKey: "vaani.dismissedNotices") ?? [])
    /// Whether this iPhone may show Vaani's notifications (asked from Today's card, never out of the blue).
    private(set) var notificationsAllowed: UNAuthorizationStatus = .notDetermined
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
            // Any request turned away (401) with this key: back to pairing, wherever it happened (chat, Talk, People).
            NotificationCenter.default.addObserver(forName: .vaaniUnpaired, object: nil, queue: .main) { [weak self] note in
                let revoked = note.userInfo?["token"] as? String
                MainActor.assumeIsolated {
                    guard let self, let revoked, revoked == self.token else { return }
                    self.unpair()
                }
            }
            CallActivityController.endStale()
            // Today as it was last seen: there at once, and offline too.
            if token != nil { restoreTodayCache() }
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
            // Today's list, for screenshots: a trip tomorrow, a late bill, a birthday, updates.
            let day = { (n: Int) in CallSettings.dayKey(Calendar.current.date(byAdding: .day, value: n, to: .now)!) }
            let iso = { (ago: TimeInterval) in ISO8601DateFormatter().string(from: Date.now.addingTimeInterval(-ago)) }
            trips = [Trip(id: "t1", kind: "train", title: "Shatabdi Express 12007", start: "\(day(1))T06:00", place: "Chennai Central", reference: "4521873690", seat: "C4 / 42", line: "Train 12007 leaves at 6:00 AM from Chennai Central. PNR 4521873690.", remindAt: "\(day(1))T04:30")]
            promises = [
                PromiseItem(id: "p1", who: "me", what: "Pay the HDFC Bank bill (\u{20B9}4,200)", due: day(-1), source: "bill", status: "open", bill: true),
                PromiseItem(id: "p2", who: "them", person: "Rahul Verma", what: "share the designs", due: day(2), source: "chat", status: "open"),
                PromiseItem(id: "p3", who: "me", person: "Priya Sharma", what: "send the deck", due: day(0), source: "chat", status: "open"),
            ]
            birthdays = [BirthdayItem(name: "Ananya Rao", date: day(0), when: "today", turns: 28, message: "Happy birthday, Ananya!", whatsappUrl: "https://wa.me/919812345678?text=Happy%20birthday%2C%20Ananya!")]
            notices = [
                Notice(id: "n1", kind: "reply", title: "Yagnik replied", body: "About the design review: Thursday works for him.", at: iso(600)),
                Notice(id: "n2", kind: "keep_in_touch", title: "Say hi to Mom?", body: "You haven\u{2019}t been in touch for 2 weeks.", at: iso(30 * 3600)),
            ]
        }
    }

    // MARK: Pairing

    func pair(code: String, server: URL? = nil) async throws {
        // The server is only switched (and remembered) once it has paired: a link can't point the key elsewhere.
        let target = Self.allowed(server ?? pairingServer) ?? VaaniAPI.defaultServer
        let result = try await VaaniAPI(server: target, token: nil).pair(code: code)
        Keychain.write(result.token, for: "token")
        Keychain.write(target.absoluteString, for: "server")
        UserDefaults.standard.set(target, forKey: "vaani.server")
        self.server = target
        pairingServer = nil
        token = result.token
        ownerName = result.owner.name
        mode = result.mode ?? "demo"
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
        Keychain.delete("server")
        token = nil
        server = VaaniAPI.defaultServer
        UserDefaults.standard.removeObject(forKey: "vaani.server")
        pendingPair = nil
        call = nil
        syncMessage = nil
        voiceProblem = nil
        ownerName = ""
        mode = "demo"
        UserDefaults.standard.removeObject(forKey: "vaani.owner")
        UserDefaults.standard.removeObject(forKey: "vaani.mode")
        UserDefaults.standard.removeObject(forKey: "vaani.dismissedSuggestion")
        CallActivityController.endStale()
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
        notices = []
        promises = []
        placeReminders = []
        birthdays = []
        lists = []
        trips = []
        Task { await Self.removeArmedPlaceReminders() }
        UserDefaults.standard.removeObject(forKey: "vaani.noticesSeenAt")
        UserDefaults.standard.removeObject(forKey: "vaani.dismissedNotices")
        UserDefaults.standard.removeObject(forKey: "vaani.notify")
        UserDefaults.standard.removeObject(forKey: "vaani.pendingOps")
        pendingOps = []
        todaySavedAt = nil
        try? FileManager.default.removeItem(at: Self.todayCacheURL)
        notify = NotifyPrefs()
        Self.resetOpenedTabs()
        Self.publishWidget()
    }

    /// vaani://pair?code=123456&server=https://... (the QR code on the web).
    func handle(_ url: URL, confirmServer: Bool = true) async -> String? {
        // From the widget: "Play now".
        if url.scheme == "vaani", url.host() == "play" {
            if isPaired { startCall(test: false) }
            return nil
        }
        guard url.scheme == "vaani", url.host() == "pair", let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return nil }
        guard let code = items.first(where: { $0.name == "code" })?.value, code.count <= 12 else { return nil }
        let named = items.first(where: { $0.name == "server" })?.value.flatMap(URL.init(string:))
        if let named {
            guard let server = Self.allowed(named) else { return "This pairing link is for a server Vaani doesn't use." }
            #if DEBUG
            // A development server: shown, and paired only after the user says yes.
            if confirmServer, server.host() != VaaniAPI.defaultServer.host() {
                pendingPair = (code, server)
                return nil
            }
            #endif
            return await pairing(code: code, server: server)
        }
        return await pairing(code: code, server: nil)
    }

    /// Pairs, and returns what went wrong (or nil).
    func pairing(code: String, server: URL?) async -> String? {
        do {
            try await pair(code: code, server: server)
            return nil
        } catch {
            return error.localizedDescription
        }
    }

    /// The servers this iPhone may be paired with: Vaani's own; in development builds, any https
    /// server or one on this Mac's network (http://localhost, a LAN address).
    static func allowed(_ url: URL?) -> URL? {
        guard let url, let host = url.host(), !host.isEmpty else { return nil }
        if url.scheme == "https", host == VaaniAPI.defaultServer.host() { return VaaniAPI.defaultServer }
        #if DEBUG
        if url.scheme == "https" { return url }
        if url.scheme == "http", host == "localhost" || host == "127.0.0.1" || host.hasSuffix(".local") || host.hasPrefix("192.168.") || host.hasPrefix("10.") { return url }
        #endif
        return nil
    }

    /// The key, only if it was issued by the server it would be sent to (else it's wiped).
    private static var storedToken: String? {
        guard let token = Keychain.read("token") else { return nil }
        // Paired before the server was kept with the key: the one saved in the app's settings.
        let issuer = Keychain.read("server").flatMap(URL.init(string:)) ?? UserDefaults.standard.url(forKey: "vaani.server") ?? VaaniAPI.defaultServer
        guard let ok = allowed(issuer), ok == storedServer else {
            Keychain.delete("token")
            Keychain.delete("server")
            return nil
        }
        if Keychain.read("server") == nil { Keychain.write(ok.absoluteString, for: "server") }
        return token
    }

    private static var storedServer: URL {
        let saved = Keychain.read("server").flatMap(URL.init(string:)) ?? UserDefaults.standard.url(forKey: "vaani.server")
        return allowed(saved) ?? VaaniAPI.defaultServer
    }

    // MARK: Settings: the phone rings, the server prepares

    /// The server's settings win (they may have been changed on the web); the alarm follows.
    /// Then the calls she makes, and who she may call.
    func refresh() async {
        guard isPaired, !demo else { return }
        await flushPending()
        await syncSettings()
        await loadVoice()
        await loadNotify()
        await loadNotices()
        await loadPromises()
        await syncPlaceReminders()
        await scheduleCheckins()
        await schedulePrep()
        await scheduleCommute()
        if let b = try? await api.birthdays(), isPaired { birthdays = b }
        if let l = try? await api.lists(), isPaired { lists = l }
        if let w = try? await api.wrapUp(), isPaired { wrapUp = w; Self.storedWrapUp = w }
        if let m = try? await api.moneySummary(), isPaired { moneySummary = m }
        if let r = try? await api.reminders(), isPaired { await scheduleReminders(r) }
        await refreshTodayWidget()
        await scheduleWrapUp()
        await scheduleWeekNudge()
        if let t = try? await api.trips(), isPaired {
            trips = t
            await scheduleTripReminders()
        }
        // Only when this refresh reached Vaani: a copy made offline would be marked fresh.
        if syncMessage == nil {
            todaySavedAt = .now
            saveTodayCache()
        }
    }

    // MARK: After-meeting check-ins

    /// Ten minutes after each of today's meetings with other people: "How did it go?", scheduled on the
    /// phone (exact, with no push service). Made again on every refresh, so moved or cancelled meetings follow.
    // MARK: Leave-by alerts

    /// Whether iOS lets Vaani see where the phone is (asked only when Leave-By Alerts or a place needs it).
    var locationAllowed: Bool {
        let s = CLLocationManager().authorizationStatus
        return s == .authorizedWhenInUse || s == .authorizedAlways
    }

    /// For each meeting at an address: the drive from here with Apple Maps (traffic included), and a
    /// "Leave by" notification ten minutes before it's time to go. Made again on every refresh, so it
    /// follows the traffic and a moved meeting. Only with location already allowed: never asked here.
    func scheduleCommute() async {
        let center = UNUserNotificationCenter.current()
        // Fetched first: offline, the ones already scheduled stay.
        let places = isPaired && !demo && notify.notifies("commute") && locationAllowed ? try? await api.placesToGo() : []
        guard let places else { return }
        let old = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix("commute-") }
        center.removePendingNotificationRequests(withIdentifiers: old)
        let settings = await center.notificationSettings()
        guard !places.isEmpty, settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional,
              let here = try? await LocationFetcher().current() else { return }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd'T'HH:mm"
        for p in places.prefix(4) {
            guard let start = f.date(from: String(p.start.prefix(16))), start > .now,
                  let lookup = MKGeocodingRequest(addressString: p.location),
                  let destination = try? await lookup.mapItems.first else { continue }
            let request = MKDirections.Request()
            request.source = MKMapItem(location: CLLocation(latitude: here.latitude, longitude: here.longitude), address: nil)
            request.destination = destination
            request.transportType = .automobile
            request.departureDate = max(.now, start.addingTimeInterval(-3600))
            guard let eta = try? await MKDirections(request: request).calculateETA() else { continue }
            let minutes = Int((eta.expectedTravelTime / 60).rounded(.up))
            // Too close to bother with a drive (a walk), or too far to be a commute.
            guard minutes >= 5, minutes <= 240 else { continue }
            let leave = start.addingTimeInterval(-eta.expectedTravelTime - 10 * 60)
            guard leave > .now.addingTimeInterval(60) else { continue }
            let content = UNMutableNotificationContent()
            content.title = "Leave by \(leave.formatted(date: .omitted, time: .shortened)) for \(p.title)"
            content.body = "About \(minutes) min by car to \(p.location), with traffic now. Tap for directions."
            content.sound = .default
            content.threadIdentifier = "commute"
            content.userInfo = ["maps": "maps://?daddr=\(p.location.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "")&dirflg=d"]
            let when = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: leave)
            try? await center.add(UNNotificationRequest(identifier: "commute-\(p.id)-\(p.start)", content: content, trigger: UNCalendarNotificationTrigger(dateMatching: when, repeats: false)))
        }
    }

    /// Turns Leave-By Alerts on (asking for location then, the moment it's needed) or off.
    func setCommute(_ on: Bool) async {
        if on, !locationAllowed {
            guard (try? await LocationFetcher().current()) != nil else { return }
        }
        var next = notify
        next.off = on ? next.off.filter { $0 != "commute" } : next.off + ["commute"]
        await setNotify(next)
        await scheduleCommute()
    }

    /// Fifteen minutes before each of today's meetings with others: who's coming, the last email, open
    /// promises. Tapping it opens the chat with a fuller prep offered. Made again on every refresh.
    func schedulePrep() async {
        let center = UNUserNotificationCenter.current()
        // Fetched first: offline, the ones already scheduled stay.
        let packs = isPaired && !demo && notify.notifies("prep") ? try? await api.prepPacks() : []
        guard let packs else { return }
        let old = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix("prep-") }
        center.removePendingNotificationRequests(withIdentifiers: old)
        guard isPaired, !packs.isEmpty else { return }
        let settings = await center.notificationSettings()
        guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else { return }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd'T'HH:mm"
        for p in packs {
            guard let start = f.date(from: String(p.start.prefix(16))) else { continue }
            let at = start.addingTimeInterval(-15 * 60)
            guard at > .now.addingTimeInterval(60) else { continue }
            let content = UNMutableNotificationContent()
            content.title = "In 15 minutes: \(p.title)"
            content.body = p.line.isEmpty ? "Tap for a quick prep." : p.line
            content.sound = .default
            content.threadIdentifier = "prep"
            content.userInfo = ["question": "\(p.title) starts in 15 minutes. Want a quick prep? Say yes and I\u{2019}ll go through who\u{2019}s coming, your last emails with them, and anything open."]
            let when = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: at)
            try? await center.add(UNNotificationRequest(identifier: "prep-\(p.id)-\(p.start)", content: content, trigger: UNCalendarNotificationTrigger(dateMatching: when, repeats: false)))
        }
    }

    func scheduleCheckins() async {
        guard isPaired, !demo, let plan = try? await api.checkins(), isPaired else { return }
        checkinsEnabled = plan.enabled
        UserDefaults.standard.set(plan.enabled, forKey: "vaani.checkins")
        let center = UNUserNotificationCenter.current()
        let old = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix("checkin-") }
        center.removePendingNotificationRequests(withIdentifiers: old)
        let settings = await center.notificationSettings()
        guard plan.enabled, notify.notifies("checkin"), settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else { return }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd'T'HH:mm"
        for m in plan.meetings {
            guard let end = f.date(from: m.end) else { continue }
            let at = end.addingTimeInterval(10 * 60)
            guard at > .now.addingTimeInterval(60) else { continue }
            let content = UNMutableNotificationContent()
            content.title = m.question
            content.body = m.body
            content.sound = .default
            content.threadIdentifier = "checkin"
            content.userInfo = ["question": Self.checkinQuestion(m.question, people: m.people, body: m.body)]
            let when = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: at)
            try? await center.add(UNNotificationRequest(identifier: "checkin-\(m.id)-\(m.end)", content: content, trigger: UNCalendarNotificationTrigger(dateMatching: when, repeats: false)))
        }
    }

    /// The question as the chat asks it: with who was there, so a follow-up email reaches them.
    static func checkinQuestion(_ question: String, people: [String], body: String) -> String {
        let with = people.isEmpty ? "" : " You met \(people.joined(separator: ", "))."
        return "\(question)\(with) \(body)"
    }

    func setCheckins(_ on: Bool) async {
        let before = checkinsEnabled
        checkinsEnabled = on
        do {
            try await api.setCheckins(on)
            if on, notificationsAllowed == .notDetermined { await allowNotifications() }
            await scheduleCheckins()
        } catch {
            checkinsEnabled = before
        }
    }

    // MARK: Places

    private static var storedPlaces: [SavedPlace] {
        get { UserDefaults.standard.data(forKey: "vaani.places").flatMap { try? JSONDecoder().decode([SavedPlace].self, from: $0) } ?? [] }
        set { UserDefaults.standard.set(try? JSONEncoder().encode(newValue), forKey: "vaani.places") }
    }

    /// Saves where you are now under a name ("Office"): asks for location (and notifications) the first time.
    func saveCurrentPlace(named name: String) async throws {
        let clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        let here = try await LocationFetcher().current()
        var all = places.filter { $0.key != SavedPlace.key(clean) }
        all.append(SavedPlace(name: String(clean.prefix(40)), latitude: here.latitude, longitude: here.longitude))
        places = all
        Self.storedPlaces = all
        if notificationsAllowed == .notDetermined { await allowNotifications() }
        try? await api.setPlaceNames(all.map(\.name))
        await syncPlaceReminders()
    }

    func removePlace(_ place: SavedPlace) async {
        places.removeAll { $0.key == place.key }
        Self.storedPlaces = places
        try? await api.setPlaceNames(places.map(\.name))
        await syncPlaceReminders()
    }

    /// The server's place reminders, armed here as location notifications for the places saved here
    /// (radius 150 m, once). Ones cancelled elsewhere are taken off; ones iOS has shown are marked done.
    func syncPlaceReminders() async {
        guard isPaired, !demo, let status = try? await api.places(), isPaired else { return }
        let center = UNUserNotificationCenter.current()
        let armedKey = "vaani.armedPlaceReminders"
        var armedHere = Set(UserDefaults.standard.stringArray(forKey: armedKey) ?? [])
        let pending = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix("place-") }
        // Shown since the last look (still in Notification Centre, or armed here and no longer waiting: iOS showed it): done.
        let delivered = await center.deliveredNotifications().map(\.request.identifier).filter { $0.hasPrefix("place-") }
        let fired = Set(delivered).union(armedHere.filter { !pending.contains($0) })
        for id in fired { try? await api.setPlaceReminder(String(id.dropFirst(6)), status: "done") }
        center.removeDeliveredNotifications(withIdentifiers: delivered)
        armedHere.subtract(fired)
        let active = Set(status.reminders.map { "place-\($0.id)" }).subtracting(fired)
        placeReminders = status.reminders.filter { !fired.contains("place-\($0.id)") }
        defer { UserDefaults.standard.set(Array(armedHere.intersection(active)), forKey: armedKey) }
        center.removePendingNotificationRequests(withIdentifiers: pending.filter { !active.contains($0) })
        // Location notifications need both permissions; without them the reminders wait.
        let location = CLLocationManager().authorizationStatus
        guard location == .authorizedWhenInUse || location == .authorizedAlways else { return }
        let settings = await center.notificationSettings()
        guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else { return }
        for r in placeReminders where !pending.contains("place-\(r.id)") || r.status == "waiting" {
            guard let place = places.first(where: { $0.key == r.key }) else { continue }
            let region = CLCircularRegion(center: CLLocationCoordinate2D(latitude: place.latitude, longitude: place.longitude), radius: 150, identifier: "place-\(r.id)")
            region.notifyOnEntry = r.on != "leave"
            region.notifyOnExit = r.on == "leave"
            let content = UNMutableNotificationContent()
            content.title = r.on == "leave" ? "Leaving \(place.name)" : "At \(place.name)"
            content.body = r.text
            content.sound = .default
            content.threadIdentifier = "place"
            do {
                try await center.add(UNNotificationRequest(identifier: "place-\(r.id)", content: content, trigger: UNLocationNotificationTrigger(region: region, repeats: false)))
                armedHere.insert("place-\(r.id)")
                if r.status == "waiting" { try? await api.setPlaceReminder(r.id, status: "armed") }
            } catch {
                continue
            }
        }
    }

    /// Unpaired: no reminders from that account stay armed here.
    private static func removeArmedPlaceReminders() async {
        let center = UNUserNotificationCenter.current()
        let ids = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix("place-") }
        center.removePendingNotificationRequests(withIdentifiers: ids)
    }

    // MARK: Evening wrap-up

    private static var storedWrapUp: WrapUpSettings {
        get { UserDefaults.standard.data(forKey: "vaani.wrapUp").flatMap { try? JSONDecoder().decode(WrapUpSettings.self, from: $0) } ?? WrapUpSettings(enabled: true, time: "21:00") }
        set { UserDefaults.standard.set(try? JSONEncoder().encode(newValue), forKey: "vaani.wrapUp") }
    }

    /// Sunday at 6 pm: "Plan your week?", opening the chat with the offer.
    func scheduleWeekNudge() async {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: ["plan-weekly"])
        guard isPaired, !demo, notify.notifies("plan") else { return }
        let settings = await center.notificationSettings()
        guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else { return }
        let content = UNMutableNotificationContent()
        content.title = "Plan your week?"
        content.body = "A minute on the week ahead: busy days, what's due, and time to get it done."
        content.sound = .default
        content.userInfo = ["question": "Shall we plan your week? Say yes and I'll go through it: busy days, what's due, and time to get it done."]
        try? await center.add(UNNotificationRequest(identifier: "plan-weekly", content: content, trigger: UNCalendarNotificationTrigger(dateMatching: DateComponents(hour: 18, minute: 0, weekday: 1), repeats: true)))
    }

    /// A notification every evening at the wrap-up time (scheduled on the phone, so it's on time); tapping it plays the wrap-up.
    func scheduleWrapUp() async {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: ["wrapup-daily"])
        guard isPaired, !demo, wrapUp.enabled, notify.notifies("wrapup") else { return }
        let settings = await center.notificationSettings()
        guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else { return }
        let parts = wrapUp.time.split(separator: ":").compactMap { Int($0) }
        guard parts.count == 2 else { return }
        let content = UNMutableNotificationContent()
        content.title = "Your evening wrap-up"
        content.body = "A minute on today and tomorrow. Tap to hear it."
        content.sound = .default
        content.threadIdentifier = "wrapup"
        let trigger = UNCalendarNotificationTrigger(dateMatching: DateComponents(hour: parts[0], minute: parts[1]), repeats: true)
        try? await center.add(UNNotificationRequest(identifier: "wrapup-daily", content: content, trigger: trigger))
    }

    func setWrapUp(_ new: WrapUpSettings) async {
        let before = wrapUp
        wrapUp = new
        do {
            wrapUp = try await api.setWrapUp(new)
            Self.storedWrapUp = wrapUp
            if wrapUp.enabled, notificationsAllowed == .notDetermined { await allowNotifications() }
            await scheduleWrapUp()
        } catch {
            wrapUp = before
        }
    }

    func loadNotify() async {
        guard isPaired, !demo else { return }
        if let n = try? await api.notifyPrefs(), isPaired { storeNotify(n) }
    }

    private func storeNotify(_ n: NotifyPrefs) {
        // The server's list of kinds is kept from the last read (a save answers without it).
        var n = n
        if n.kinds == nil { n.kinds = notify.kinds }
        notify = n
        UserDefaults.standard.set(try? JSONEncoder().encode(n), forKey: "vaani.notify")
    }

    /// Saves at once (back if the server says no), then schedules again what this iPhone posts itself.
    func setNotify(_ next: NotifyPrefs) async {
        let before = notify
        storeNotify(next)
        do { storeNotify(try await api.setNotifyPrefs(next)) } catch { storeNotify(before); return }
        await scheduleCheckins()
        await schedulePrep()
        await scheduleWrapUp()
        await scheduleWeekNudge()
        await scheduleTripReminders()
        if let r = try? await api.reminders(), isPaired { await scheduleReminders(r) }
    }

    func setMoneySummary(_ on: Bool) async {
        let before = moneySummary
        moneySummary = on
        do { try await api.setMoneySummary(on) } catch { moneySummary = before }
    }

    /// Plays today's wrap-up on the call screen (from its notification, or the button).
    func playWrapUp() {
        guard canStartCall else { return }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        call = CallPresentation(test: false, answered: true, callKit: false, callID: "wrap-\(f.string(from: .now))")
    }

    // MARK: The Today widget

    /// What's next and what's due, into the widgets' shared snapshot (also from background refresh).
    func refreshTodayWidget() async {
        guard isPaired, !demo, let g = try? await api.glance() else { return }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd'T'HH:mm"
        var snapshot = WidgetSnapshot.load()
        snapshot.glance = .init(nextTitle: g.next?.title, nextStart: g.next.flatMap { f.date(from: $0.start) }, nextPlace: g.next?.location, due: g.due, todos: g.todos, tripTitle: g.trip?.title, tripStart: g.trip.flatMap { f.date(from: $0.start) }, tripLine: g.trip?.line, at: .now)
        if snapshot.save() { WidgetCenter.shared.reloadAllTimelines() }
    }

    // MARK: Repeating reminders

    /// Each reminder at each of its times (on its days), repeating, with Done and Snooze. Made again on
    /// every refresh, so a cancelled or changed one follows. iOS keeps 64 waiting in all: these take at most 40.
    func scheduleReminders(_ reminders: [RepeatingReminder]) async {
        let center = UNUserNotificationCenter.current()
        let old = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix("rem-") }
        center.removePendingNotificationRequests(withIdentifiers: old)
        let settings = await center.notificationSettings()
        guard notify.notifies("reminder"), settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else { return }
        var count = 0
        for r in reminders {
            for t in r.times {
                let p = t.split(separator: ":").compactMap { Int($0) }
                guard p.count == 2 else { continue }
                // iOS weekdays are 1 (Sunday) to 7.
                for day in r.days.isEmpty ? [nil] : r.days.map({ Optional($0 + 1) }) {
                    guard count < 40 else { return }
                    let content = UNMutableNotificationContent()
                    content.title = "Reminder"
                    content.body = r.text
                    content.sound = .default
                    content.categoryIdentifier = NotificationRouter.reminderCategory
                    content.threadIdentifier = "reminder"
                    var when = DateComponents(hour: p[0], minute: p[1])
                    when.weekday = day
                    try? await center.add(UNNotificationRequest(identifier: "rem-\(r.id)-\(t)-\(day ?? 0)", content: content, trigger: UNCalendarNotificationTrigger(dateMatching: when, repeats: true)))
                    count += 1
                }
            }
        }
    }

    // MARK: Trips

    /// A reminder before each trip leaves, scheduled on the phone so it's on time (the server's own is for browsers).
    func scheduleTripReminders() async {
        let center = UNUserNotificationCenter.current()
        let old = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix("trip-") }
        center.removePendingNotificationRequests(withIdentifiers: old)
        let settings = await center.notificationSettings()
        guard notify.notifies("travel"), settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else { return }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd'T'HH:mm"
        for t in trips {
            guard let at = f.date(from: t.remindAt), at > .now.addingTimeInterval(60) else { continue }
            let content = UNMutableNotificationContent()
            content.title = t.kind == "flight" ? "Time to leave for the airport" : t.kind == "train" ? "Your train is coming up" : "\(t.title) soon"
            content.body = [t.line, t.take].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ")
            content.sound = .default
            content.threadIdentifier = "travel"
            if let pnr = t.reference, !pnr.isEmpty {
                content.categoryIdentifier = NotificationRouter.tripCategory
                content.userInfo = ["pnr": pnr]
            }
            let when = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: at)
            try? await center.add(UNNotificationRequest(identifier: "trip-\(t.id)", content: content, trigger: UNCalendarNotificationTrigger(dateMatching: when, repeats: false)))
        }
    }

    // MARK: Lists

    /// Ticks it off: gone at once, back if the server says no. Offline, it stays ticked and goes when
    /// the phone is back online.
    func tickOff(_ item: UserList.Item) async {
        let before = lists
        lists = lists.map { UserList(list: $0.list, label: $0.label, items: $0.items.filter { $0.id != item.id }) }
        do { lists = try await api.tickOff(item.id) } catch VaaniAPI.Failure.offline { queue(.tick(item.id)) } catch { lists = before }
        saveTodayCache()
    }

    // MARK: Offline

    /// Today's lists, promises, birthdays, trips and updates as last seen, kept on the phone.
    private struct TodayCache: Codable {
        var promises: [PromiseItem]
        var birthdays: [BirthdayItem]
        var lists: [UserList]
        var trips: [Trip]
        var notices: [Notice]
        var savedAt: Date
    }

    /// A tick or a "done" made offline, sent once the phone is back online.
    enum PendingOp: Codable, Equatable {
        case tick(String)
        case settle(String, String)
    }

    private(set) var pendingOps: [PendingOp] = (UserDefaults.standard.data(forKey: "vaani.pendingOps")).flatMap { try? JSONDecoder().decode([PendingOp].self, from: $0) } ?? []
    /// When Today was last fetched from Vaani (shown when offline).
    private(set) var todaySavedAt: Date?

    private static var todayCacheURL: URL {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appending(path: "today-cache.json")
    }

    private func restoreTodayCache() {
        guard let data = try? Data(contentsOf: Self.todayCacheURL), let c = try? JSONDecoder().decode(TodayCache.self, from: data) else { return }
        promises = c.promises
        birthdays = c.birthdays
        lists = c.lists
        trips = c.trips
        notices = c.notices
        todaySavedAt = c.savedAt
    }

    func saveTodayCache() {
        guard isPaired, !demo else { return }
        let c = TodayCache(promises: promises, birthdays: birthdays, lists: lists, trips: trips, notices: notices, savedAt: todaySavedAt ?? .now)
        if let data = try? JSONEncoder().encode(c) { try? data.write(to: Self.todayCacheURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]) }
    }

    private func queue(_ op: PendingOp) {
        pendingOps.append(op)
        UserDefaults.standard.set(try? JSONEncoder().encode(pendingOps), forKey: "vaani.pendingOps")
    }

    /// What was ticked or marked done offline, sent now. Still offline: kept for next time. Turned away
    /// (already gone on the server): dropped.
    func flushPending() async {
        guard isPaired, !demo, !pendingOps.isEmpty else { return }
        var left: [PendingOp] = []
        var offline = false
        for op in pendingOps {
            if offline { left.append(op); continue }
            do {
                switch op {
                case .tick(let id): _ = try await api.tickOff(id)
                case .settle(let id, let status): _ = try await api.setPromise(id, status: status)
                }
            } catch VaaniAPI.Failure.offline {
                offline = true
                left.append(op)
            } catch {}
        }
        pendingOps = left
        UserDefaults.standard.set(try? JSONEncoder().encode(left), forKey: "vaani.pendingOps")
    }

    /// "Offline: showing Today as of 9:40 AM." when there's a saved copy.
    var offlineNote: String? {
        guard let at = todaySavedAt else { return nil }
        return "Offline: showing Today as of \(at.formatted(date: Calendar.current.isDateInToday(at) ? .omitted : .abbreviated, time: .shortened)). Ticks you make are kept and sync when you\u{2019}re back."
    }

    // MARK: Promises

    func loadPromises() async {
        guard isPaired, !demo, let all = try? await api.promises(), isPaired else { return }
        promises = all.filter(\.isOpen)
    }

    /// Marks it done (or dropped): gone from Today at once, back if the server says no.
    func settle(_ promise: PromiseItem, as status: String) async {
        let before = promises
        promises.removeAll { $0.id == promise.id }
        do { _ = try await api.setPromise(promise.id, status: status) } catch VaaniAPI.Failure.offline { queue(.settle(promise.id, status)) } catch { promises = before }
        saveTodayCache()
    }

    // MARK: Notices

    /// Notices on Today: the last few days, minus the ones you cleared.
    var shownNotices: [Notice] { notices.filter { !dismissedNotices.contains($0.id) }.prefix(5).map { $0 } }

    /// Fetches what Vaani told you since the last look. New ones become notifications when the app isn't
    /// on screen (iOS woke it in the background); on screen, Today shows them.
    func loadNotices() async {
        guard isPaired, !demo else { return }
        notificationsAllowed = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
        guard let fresh = try? await api.notices(since: nil), isPaired else { return }
        let seenKey = "vaani.noticesSeenAt"
        let seen = UserDefaults.standard.object(forKey: seenKey) as? Date
        notices = fresh
        let newest = fresh.compactMap(\.date).max()
        // The first fetch after pairing (or an update) only remembers where it is: no burst of old news.
        guard let seen else {
            UserDefaults.standard.set(newest ?? .now, forKey: seenKey)
            return
        }
        let new = fresh.filter { ($0.date ?? .distantPast) > seen && !dismissedNotices.contains($0.id) && $0.silent != true && $0.kind != "checkin" && $0.kind != "wrapup" && $0.kind != "reminder" && $0.kind != "plan" && !($0.kind == "travel" && $0.id.hasSuffix(":remind")) }
        if let newest, newest > seen { UserDefaults.standard.set(newest, forKey: seenKey) }
        guard !new.isEmpty, notificationsAllowed == .authorized || notificationsAllowed == .provisional,
              UIApplication.shared.applicationState != .active else { return }
        for n in new.prefix(4) {
            let content = UNMutableNotificationContent()
            content.title = n.title
            content.body = n.body
            content.sound = .default
            content.threadIdentifier = n.kind
            // Buttons that do what the notice offers, right from the notification.
            if NotificationRouter.whatsAppURL(n.url) != nil {
                content.categoryIdentifier = n.kind == "birthday" ? NotificationRouter.wishCategory : NotificationRouter.helloCategory
                content.userInfo = ["url": n.url ?? ""]
            } else if n.kind == "reply", let proposal = NotificationRouter.proposalID(in: n.url) {
                content.categoryIdentifier = NotificationRouter.followUpCategory
                content.userInfo = ["proposal": proposal]
            }
            try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: n.id, content: content, trigger: nil))
        }
    }

    /// Today's card: asks once, from a button the user tapped.
    /// Whether iOS lets Vaani notify (it can change in the Settings app at any time).
    func refreshNotificationStatus() async {
        notificationsAllowed = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
    }

    func allowNotifications() async {
        _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])
        notificationsAllowed = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
    }

    func dismiss(_ notice: Notice) {
        dismissedNotices.insert(notice.id)
        // Only ones still on the server matter: the list stays small.
        let live = Set(notices.map(\.id))
        UserDefaults.standard.set(Array(dismissedNotices.filter { live.contains($0) }), forKey: "vaani.dismissedNotices")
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
        } catch VaaniAPI.Failure.offline {
            syncMessage = offlineNote ?? VaaniAPI.Failure.offline.localizedDescription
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

    /// Nothing else is using the call screen or the audio: no call on screen, and no system call.
    var canStartCall: Bool { isPaired && call == nil && CallManager.shared.activeCall == nil }

    func startCall(test: Bool) {
        // A second tap (or the widget, or Siri) while a call is on doesn't replace it.
        guard canStartCall else { return }
        call = CallPresentation(test: test, answered: false)
    }

    /// A saved briefing, played again from the history.
    func replay(_ saved: SavedCall) {
        guard canStartCall else { return }
        call = CallPresentation(test: false, answered: true, replay: saved.briefing)
    }

    // MARK: Calls she makes

    /// The calls she's making and the people she may call. Quiet when it fails: the card just keeps what it had.
    func loadVoice() async {
        guard isPaired, !demo else { return }
        let api = self.api
        async let status = Self.attempt { try await api.voiceStatus() }
        async let people = Self.attempt { try await api.phoneContacts() }
        let (s, p) = await (status, people)
        guard isPaired else { return }
        switch s {
        case .success(let status):
            voice = status
            voiceProblem = nil
            for call in status.calls where call.isLive { watch(call: call.id) }
        case .failure(let error):
            // Keep what was shown; say why only when there's nothing to show.
            voiceProblem = error.localizedDescription
        }
        if case .success(let people) = p { contacts = people }
    }

    /// Follows one call every few seconds until it's over, then shows the outcome and,
    /// when she wants to ask something about it, rings on screen if nothing else is.
    func watch(call id: String) {
        guard watching[id] == nil, !demo else { return }
        watching[id] = Task { [weak self] in
            defer { self?.watching[id] = nil }
            var finished: OutboundCall?
            let began = Date()
            var failures = 0
            // A talk link nobody has opened yet changes slowly: checked every 15 s until they open it, then every 3 s.
            var waitingToOpen = false
            while !Task.isCancelled {
                guard let self, self.isPaired else { return }
                do {
                    let call = try await self.api.outboundCall(id)
                    failures = 0
                    waitingToOpen = call.via == "link" && call.openedAt == nil
                    self.replace(call)
                    if !call.isLive {
                        finished = call
                        break
                    }
                } catch VaaniAPI.Failure.notPaired {
                    return
                } catch {
                    // Gone (deleted, expired) or the server keeps failing: stop; the next refresh picks it up again.
                    failures += 1
                    if failures >= 10 { return }
                }
                // A talk link can stay open for a day: after half an hour, check less often, and stop after a day.
                let age = Date().timeIntervalSince(began)
                if age > 24 * 3600 { return }
                // Only while the app is open: in the background the next refresh catches up.
                try? await Task.sleep(for: .seconds(age > 1800 ? 30 : waitingToOpen ? 15 : failures > 0 ? 6 : 3))
            }
            guard let self, let finished, !Task.isCancelled else { return }
            await self.loadVoice()
            if let callback = finished.followUp?.callbackId, self.canStartCall, !CallSession.talking, UIApplication.shared.applicationState == .active {
                self.call = CallPresentation(test: false, answered: true, callKit: false, callID: callback)
            }
        }
    }

    private nonisolated static func attempt<T: Sendable>(_ work: @Sendable () async throws -> T) async -> Result<T, any Error> {
        do { return .success(try await work()) } catch { return .failure(error) }
    }

    private func replace(_ call: OutboundCall) {
        guard var v = voice else { return }
        if let i = v.calls.firstIndex(where: { $0.id == call.id }) { v.calls[i] = call } else { v.calls.insert(call, at: 0) }
        voice = v
    }

    func add(contacts people: [(name: String, phone: String, email: String?)]) async throws -> [String] {
        let out = try await api.addContacts(people)
        // Saved either way: if the fresh list doesn't come back, the ones just added are shown.
        if let fresh = try? await api.phoneContacts() {
            contacts = fresh
        } else {
            contacts += out.added.filter { added in !contacts.contains { $0.id == added.id } }
        }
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

    /// Asks iOS to wake Vaani in the background: just before the next call to download the briefing, and
    /// meanwhile every half hour or so for news ("Yagnik replied"). iOS decides exactly when.
    func scheduleBriefingDownload() {
        guard isPaired, !demo else { return }
        let call = settings.enabled ? settings.nextRing()?.addingTimeInterval(-9 * 60) : nil
        let news = Date.now.addingTimeInterval(30 * 60)
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: Self.prefetchTask)
        let request = BGAppRefreshTaskRequest(identifier: Self.prefetchTask)
        request.earliestBeginDate = min(call ?? news, news)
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
        // The Today widget's part is kept (it's refreshed on its own), unless unpaired.
        if snapshot.paired { snapshot.glance = WidgetSnapshot.load().glance }
        snapshot.enabled = s.enabled && snapshot.paired
        // The next few calls, so the widget moves on to the next one by itself after each rings.
        var rings: [Date] = []
        while s.enabled, rings.count < 8, let next = s.nextRing(after: rings.last ?? .now) { rings.append(next) }
        snapshot.nextCall = rings.first
        snapshot.upcoming = rings
        snapshot.ringStyle = s.ringStyle
        let today = CallSettings.dayKey(.now)
        if let b = BriefingStore.shared.calls.first(where: \.isTodaysBriefing)?.briefing {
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

/// One fix of where the phone is, asking for "While Using" permission the first time.
@MainActor
final class LocationFetcher: NSObject, CLLocationManagerDelegate {
    enum Failure: LocalizedError {
        case denied, unavailable
        var errorDescription: String? {
            switch self {
            case .denied: "Vaani needs your location to save a place. Allow it in Settings › Vaani › Location."
            case .unavailable: "Couldn't find where you are. Try again in a moment."
            }
        }
    }

    private let manager = CLLocationManager()
    private var waiting: CheckedContinuation<CLLocationCoordinate2D, any Error>?
    private var asked = false

    func current() async throws -> CLLocationCoordinate2D {
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
        return try await withCheckedThrowingContinuation { continuation in
            waiting = continuation
            switch manager.authorizationStatus {
            case .notDetermined:
                asked = true
                manager.requestWhenInUseAuthorization()
            case .denied, .restricted: finish(.failure(Failure.denied))
            default: manager.requestLocation()
            }
        }
    }

    private func finish(_ result: Result<CLLocationCoordinate2D, any Error>) {
        guard let w = waiting else { return }
        waiting = nil
        w.resume(with: result)
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        MainActor.assumeIsolated {
            guard self.asked, status != .notDetermined else { return }
            if status == .denied || status == .restricted { self.finish(.failure(Failure.denied)) } else { self.manager.requestLocation() }
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        let coordinate = locations.last?.coordinate
        MainActor.assumeIsolated { coordinate.map { self.finish(.success($0)) } ?? self.finish(.failure(Failure.unavailable)) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: any Error) {
        MainActor.assumeIsolated { self.finish(.failure(Failure.unavailable)) }
    }
}

/// Notifications Vaani shows on the phone: shown even while the app is open, and a tapped
/// "How did it go?" opens the chat with the question asked.
final class NotificationRouter: NSObject, UNUserNotificationCenterDelegate {
    static let shared = NotificationRouter()
    /// A tap that came before the screens were listening (the app opened from it): picked up once it's active.
    static var pendingWrapUp = false
    static let reminderCategory = "VAANI_REMINDER"
    static let wishCategory = "VAANI_WISH"
    static let helloCategory = "VAANI_HELLO"
    static let followUpCategory = "VAANI_FOLLOWUP"
    static let tripCategory = "VAANI_TRIP"

    /// The buttons on Vaani's notifications: Done and Snooze on a reminder, Send Wish on a birthday,
    /// Say Hi on a stay-in-touch nudge, Send and Not Now on a follow-up, Copy PNR on a trip.
    static func registerCategories() {
        let done = UNNotificationAction(identifier: "DONE", title: "Done")
        let snooze = UNNotificationAction(identifier: "SNOOZE", title: "Snooze 10 Minutes")
        let wish = UNNotificationAction(identifier: "OPEN_WHATSAPP", title: "Send Wish", options: [.foreground], icon: UNNotificationActionIcon(systemImageName: "gift"))
        let hello = UNNotificationAction(identifier: "OPEN_WHATSAPP", title: "Say Hi", options: [.foreground], icon: UNNotificationActionIcon(systemImageName: "hand.wave"))
        // Sending email in someone's name: only with the iPhone unlocked.
        let approve = UNNotificationAction(identifier: "APPROVE", title: "Send Follow-Up", options: [.authenticationRequired], icon: UNNotificationActionIcon(systemImageName: "paperplane"))
        let notNow = UNNotificationAction(identifier: "NOT_NOW", title: "Not Now")
        let pnr = UNNotificationAction(identifier: "COPY_PNR", title: "Copy PNR", options: [.foreground], icon: UNNotificationActionIcon(systemImageName: "doc.on.doc"))
        UNUserNotificationCenter.current().setNotificationCategories([
            UNNotificationCategory(identifier: reminderCategory, actions: [done, snooze], intentIdentifiers: []),
            UNNotificationCategory(identifier: wishCategory, actions: [wish], intentIdentifiers: []),
            UNNotificationCategory(identifier: helloCategory, actions: [hello], intentIdentifiers: []),
            UNNotificationCategory(identifier: followUpCategory, actions: [approve, notNow], intentIdentifiers: []),
            UNNotificationCategory(identifier: tripCategory, actions: [pnr], intentIdentifiers: []),
        ])
    }

    /// A follow-up's proposal, from its notice link ("/chat?review=1&proposal=pr_…").
    nonisolated static func proposalID(in url: String?) -> String? {
        guard let url, let items = URLComponents(string: url)?.queryItems, let id = items.first(where: { $0.name == "proposal" })?.value,
              id.range(of: #"^[A-Za-z0-9_-]{4,64}$"#, options: .regularExpression) != nil else { return nil }
        return id
    }

    /// Only a WhatsApp link opens from a notification (never anything else a notice might carry).
    nonisolated static func whatsAppURL(_ s: String?) -> URL? {
        guard let s, s.hasPrefix("https://wa.me/"), let url = URL(string: s) else { return nil }
        return url
    }
    static var pendingCheckin: String?

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .sound, .list]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let id = response.notification.request.identifier
        // Snooze: the same reminder again in ten minutes (Done just clears it).
        if response.actionIdentifier == "SNOOZE" {
            let content = response.notification.request.content
            let again = UNMutableNotificationContent()
            again.title = content.title
            again.body = content.body
            again.sound = .default
            again.categoryIdentifier = content.categoryIdentifier
            try? await center.add(UNNotificationRequest(identifier: "snooze-\(UUID().uuidString)", content: again, trigger: UNTimeIntervalNotificationTrigger(timeInterval: 600, repeats: false)))
            return
        }
        if response.actionIdentifier == "DONE" || response.actionIdentifier == "NOT_NOW" { return }
        let info = response.notification.request.content.userInfo
        // A wish or a hello: WhatsApp opens with it ready (the button, or a tap on the notification).
        if let url = Self.whatsAppURL(info["url"] as? String), response.actionIdentifier == "OPEN_WHATSAPP" || response.actionIdentifier == UNNotificationDefaultActionIdentifier {
            await MainActor.run { UIApplication.shared.open(url) }
            return
        }
        // "Leave by 9:10": directions in Maps.
        if let maps = info["maps"] as? String, maps.hasPrefix("maps://"), let url = URL(string: maps) {
            await MainActor.run { UIApplication.shared.open(url) }
            return
        }
        if response.actionIdentifier == "COPY_PNR", let pnr = info["pnr"] as? String {
            await MainActor.run { UIPasteboard.general.string = pnr }
            return
        }
        if response.actionIdentifier == "APPROVE", let proposal = info["proposal"] as? String {
            let api = await MainActor.run { VaaniAPI.paired }
            let sent = (try? await api?.decide(proposalID: proposal, approve: true)) != nil
            let note = UNMutableNotificationContent()
            note.title = sent ? "Follow-up sent" : "Couldn\u{2019}t send the follow-up"
            note.body = sent ? response.notification.request.content.title : "Open Vaani to try again."
            note.threadIdentifier = "reply"
            try? await center.add(UNNotificationRequest(identifier: "approved-\(proposal)", content: note, trigger: nil))
            return
        }
        if id == "wrapup-daily" {
            await MainActor.run {
                Self.pendingWrapUp = true
                NotificationCenter.default.post(name: .vaaniWrapUp, object: nil)
            }
            return
        }
        guard id.hasPrefix("checkin-") || id.hasPrefix("prep-") || id == "plan-weekly", let question = response.notification.request.content.userInfo["question"] as? String else { return }
        await MainActor.run {
            Self.pendingCheckin = question
            NotificationCenter.default.post(name: .vaaniCheckin, object: question)
        }
    }
}
