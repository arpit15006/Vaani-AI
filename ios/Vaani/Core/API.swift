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

    private func request<T: Decodable>(_ method: String, _ path: String, query: [URLQueryItem] = [], body: (any Encodable)? = nil) async throws -> T {
        var components = URLComponents(url: server.appending(path: path), resolvingAgainstBaseURL: false)!
        if !query.isEmpty { components.queryItems = query }
        var req = URLRequest(url: components.url!)
        req.httpMethod = method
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
        struct Body: Encodable { let enabled: Bool; let time: String; let days: [Int]; let timeZone: String }
        return try await request("PUT", "api/call/settings", body: Body(enabled: settings.enabled, time: settings.time, days: settings.days, timeZone: TimeZone.current.identifier))
    }

    /// Today's briefing: prepared before the call, or made on the spot. `test` makes a fresh one.
    func briefing(test: Bool = false) async throws -> Briefing {
        var query = [URLQueryItem(name: "tz", value: TimeZone.current.identifier)]
        if test { query.append(URLQueryItem(name: "test", value: "1")) }
        return try await request("GET", "api/call/briefing", query: query)
    }

    func markAnswered(_ id: String) async {
        struct Body: Encodable { let id: String }
        struct Ok: Decodable {}
        _ = try? await request("POST", "api/call/answered", body: Body(id: id)) as Ok
    }
}
