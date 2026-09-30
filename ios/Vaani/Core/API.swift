import Foundation
import UIKit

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
            if status == 401, token != nil { throw Failure.notPaired }
            let message = (try? Self.decoder.decode(ServerError.self, from: data))?.error ?? "Something went wrong (\(status))."
            throw Failure.server(message)
        }
        return try Self.decoder.decode(T.self, from: data)
    }

    func pair(code: String) async throws -> PairResult {
        struct Body: Encodable { let code: String; let name: String }
        return try await request("POST", "api/device/pair", body: Body(code: code, name: UIDevice.current.name))
    }

    func settings() async throws -> CallSettings {
        try await request("GET", "api/call/settings")
    }

    func save(_ settings: CallSettings) async throws -> CallSettings {
        struct Body: Encodable { let enabled: Bool; let time: String; let days: [Int]; let timeZone: String; let ring: String; let perDay: [String: String]; let overrides: [String: String] }
        return try await request("PUT", "api/call/settings", body: Body(enabled: settings.enabled, time: settings.time, days: settings.days, timeZone: TimeZone.current.identifier, ring: settings.ringStyle, perDay: settings.perDay ?? [:], overrides: settings.overrides ?? [:]))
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
        struct Empty: Encodable {}
        return try await request("POST", "api/proposals/\(proposal.id)/\(approve ? "approve" : "reject")", body: Empty())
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

    /// The call was picked up, or turned down (`declined`: no missed-call nudge for it).
    /// A sentence in the realistic voice (ElevenLabs, through the server). Throws when it can't be used right now.
    func tts(_ text: String, voice: String?, purpose: String) async throws -> CloudClip {
        struct Body: Encodable { let text: String; let voice: String?; let purpose: String }
        struct Out: Decodable { let audio: String; let words: [CloudClip.Word] }
        let out: Out = try await request("POST", "api/tts", body: Body(text: text, voice: voice, purpose: purpose), timeout: 12)
        guard let data = Data(base64Encoded: out.audio) else { throw Failure.server("The realistic voice sent something unreadable.") }
        return CloudClip(audio: data, words: out.words)
    }

    /// Whether the realistic voice is available to this account, its voices, and the credits left.
    func ttsStatus() async throws -> RealisticStatus {
        try await request("GET", "api/tts", timeout: 12)
    }

        /// Unpairs this phone on the server too, so it stops getting calls for that account.
    func revokeSelf() async {
        struct Ok: Decodable {}
        _ = try? await request("DELETE", "api/device/me", timeout: 8) as Ok
    }

        func markAnswered(_ id: String, declined: Bool = false) async {
        struct Body: Encodable { let id: String; let declined: Bool? }
        struct Ok: Decodable {}
        _ = try? await request("POST", "api/call/answered", body: Body(id: id, declined: declined ? true : nil)) as Ok
    }
}
