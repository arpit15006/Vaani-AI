import Foundation
import UIKit

/// The typed conversation with Vaani (Talk › Tap to chat), like chat on the web:
/// her answer streams in as it forms, look-ups show what she's doing, and a
/// change she proposes waits for Approve or Cancel. Saying something else while
/// one waits withdraws it (the server is told, as on the call).
///
/// Kept on this iPhone (the last 100 messages); the last 12 turns go with each
/// request so she keeps the thread.
@MainActor
@Observable
final class ChatSession {
    struct Message: Codable, Identifiable, Equatable {
        enum Role: String, Codable { case user, vaani, note }

        var id = UUID()
        var role: Role
        var text: String
        var at = Date()
        /// A change she read back, waiting for Approve or Cancel (or decided).
        var change: Change?
        /// What came of an approval, e.g. a WhatsApp message ready to send.
        var proposals: [Proposal]?
        /// A note that failed: what to send again on Retry.
        var retry: String?
        /// Messages she got ready on WhatsApp (a list, a wish), for you to send.
        var links: [ReadyLink]?
    }

    struct ReadyLink: Codable, Equatable, Hashable {
        let url: String
        let label: String
    }

    struct Change: Codable, Equatable {
        enum State: String, Codable { case waiting, working, approved, cancelled, withdrawn }
        let ids: [String]
        let summary: String
        let warning: String?
        var state: State = .waiting

        var pending: PendingConfirm { PendingConfirm(ids: ids, summary: summary, warning: warning) }
    }

    private(set) var messages: [Message] = []
    /// "Checking your calendar." while a look-up runs.
    private(set) var working: String?
    /// A request is on its way or streaming.
    private(set) var busy = false

    private let api: VaaniAPI?
    private let demo: Bool
    private var request: Task<Void, Never>?

    init(api: VaaniAPI?, demo: Bool) {
        self.api = api
        self.demo = demo
        messages = demo ? [] : Self.load()
        #if DEBUG
        // Screenshots: "-demo -tab talk -screen chat-sample".
        if demo, UserDefaults.standard.string(forKey: "screen") == "chat-sample" { messages = Self.sample }
        #endif
    }

    /// She asks something first ("How did the design review go?"): the next message answers it, and the
    /// server reads the question in the history it's sent.
    func ask(_ question: String) {
        guard !question.isEmpty, messages.last?.text != question else { return }
        messages.append(Message(role: .vaani, text: question))
        save()
    }

    /// Her answer is on its way and can be stopped (not an Approve or Cancel being carried out).
    var canStop: Bool { request != nil }

    /// Stops her answer where it is: what she said so far stays, the rest isn't asked for.
    func stop() {
        request?.cancel()
    }

    /// The change waiting for an answer, if any.
    var waitingChange: Change? {
        messages.last(where: { $0.change != nil })?.change.flatMap { $0.state == .waiting ? $0 : nil }
    }

    // MARK: Sending

    func send(_ raw: String) {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !busy else { return }
        messages.append(Message(role: .user, text: text))
        run(text)
    }

    /// Sends the message a failed note was about, again.
    func retry(_ note: Message) {
        guard let text = note.retry, !busy else { return }
        messages.removeAll { $0.id == note.id }
        run(text)
    }

    /// Clears the conversation (and the copy on the phone).
    func reset() {
        request?.cancel()
        request = nil
        busy = false
        working = nil
        messages = []
        save()
    }

    private func run(_ text: String) {
        busy = true
        working = nil
        // Something else instead of an answer to the waiting change: the server withdraws it.
        var pending: PendingConfirm?
        if let i = messages.lastIndex(where: { $0.change?.state == .waiting }) {
            pending = messages[i].change?.pending
            messages[i].change?.state = .withdrawn
        }
        let history = turns(before: text)
        save()
        request = Task {
            defer {
                busy = false
                working = nil
                request = nil
                save()
            }
            if demo {
                try? await Task.sleep(for: .seconds(0.8))
                guard !Task.isCancelled else { return }
                messages.append(Message(role: .vaani, text: "Chat works on an iPhone paired with your Vaani account and online. Pair this iPhone from Vaani on the web, and I can look things up, draft replies and change your calendar from here."))
                return
            }
            guard let api else {
                messages.append(Message(role: .note, text: "This iPhone isn't paired. Pair it from Vaani on the web to chat."))
                return
            }
            let reply = Message(role: .vaani, text: "")
            messages.append(reply)
            do {
                for try await event in api.agent(text, history: history, callID: nil, pending: pending, mode: "chat") {
                    guard !Task.isCancelled else { break }
                    switch event {
                    case .say(let line):
                        working = nil
                        update(reply.id) { $0.text = $0.text.isEmpty ? line : $0.text + " " + line }
                    case .working(let label):
                        working = label
                    case .confirm(let p):
                        working = nil
                        update(reply.id) { $0.change = Change(ids: p.ids, summary: p.summary, warning: p.warning) }
                    case .link(let url, let label):
                        update(reply.id) { $0.links = ($0.links ?? []) + [ReadyLink(url: url, label: label)] }
                    case .done:
                        break
                    }
                }
            } catch is CancellationError {
            } catch {
                // Cut off part-way through her answer: no Retry (it would ask twice).
                let partial = messages.first(where: { $0.id == reply.id })?.text.isEmpty == false
                messages.append(Message(role: .note, text: Self.describe(error, action: "answer"), retry: partial ? nil : text))
            }
            // Nothing came back (or it failed before a word): no empty bubble.
            if let m = messages.first(where: { $0.id == reply.id }), m.text.isEmpty, m.change == nil, m.links == nil {
                messages.removeAll { $0.id == reply.id }
            }
        }
    }

    /// Approve or Cancel on a change she read back.
    func decide(_ message: Message, approve: Bool) {
        guard let change = message.change, change.state == .waiting, !busy else { return }
        if demo {
            update(message.id) { $0.change?.state = approve ? .approved : .cancelled }
            messages.append(Message(role: .vaani, text: approve ? "Done." : "Okay, I won't."))
            save()
            return
        }
        guard let api else { return }
        busy = true
        update(message.id) { $0.change?.state = .working }
        Task {
            defer {
                busy = false
                save()
            }
            do {
                let r = try await api.confirm(change.pending, approve: approve)
                update(message.id) { $0.change?.state = approve ? .approved : .cancelled }
                let sendable = r.proposals.filter { $0.whatsapp != nil }
                messages.append(Message(role: .vaani, text: r.say, proposals: sendable.isEmpty ? nil : sendable))
                // WhatsApp can't be sent for you: it opens with her message filled in, ready to send.
                if approve, let link = sendable.first?.whatsapp.flatMap(URL.init(string:)) { await UIApplication.shared.open(link) }
            } catch {
                // Still waiting: Approve or Cancel can be tapped again.
                update(message.id) { $0.change?.state = .waiting }
                messages.append(Message(role: .note, text: Self.describe(error, action: "do that")))
            }
        }
    }

    // MARK: Helpers

    private func update(_ id: UUID, _ change: (inout Message) -> Void) {
        guard let i = messages.firstIndex(where: { $0.id == id }) else { return }
        change(&messages[i])
    }

    /// The error, in a line for the chat.
    private static func describe(_ error: any Error, action: String) -> String {
        switch error as? VaaniAPI.Failure {
        case .offline?: return "You're offline, so Vaani couldn't \(action). Check your connection."
        case .notPaired?: return VaaniAPI.Failure.notPaired.localizedDescription
        case .server(let message)?:
            if message.contains("429") || message.lowercased().contains("too many") || message.lowercased().contains("rate limit") {
                return "Vaani is getting a lot of requests right now. Try again in a minute."
            }
            return OutboundCall.plainSentence(message) ?? "Something went wrong, so Vaani couldn't \(action)."
        case nil: return "Something went wrong, so Vaani couldn't \(action)."
        }
    }

    /// The conversation so far (before `text`), as the server keeps the thread: the last 12 turns.
    private func turns(before text: String) -> [AgentTurn] {
        var out: [AgentTurn] = []
        for m in messages.dropLast() where !m.text.isEmpty {
            switch m.role {
            case .user: out.append(AgentTurn(role: "user", text: m.text))
            case .vaani: out.append(AgentTurn(role: "assistant", text: m.text))
            case .note: continue
            }
        }
        return Array(out.suffix(12))
    }

    // MARK: Kept on the phone

    private static let limit = 100

    private static var file: URL {
        URL.applicationSupportDirectory.appending(path: "chat.json")
    }

    private static func load() -> [Message] {
        guard let data = try? Data(contentsOf: file), var saved = try? JSONDecoder().decode([Message].self, from: data) else { return [] }
        // Closed mid-answer: a change left "working" can be answered again.
        for i in saved.indices where saved[i].change?.state == .working { saved[i].change?.state = .waiting }
        return saved
    }

    private func save() {
        guard !demo else { return }
        let kept = messages.filter { !($0.role == .vaani && $0.text.isEmpty && $0.change == nil) }.suffix(Self.limit)
        Self.write(Array(kept))
    }

    private static func write(_ messages: [Message]) {
        let url = file
        if messages.isEmpty {
            try? FileManager.default.removeItem(at: url)
            return
        }
        guard let data = try? JSONEncoder().encode(messages) else { return }
        try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: url, options: [.atomic, .completeFileProtectionUnlessOpen])
    }

    #if DEBUG
    private static var sample: [Message] {
        let now = Date()
        return [
            Message(role: .user, text: "What's on my calendar today?", at: now.addingTimeInterval(-3 * 3600)),
            Message(role: .vaani, text: "You have **three things** today:\n\n- 10:00 AM Design sync with Priya\n- 1:30 PM Lunch with Rohan\n- 4:00 PM Interview prep\n\nYour afternoon is free after 5.", at: now.addingTimeInterval(-3 * 3600 + 20)),
            Message(role: .user, text: "Move the interview prep to 5 PM and tell Priya I'll send the deck by noon", at: now.addingTimeInterval(-60)),
            Message(role: .vaani, text: "Here's what I'll do. Approve and it's done.", at: now.addingTimeInterval(-50), change: Change(ids: ["a"], summary: "Move “Interview prep” to 5:00 PM today", warning: nil)),
            Message(role: .vaani, text: "Done. Priya's message is ready on WhatsApp: *“I'll send the deck by noon.”* See [the agenda](https://example.com).", at: now.addingTimeInterval(-40), proposals: [Proposal(id: "p", tool: "talk_link", summary: "Message Priya", warning: nil, status: "approved", draft: nil, whatsapp: "https://wa.me/?text=Hi")]),
            Message(role: .note, text: "You're offline, so Vaani couldn't answer. Check your connection.", at: now.addingTimeInterval(-10), retry: "Any important emails?"),
        ]
    }
    #endif

    /// Unpairing: the conversation goes with the account.
    static func deleteSaved() {
        try? FileManager.default.removeItem(at: file)
    }
}
