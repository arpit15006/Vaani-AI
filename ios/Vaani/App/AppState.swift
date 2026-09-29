import Foundation
import SwiftUI
import UserNotifications

/// Opening the call screen: from the alarm's Answer, Siri, "Test call" or "Play now".
struct CallPresentation: Identifiable, Equatable {
    let id = UUID()
    let test: Bool
    /// Straight to speaking (answered from the alarm), or ring on screen first.
    let answered: Bool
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
    let scheduler = AlarmScheduler()
    let signatureExpiry: Date? = ProvisioningProfile.expiry
    /// Screenshots and previews: sample data, no network.
    let demo = ProcessInfo.processInfo.arguments.contains("-demo")

    var isPaired: Bool { token != nil }
    var api: VaaniAPI { VaaniAPI(server: server, token: token) }
    var firstName: String { ownerName.split(separator: " ").first.map(String.init) ?? ownerName }

    init() {
        if demo {
            token = "demo"
            ownerName = "Arpit Patel"
            settings = CallSettings(enabled: true, time: "06:00", days: [1, 2, 3, 4, 5], timeZone: TimeZone.current.identifier, next: nil)
            if let screen = UserDefaults.standard.string(forKey: "screen"), screen == "onboarding" { token = nil }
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
    }

    func unpair() {
        Keychain.delete("token")
        token = nil
        scheduler.cancelAll()
        settings = .default
        Self.cachedSettings = nil
    }

    /// vaani://pair?code=123456&server=https://... (the QR code on the web).
    func handle(_ url: URL) async -> String? {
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
            if remote.time != settings.time || remote.days != settings.days || remote.enabled != settings.enabled {
                settings = remote
                Self.cachedSettings = remote
                // Never pop a permission prompt from a background sync: the permission card asks when the user taps it.
                if scheduler.authorization == .authorized || !remote.enabled { try? await scheduler.apply(remote) }
            } else {
                settings.next = remote.next
            }
            syncMessage = nil
        } catch VaaniAPI.Failure.notPaired {
            unpair()
        } catch {
            syncMessage = error.localizedDescription
        }
    }

    /// Schedules the alarm first (the part that must work offline), then tells the server.
    func update(_ new: CallSettings) async {
        let old = settings
        settings = new
        do {
            try await scheduler.apply(new)
        } catch {
            settings = CallSettings(enabled: false, time: new.time, days: new.days, timeZone: new.timeZone, next: nil)
            syncMessage = error.localizedDescription
            return
        }
        Self.cachedSettings = new
        guard !demo else { return }
        do {
            let saved = try await api.save(new)
            settings.next = saved.next
            syncMessage = nil
        } catch VaaniAPI.Failure.notPaired {
            unpair()
        } catch {
            // The alarm still rings; the server catches up on the next refresh.
            syncMessage = "Saved on this iPhone. Vaani will sync it when you're back online."
            if old.enabled && !new.enabled { syncMessage = nil }
        }
        if new.enabled { await scheduleRenewalReminder() }
    }

    /// The permission card's button: ask the first time, then schedule what's already set.
    func allowRinging() async {
        if await scheduler.requestAuthorization() {
            try? await scheduler.apply(settings)
            syncMessage = nil
        }
    }

    // MARK: The call

    func takeCallRequest() {
        guard let request = CallRequest.take() else { return }
        call = CallPresentation(test: request.test, answered: true)
    }

    func startCall(test: Bool) {
        call = CallPresentation(test: test, answered: false)
    }

    // MARK: The 7-day signature (free Apple account)

    /// A reminder the evening before the app's signature runs out, so a morning call is never lost to it.
    func scheduleRenewalReminder() async {
        guard let expiry = signatureExpiry else { return }
        let center = UNUserNotificationCenter.current()
        guard (try? await center.requestAuthorization(options: [.alert, .sound])) == true else { return }
        let dayBefore = Calendar.current.date(byAdding: .day, value: -1, to: expiry) ?? expiry
        var at = Calendar.current.dateComponents([.year, .month, .day], from: dayBefore)
        at.hour = 20
        let content = UNMutableNotificationContent()
        content.title = "Vaani needs a quick re-install"
        content.body = "Plug your iPhone into your Mac and run Vaani from Xcode tonight, or tomorrow's call won't ring."
        center.removePendingNotificationRequests(withIdentifiers: ["vaani.renew"])
        try? await center.add(UNNotificationRequest(identifier: "vaani.renew", content: content, trigger: UNCalendarNotificationTrigger(dateMatching: at, repeats: false)))
    }

    private static var cachedSettings: CallSettings? {
        get { UserDefaults.standard.data(forKey: "vaani.settings").flatMap { try? JSONDecoder().decode(CallSettings.self, from: $0) } }
        set { UserDefaults.standard.set(newValue.flatMap { try? JSONEncoder().encode($0) }, forKey: "vaani.settings") }
    }
}

/// Reads when this build's signature expires (free Apple accounts: seven days after installing from Xcode).
enum ProvisioningProfile {
    static let expiry: Date? = {
        guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
              let data = try? Data(contentsOf: url),
              let text = String(data: data, encoding: .isoLatin1),
              let start = text.range(of: "<?xml"),
              let end = text.range(of: "</plist>")
        else { return nil }
        let plist = Data(text[start.lowerBound..<end.upperBound].utf8)
        let dict = try? PropertyListSerialization.propertyList(from: plist, format: nil) as? [String: Any]
        return dict?["ExpirationDate"] as? Date
    }()
}
