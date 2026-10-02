import Foundation

/// A briefing kept on the phone: downloaded ahead of the call (so it starts
/// instantly on weak Wi-Fi, or with none), and afterwards the call's history.
nonisolated struct SavedCall: Codable, Identifiable, Equatable, Sendable {
    var briefing: Briefing
    var savedAt: Date
    /// When it was heard on a call (nil: downloaded, not played yet).
    var heardAt: Date?
    var length: BriefingLength?
    /// The sections that were read, in order (their ids).
    var heard: [String]?
    var duration: TimeInterval?
    var drafts: [Proposal]?
    /// "Call me back in 10 minutes."
    var snoozedTo: String?
    /// What was said back on the call, and her answers.
    var exchanges: [Exchange]?

    struct Exchange: Codable, Equatable, Sendable {
        let said: String
        let reply: String
    }

    var id: String { briefing.id }

    /// Today's morning briefing (or its call-back): not a test, and not a call-back about someone she reached.
    var isTodaysBriefing: Bool {
        briefing.date == CallSettings.dayKey(.now) && briefing.id != "test" && briefing.callback == nil
    }

    /// Everything she said on the call, in order, for reading back.
    var transcript: [(title: String, text: String)] {
        let length = self.length ?? .standard
        let ids = heard ?? briefing.sections.map(\.id)
        return ids.compactMap { id in briefing.sections.first { $0.id == id }.map { ($0.title, $0.text(for: $0.id == "hello" || $0.id == "close" ? .standard : length)) } }
    }

    var date: Date {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd'T'HH:mm"
        return f.date(from: briefing.callAt) ?? savedAt
    }
}

@MainActor
@Observable
final class BriefingStore {
    static let shared = BriefingStore()

    private(set) var calls: [SavedCall] = []
    private(set) var bytes: Int64 = 0

    private let folder: URL = {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let url = base.appending(path: "Briefings", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }()

    private init() {
        reload()
    }

    private func file(_ id: String) -> URL {
        folder.appending(path: id.replacingOccurrences(of: "[^A-Za-z0-9~_-]", with: "_", options: .regularExpression) + ".json")
    }

    func reload() {
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.fileSizeKey])) ?? []
        let decoder = JSONDecoder()
        calls = files.compactMap { url in
            (try? Data(contentsOf: url)).flatMap { try? decoder.decode(SavedCall.self, from: $0) }
        }
        .sorted { $0.date > $1.date }
        bytes = files.reduce(0) { $0 + Int64((try? $1.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0) }
    }

    private func write(_ call: SavedCall) {
        guard let data = try? JSONEncoder().encode(call) else { return }
        try? data.write(to: file(call.id), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        reload()
        AppState.publishWidget()
    }

    /// Keeps a briefing for later: ahead of the call, or when it's fetched to play.
    func keep(_ briefing: Briefing) {
        var call = calls.first { $0.id == briefing.id } ?? SavedCall(briefing: briefing, savedAt: .now)
        call.briefing = briefing
        call.savedAt = .now
        write(call)
    }

    /// After a call: what was heard, for how long, and what was drafted.
    /// Heard again ("Play now" on the same briefing): the fuller listen is the one kept (a test call is always new).
    func record(_ briefing: Briefing, length: BriefingLength, heard: [String], duration: TimeInterval, drafts: [Proposal], exchanges: [SavedCall.Exchange], snoozedTo: String?) {
        var call = calls.first { $0.id == briefing.id } ?? SavedCall(briefing: briefing, savedAt: .now)
        call.briefing = briefing
        if call.heardAt == nil || call.id == "test" || duration >= (call.duration ?? 0) {
            call.heardAt = .now
            call.length = length
            call.heard = heard
            call.duration = duration
            call.snoozedTo = snoozedTo
        }
        call.drafts = Self.merge(call.drafts, drafts)
        call.exchanges = (call.exchanges ?? []) + exchanges
        write(call)
    }

    /// Drafts approved, discarded or added after the call was saved.
    func saveDrafts(_ drafts: [Proposal], for id: String) {
        guard var call = calls.first(where: { $0.id == id }) else { return }
        call.drafts = Self.merge(call.drafts, drafts)
        write(call)
    }

    /// The call-back couldn't be set after all.
    func clearCallBack(for id: String) {
        guard var call = calls.first(where: { $0.id == id }), call.snoozedTo != nil else { return }
        call.snoozedTo = nil
        write(call)
    }

    /// The saved drafts, with newer copies (by id) replacing older ones.
    private static func merge(_ old: [Proposal]?, _ new: [Proposal]) -> [Proposal]? {
        guard !new.isEmpty else { return old }
        var out = old ?? []
        for d in new {
            if let i = out.firstIndex(where: { $0.id == d.id }) { out[i] = d } else { out.append(d) }
        }
        return out
    }

    /// A briefing to fall back on when the network doesn't answer: the call's own, or today's.
    func offline(for callID: String?, test: Bool) -> Briefing? {
        if let callID, let exact = calls.first(where: { $0.id == callID }) { return exact.briefing }
        if test { return calls.first { $0.id == "test" }?.briefing }
        return calls.first { $0.isTodaysBriefing }?.briefing
    }

    /// Today's briefing is on the phone already.
    var hasToday: Bool { calls.contains { $0.isTodaysBriefing } }

    func delete(_ id: String) {
        try? FileManager.default.removeItem(at: file(id))
        reload()
        AppState.publishWidget()
    }

    func deleteAll() {
        for call in calls { try? FileManager.default.removeItem(at: file(call.id)) }
        reload()
        AppState.publishWidget()
    }

    /// Old downloads nobody listened to, and history past two months, go on their own.
    func prune() {
        let cutoff = Date.now.addingTimeInterval(-60 * 24 * 3600)
        for call in calls where call.savedAt < cutoff || (call.heardAt == nil && call.savedAt < .now.addingTimeInterval(-3 * 24 * 3600)) {
            try? FileManager.default.removeItem(at: file(call.id))
        }
        reload()
    }
}
