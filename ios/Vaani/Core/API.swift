import Foundation
import UIKit

nonisolated extension Notification.Name {
    /// A request was turned away with 401: this iPhone's key was revoked.
    static let vaaniUnpaired = Notification.Name("vaaniUnpaired")
    /// A "How did it go?" notification was tapped: the chat asks it (object: the question).
    static let vaaniCheckin = Notification.Name("vaaniCheckin")
    /// The evening wrap-up notification was tapped: it plays on the call screen.
    static let vaaniWrapUp = Notification.Name("vaaniWrapUp")
}

/// Talks to the same backend as the website, with the paired device token.
struct VaaniAPI: Sendable {
    static let defaultServer = URL(string: "https://vaani-ai-pi.vercel.app")!

    enum Failure: LocalizedError, Equatable {
        case notPaired
        case server(String)
        case offline

        var errorDescription: String? {
            switch self {
            case .notPaired: "This iPhone isn't paired any more. Pair it again from Vaani on the web."
            case .server(let message): message
            case .offline: "Couldn't reach Vaani. Check your connection and try again."
            }
        }
    }

    var server: URL
    var token: String?

    private static let decoder = JSONDecoder()
    private static let session: URLSession = {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 45
        config.waitsForConnectivity = false
        return URLSession(configuration: config)
    }()

    private func request<T: Decodable>(_ method: String, _ path: String, query: [URLQueryItem] = [], body: (any Encodable)? = nil, timeout: TimeInterval? = nil) async throws -> T {
        var components = URLComponents(url: server.appending(path: path), resolvingAgainstBaseURL: false)!
        if !query.isEmpty { components.queryItems = query }
        var req = URLRequest(url: components.url!)
        req.httpMethod = method
        if let timeout { req.timeoutInterval = timeout }
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONEncoder().encode(body)
        }
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await Self.session.data(for: req)
        } catch {
            throw Failure.offline
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            if status == 401, let token {
                Self.revoked(token)
                throw Failure.notPaired
            }
            let message = (try? Self.decoder.decode(ServerError.self, from: data))?.error ?? "Something went wrong (\(status))."
            throw Failure.server(message)
        }
        return try Self.decoder.decode(T.self, from: data)
    }

    /// The server no longer knows this key (unpaired on the web, or expired): the app goes back to pairing.
    /// The key is passed along, so a late answer to an old key never unpairs a newer pairing.
    private static func revoked(_ token: String) {
        Task { @MainActor in NotificationCenter.default.post(name: .vaaniUnpaired, object: nil, userInfo: ["token": token]) }
    }

    func pair(code: String) async throws -> PairResult {
        struct Body: Encodable { let code: String; let name: String }
        return try await request("POST", "api/device/pair", body: Body(code: code, name: UIDevice.current.name))
    }

    func settings() async throws -> CallSettings {
        try await request("GET", "api/call/settings")
    }

    func save(_ settings: CallSettings) async throws -> CallSettings {
        struct Body: Encodable {
            let enabled: Bool; let time: String; let days: [Int]; let timeZone: String; let ring: String; let perDay: [String: String]; let overrides: [String: String]; let voice: String?

            // `voice` goes as null when it's the iPhone's own voice: left out, the server would keep
            // preparing the call's audio in the realistic voice chosen before.
            func encode(to encoder: any Encoder) throws {
                var c = encoder.container(keyedBy: Keys.self)
                try c.encode(enabled, forKey: .enabled)
                try c.encode(time, forKey: .time)
                try c.encode(days, forKey: .days)
                try c.encode(timeZone, forKey: .timeZone)
                try c.encode(ring, forKey: .ring)
                try c.encode(perDay, forKey: .perDay)
                try c.encode(overrides, forKey: .overrides)
                try c.encode(voice, forKey: .voice)
            }

            enum Keys: String, CodingKey { case enabled, time, days, timeZone, ring, perDay, overrides, voice }
        }
        return try await request("PUT", "api/call/settings", body: Body(enabled: settings.enabled, time: settings.time, days: settings.days, timeZone: TimeZone.current.identifier, ring: settings.ringStyle, perDay: settings.perDay ?? [:], overrides: settings.overrides ?? [:], voice: VoiceCatalog.realisticID))
    }

    /// Something said on the call ("reply to Priya that..."). Changes come back as drafts to approve.
    func ask(_ text: String, callID: String?) async throws -> AskResult {
        struct Body: Encodable { let text: String; let id: String?; let timeZone: String }
        return try await request("POST", "api/call/ask", body: Body(text: text, id: callID, timeZone: TimeZone.current.identifier))
    }

    /// "Call me back in 10 minutes": the server prepares a fresh briefing for then.
    func snooze(from callID: String?, minutes: Int) async throws -> SnoozeResult {
        struct Body: Encodable { let from: String; let minutes: Int }
        return try await request("POST", "api/call/snooze", body: Body(from: callID ?? "today", minutes: minutes))
    }

    /// Smart wake: the next call and whether to suggest an earlier one.
    func plan() async throws -> CallPlan? {
        try await request("GET", "api/call/plan")
    }

    func decide(_ proposal: Proposal, approve: Bool) async throws -> Proposal {
        try await decide(proposalID: proposal.id, approve: approve)
    }

    func decide(proposalID: String, approve: Bool) async throws -> Proposal {
        struct Empty: Encodable {}
        return try await request("POST", "api/proposals/\(proposalID)/\(approve ? "approve" : "reject")", body: Empty())
    }

    /// Today's briefing: prepared before the call, or made on the spot. `test` makes a fresh one.
    /// `date` is the call it's for (a date, or "test" to replay a prepared test briefing).
    func briefing(test: Bool = false, date: String? = nil, timeout: TimeInterval? = nil) async throws -> Briefing {
        var query = [URLQueryItem(name: "tz", value: TimeZone.current.identifier)]
        if test { query.append(URLQueryItem(name: "test", value: "1")) }
        if let date, date != "today" { query.append(URLQueryItem(name: "date", value: date)) }
        return try await request("GET", "api/call/briefing", query: query, timeout: timeout)
    }

    func registerVoip(token: String, env: String) async {
        struct Body: Encodable { let token: String; let env: String }
        struct Ok: Decodable {}
        _ = try? await request("POST", "api/device/voip", body: Body(token: token, env: env)) as Ok
    }

    /// "Test call" in Call mode: the server prepares a briefing and rings this phone through Apple.
    func ringTest() async throws {
        struct Body: Encodable { let timeZone: String }
        struct Ok: Decodable {}
        _ = try await request("POST", "api/call/ring", body: Body(timeZone: TimeZone.current.identifier)) as Ok
    }

    /// One turn of the live conversation: her answer, streamed as it forms.
    /// `mode`: "call" (the morning call), "talk" (the Talk tab, by voice) or "chat" (typed).
    func agent(_ text: String, history: [AgentTurn], callID: String?, pending: PendingConfirm?, mode: String = "call") -> AsyncThrowingStream<AgentEvent, any Error> {
        struct Pending: Encodable { let ids: [String]; let summary: String }
        struct Body: Encodable { let text: String; let history: [AgentTurn]; let id: String?; let timeZone: String; let pending: Pending?; let mode: String }
        struct Line: Decodable { let type: String; let text: String?; let label: String?; let ids: [String]?; let summary: String?; let warning: String?; let url: String? }
        let body = Body(text: text, history: history, id: callID, timeZone: TimeZone.current.identifier, pending: pending.map { Pending(ids: $0.ids, summary: $0.summary) }, mode: mode)
        var req = URLRequest(url: server.appending(path: "api/call/agent"))
        req.httpMethod = "POST"
        req.timeoutInterval = 30
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let token { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        req.httpBody = try? JSONEncoder().encode(body)
        let request = req
        let paired = token
        return AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    let (bytes, response) = try await Self.session.bytes(for: request)
                    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                    guard status == 200 else {
                        var data = Data()
                        for try await byte in bytes { data.append(byte) }
                        if status == 401, let paired {
                            Self.revoked(paired)
                            throw Failure.notPaired
                        }
                        throw Failure.server((try? Self.decoder.decode(ServerError.self, from: data))?.error ?? "Something went wrong (\(status)).")
                    }
                    for try await raw in bytes.lines {
                        guard let line = try? Self.decoder.decode(Line.self, from: Data(raw.utf8)) else { continue }
                        switch line.type {
                        case "say": if let t = line.text { continuation.yield(.say(t)) }
                        case "working": if let l = line.label { continuation.yield(.working(l)) }
                        case "confirm": continuation.yield(.confirm(PendingConfirm(ids: line.ids ?? [], summary: line.summary ?? "", warning: line.warning)))
                        case "link": if let u = line.url, u.hasPrefix("https://wa.me/") { continuation.yield(.link(url: u, label: line.label ?? "Send on WhatsApp")) }
                        case "done": continuation.yield(.done)
                        default: break
                        }
                    }
                    continuation.finish()
                } catch is CancellationError {
                    continuation.finish()
                } catch let failure as Failure {
                    continuation.finish(throwing: failure)
                } catch {
                    continuation.finish(throwing: (error as? URLError)?.code == .cancelled ? CancellationError() : Failure.offline)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    /// The spoken yes or no to changes she read back. Returns what she says next.
    func confirm(_ pending: PendingConfirm, approve: Bool) async throws -> ConfirmResult {
        struct Confirm: Encodable { let ids: [String]; let approve: Bool }
        struct Body: Encodable { let confirm: Confirm }
        return try await request("POST", "api/call/agent", body: Body(confirm: Confirm(ids: pending.ids, approve: approve)), timeout: 30)
    }

        /// A sentence in the realistic voice (ElevenLabs, through the server). Throws when it can't be used right now.
    func tts(_ text: String, voice: String?, purpose: String) async throws -> CloudClip {
        struct Body: Encodable { let text: String; let voice: String?; let purpose: String }
        struct Out: Decodable { let audio: String; let words: [CloudClip.Word] }
        let out: Out = try await request("POST", "api/tts", body: Body(text: text, voice: voice, purpose: purpose), timeout: 8)
        guard let data = Data(base64Encoded: out.audio) else { throw Failure.server("The realistic voice sent something unreadable.") }
        return CloudClip(audio: data, words: out.words)
    }

    /// Whether the realistic voice is available to this account, its voices, and the credits left.
    func ttsStatus() async throws -> RealisticStatus {
        try await request("GET", "api/tts", timeout: 12)
    }

    // MARK: People she reaches (calls and talk links)

    /// Whether she can phone people for this account, the minutes left this month, and the recent calls.
    func voiceStatus() async throws -> VoiceStatus {
        try await request("GET", "api/voice/calls", timeout: 15)
    }

    /// One call, fresh: the server checks the line when asked while it's queued or calling.
    func outboundCall(_ id: String) async throws -> OutboundCall {
        try await request("GET", "api/voice/calls/\(id)", timeout: 15)
    }

    /// What Vaani told you lately on her own, newest first (`since`: only newer ones).
    func notices(since: Date?) async throws -> [Notice] {
        let query = since.map { [URLQueryItem(name: "since", value: ISO8601DateFormatter().string(from: $0))] } ?? []
        let out: Notices = try await request("GET", "api/notices", query: query, timeout: 15)
        return out.notices
    }

    /// The place names this iPhone saved, and the reminders waiting for a place.
    func places() async throws -> PlacesStatus {
        try await request("GET", "api/places", timeout: 15)
    }

    /// Tells the server the names of the places saved here (never where they are).
    func setPlaceNames(_ names: [String]) async throws {
        struct Body: Encodable { let names: [String] }
        struct Out: Decodable {}
        _ = try await request("POST", "api/places", body: Body(names: names), timeout: 15) as Out
    }

    /// A place reminder armed here, shown, or cancelled.
    func setPlaceReminder(_ id: String, status: String) async throws {
        struct Body: Encodable { let id: String; let status: String }
        struct Out: Decodable {}
        _ = try await request("POST", "api/places", body: Body(id: id, status: status), timeout: 15) as Out
    }

    // MARK: Meeting recordings

    func startRecording(title: String) async throws -> MeetingRecording {
        struct Body: Encodable { let title: String }
        return try await request("POST", "api/recordings", body: Body(title: title), timeout: 15)
    }

    /// One two-minute piece (m4a), transcribed by the server as it arrives.
    func uploadPiece(recording id: String, n: Int, audio: Data) async throws {
        let boundary = "vaani-\(UUID().uuidString)"
        var body = Data()
        func field(_ name: String, _ value: String) {
            body.append("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n".data(using: .utf8)!)
        }
        field("n", String(n))
        body.append("--\(boundary)\r\nContent-Disposition: form-data; name=\"audio\"; filename=\"piece.m4a\"\r\nContent-Type: audio/mp4\r\n\r\n".data(using: .utf8)!)
        body.append(audio)
        body.append("\r\n--\(boundary)--\r\n".data(using: .utf8)!)
        var req = URLRequest(url: server.appending(path: "api/recordings/\(id)"))
        req.httpMethod = "POST"
        req.timeoutInterval = 60
        req.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        if let token { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        let (data, response) = try await Self.session.upload(for: req, from: body)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else { throw Failure.server((try? Self.decoder.decode(ServerError.self, from: data))?.error ?? "A piece couldn't be sent (\(status)).") }
    }

    func finishRecording(_ id: String) async throws -> MeetingRecording {
        try await request("POST", "api/recordings/\(id)/finish", timeout: 20)
    }

    func recording(_ id: String) async throws -> MeetingRecording {
        try await request("GET", "api/recordings/\(id)", timeout: 15)
    }

    /// Which updates notify you (the web's Notifications settings).
    func notifyPrefs() async throws -> NotifyPrefs {
        try await request("GET", "api/notify", timeout: 15)
    }

    func setNotifyPrefs(_ prefs: NotifyPrefs) async throws -> NotifyPrefs {
        struct Body: Encodable {
            let off: [String]
            let quiet: NotifyPrefs.Quiet?
            let digest: Bool
            func encode(to encoder: any Encoder) throws {
                enum K: String, CodingKey { case off, quiet, digest }
                var c = encoder.container(keyedBy: K.self)
                try c.encode(off, forKey: .off)
                // null (not missing) turns quiet hours off.
                try c.encode(quiet, forKey: .quiet)
                try c.encode(digest, forKey: .digest)
            }
        }
        return try await request("POST", "api/notify", body: Body(off: prefs.off, quiet: prefs.quiet, digest: prefs.digest), timeout: 15)
    }

    /// Topics for a headline each on the morning call.
    func newsTopics() async throws -> [String] {
        struct Out: Decodable { let topics: [String] }
        return (try await request("GET", "api/news", timeout: 15) as Out).topics
    }

    func setNewsTopics(_ topics: [String]) async throws -> [String] {
        struct Body: Encodable { let topics: [String] }
        struct Out: Decodable { let topics: [String] }
        return (try await request("POST", "api/news", body: Body(topics: topics), timeout: 15) as Out).topics
    }

    /// Repeating reminders, to schedule here.
    func reminders() async throws -> [RepeatingReminder] {
        let out: ReminderList = try await request("GET", "api/reminders", timeout: 15)
        return out.reminders
    }

    /// What's next and what's due, in a sentence and as data.
    func glance() async throws -> Glance {
        try await request("GET", "api/glance", timeout: 15)
    }

    /// Adds to a list ("shopping", "to-do"...).
    func addToList(_ text: String, list: String) async throws {
        struct Body: Encodable { let list: String; let text: String }
        struct Out: Decodable {}
        _ = try await request("POST", "api/lists", body: Body(list: list, text: text), timeout: 15) as Out
    }

    /// The paired API, for Siri (which runs without the app's screens): nil when not paired.
    static var paired: VaaniAPI? {
        guard let token = Keychain.read("token") else { return nil }
        let server = Keychain.read("server").flatMap(URL.init(string:)) ?? defaultServer
        return VaaniAPI(server: server, token: token)
    }

    /// Trains, flights and shows coming up (from your email).
    func trips() async throws -> [Trip] {
        let out: TripList = try await request("GET", "api/trips", timeout: 15)
        return out.trips
    }

    /// The weekly spending summary (off unless turned on).
    func moneySummary() async throws -> Bool {
        struct Out: Decodable { let enabled: Bool }
        return (try await request("GET", "api/money", timeout: 15) as Out).enabled
    }

    func setMoneySummary(_ on: Bool) async throws {
        struct Body: Encodable { let enabled: Bool }
        struct Out: Decodable {}
        _ = try await request("POST", "api/money", body: Body(enabled: on), timeout: 15) as Out
    }

    /// The evening wrap-up: on or off, and when ("21:00").
    func wrapUp() async throws -> WrapUpSettings {
        try await request("GET", "api/wrapup", timeout: 15)
    }

    func setWrapUp(_ s: WrapUpSettings) async throws -> WrapUpSettings {
        try await request("POST", "api/wrapup", body: s, timeout: 15)
    }

    /// Your lists and what's still on them.
    func lists() async throws -> [UserList] {
        let out: UserLists = try await request("GET", "api/lists", timeout: 15)
        return out.lists
    }

    /// Ticks an item off a list.
    func tickOff(_ id: String) async throws -> [UserList] {
        struct Body: Encodable { let id: String; let done = true }
        let out: UserLists = try await request("POST", "api/lists", body: Body(id: id), timeout: 15)
        return out.lists
    }

    /// Birthdays in the next week, each with a wish ready.
    func birthdays() async throws -> [BirthdayItem] {
        let out: BirthdayList = try await request("GET", "api/birthdays", timeout: 15)
        return out.birthdays
    }

    /// After-meeting check-ins: on or off, and today's meetings with others still to end.
    /// The next meetings at a real address (the phone works out when to leave).
    func placesToGo() async throws -> [PlaceToGo] {
        struct Out: Decodable { let places: [PlaceToGo] }
        return (try await request("GET", "api/commute", timeout: 15) as Out).places
    }

    /// A prep pack for each of today's meetings still to come.
    func prepPacks() async throws -> [PrepPack] {
        struct Out: Decodable { let packs: [PrepPack] }
        return (try await request("GET", "api/prep", timeout: 20) as Out).packs
    }

    func checkins() async throws -> CheckinPlan {
        try await request("GET", "api/checkins", timeout: 15)
    }

    func setCheckins(_ enabled: Bool) async throws {
        struct Body: Encodable { let enabled: Bool }
        struct Out: Decodable {}
        _ = try await request("POST", "api/checkins", body: Body(enabled: enabled), timeout: 15) as Out
    }

    /// Who promised what: open ones first (soonest due), then the latest done.
    func promises() async throws -> [PromiseItem] {
        let out: PromiseList = try await request("GET", "api/promises", timeout: 15)
        return out.promises
    }

    /// Done, dropped, or open again.
    func setPromise(_ id: String, status: String) async throws -> PromiseItem {
        struct Body: Encodable { let id: String; let status: String }
        return try await request("POST", "api/promises", body: Body(id: id, status: status), timeout: 15)
    }

    /// Calls off reaching them again later.
    func cancelCheckBack(_ id: String) async throws -> OutboundCall {
        struct Body: Encodable { let action = "cancel_check_back" }
        return try await request("POST", "api/voice/calls/\(id)", body: Body(), timeout: 15)
    }

    /// The people she may call.
    func phoneContacts() async throws -> [PhoneContact] {
        let out: PhoneContacts = try await request("GET", "api/voice/contacts", timeout: 15)
        return out.contacts
    }

    /// Adds people (from the Contacts picker, or typed). Ones the server can't take come back as `problems`.
    func addContacts(_ people: [(name: String, phone: String, email: String?)]) async throws -> (added: [PhoneContact], problems: [String]) {
        struct Item: Encodable { let name: String; let phone: String; let email: String?; let source: String }
        struct Body: Encodable { let contacts: [Item] }
        let out: ContactsAdded = try await request("POST", "api/voice/contacts", body: Body(contacts: people.map { Item(name: $0.name, phone: $0.phone, email: $0.email, source: "iphone") }), timeout: 20)
        return (out.contacts, out.problems)
    }

    func removeContact(id: String) async throws {
        struct Out: Decodable { let removed: Bool }
        _ = try await request("DELETE", "api/voice/contacts", query: [URLQueryItem(name: "id", value: id)], timeout: 15) as Out
    }

        /// Unpairs this phone on the server too, so it stops getting calls for that account.
    func revokeSelf() async {
        struct Ok: Decodable {}
        _ = try? await request("DELETE", "api/device/me", timeout: 8) as Ok
    }

    /// The call was picked up, or turned down (`declined`: no missed-call nudge for it).
    func markAnswered(_ id: String, declined: Bool = false) async {
        struct Body: Encodable { let id: String; let declined: Bool? }
        struct Ok: Decodable {}
        _ = try? await request("POST", "api/call/answered", body: Body(id: id, declined: declined ? true : nil)) as Ok
    }
}
