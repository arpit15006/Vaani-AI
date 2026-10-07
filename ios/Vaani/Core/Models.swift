import Foundation

/// The prepared morning call, as served by GET /api/call/briefing.
nonisolated struct Briefing: Codable, Equatable, Sendable {
    struct Section: Codable, Equatable, Identifiable, Sendable {
        let id: String
        let title: String
        let text: String
        /// The quick version: a sentence or two.
        var quick: String? = nil
        /// What the detailed version adds after `text`.
        var more: String? = nil

        func text(for length: BriefingLength) -> String {
            switch length {
            case .quick: quick ?? text
            case .standard: text
            case .detailed: [text, more].compactMap { $0 }.joined(separator: " ")
            }
        }
    }

    /// Things to do after the call.
    struct FollowUps: Codable, Equatable, Sendable {
        struct Email: Codable, Equatable, Identifiable, Sendable {
            let id: String
            let from: String
            let subject: String
            let category: String
            var url: String? = nil
        }

        struct Event: Codable, Equatable, Identifiable, Sendable {
            let id: String
            let title: String
            let at: String
            let start: String
            var joinUrl: String? = nil
            var url: String? = nil
        }

        var emails: [Email] = []
        var events: [Event] = []
    }

    struct Attention: Codable, Equatable, Hashable, Sendable {
        let kind: String
        let title: String
        let detail: String

        var symbol: String {
            switch kind {
            case "clash": "exclamationmark.2"
            case "meeting_email": "envelope.badge"
            case "urgent": "bolt.fill"
            case "soon": "clock.fill"
            case "back_to_back": "arrow.left.and.right"
            case "approval": "checkmark.seal"
            case "phishing": "exclamationmark.shield.fill"
            case "reply": "arrowshape.turn.up.left.fill"
            case "promise": "hand.raised.fill"
            case "birthday": "gift.fill"
            case "travel": "tram.fill"
            default: "sparkle"
            }
        }
    }

    struct Stats: Codable, Equatable, Sendable {
        let events: Int
        let unread: Int
        let urgent: Int
        let waiting: Int
    }

    struct Owner: Codable, Equatable, Sendable {
        let name: String
    }

    /// Ringing back after a call she made for you: what she says about it, and the question
    /// she asks if the contact wanted something (a new time) that needs your yes.
    struct Callback: Codable, Equatable, Sendable {
        let callId: String
        let say: String
        var question: String? = nil
        var proposalIds: [String] = []
    }

    let id: String
    let date: String
    let callAt: String
    let by: String
    let owner: Owner
    /// "One update since I prepared this: ..." when the calendar changed after preparation.
    let update: String?
    let sections: [Section]
    let attention: [Attention]
    let stats: Stats
    var followUps: FollowUps? = nil
    /// Set when this call reports on a call she made (id "cb-…"); nil on a morning briefing.
    var callback: Callback? = nil

    /// What to say, in order, with the late update spoken right after the greeting.
    var spokenSections: [Section] {
        guard let update, let first = sections.first else { return sections }
        return [first, Section(id: "update", title: "Update", text: update)] + sections.dropFirst()
    }
}

nonisolated struct CallSettings: Codable, Equatable, Sendable {
    var enabled: Bool
    /// "HH:mm".
    var time: String
    /// 0 = Sunday.
    var days: [Int]
    var timeZone: String?
    var next: String?
    /// "alarm" (AlarmKit, rings on Silent) or "call" (a real call, via Apple push).
    var ring: String?

    /// A different "HH:mm" on some days, keyed by day ("6" = Saturday).
    var perDay: [String: String]? = nil
    /// One-off times for single dates, "YYYY-MM-DD" -> "HH:mm".
    var overrides: [String: String]? = nil
    /// Whose data the call reads: "google" (your real calendar and Gmail) or "demo" (the sample workspace).
    var mode: String? = nil
    /// The ElevenLabs voice the phone speaks with (the server makes the call's audio ahead of time).
    var voice: String? = nil

    var ringStyle: String { ring ?? "alarm" }

    static let `default` = CallSettings(enabled: false, time: "06:00", days: Array(0...6), timeZone: TimeZone.current.identifier, next: nil, ring: "alarm")

    var hour: Int { Int(time.prefix(2)) ?? 6 }
    var minute: Int { Int(time.suffix(2)) ?? 0 }

    /// When it rings on a weekday (0 = Sunday), or nil on an off day.
    func time(onDay day: Int) -> String? {
        guard days.contains(day) else { return nil }
        return perDay?[String(day)] ?? time
    }

    /// When it rings on this date: a one-off time, the day's own, or nil.
    func time(on date: Date, calendar: Calendar = .current) -> String? {
        if let once = overrides?[Self.dayKey(date, calendar: calendar)] { return once }
        return time(onDay: calendar.component(.weekday, from: date) - 1)
    }

    /// The next time it rings, from now (within a week and a day).
    func nextRing(after now: Date = .now, calendar: Calendar = .current) -> Date? {
        for offset in 0...8 {
            guard let day = calendar.date(byAdding: .day, value: offset, to: calendar.startOfDay(for: now)), let t = time(on: day, calendar: calendar),
                  let at = calendar.date(bySettingHour: Int(t.prefix(2)) ?? 6, minute: Int(t.suffix(2)) ?? 0, second: 0, of: day), at > now else { continue }
            return at
        }
        return nil
    }

    var hasPerDay: Bool { !(perDay ?? [:]).isEmpty }

    static func dayKey(_ date: Date, calendar: Calendar = .current) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }
}

/// How much of the briefing to hear.
nonisolated enum BriefingLength: String, CaseIterable, Codable, Identifiable, Sendable {
    case quick, standard, detailed

    var id: String { rawValue }
    var name: String {
        switch self {
        case .quick: "Quick"
        case .standard: "Standard"
        case .detailed: "Detailed"
        }
    }

    var detail: String {
        switch self {
        case .quick: "About 30 seconds"
        case .standard: "A minute or two"
        case .detailed: "Every meeting and email"
        }
    }
}

/// A change Vaani drafted (on the call, or by a routine), waiting for an OK.
nonisolated struct Proposal: Codable, Equatable, Identifiable, Sendable {
    struct Draft: Codable, Equatable, Sendable {
        let to: String?
        let subject: String?
        let body: String?
    }

    let id: String
    let tool: String
    let summary: String
    let warning: String?
    var status: String
    let draft: Draft?
    /// A talk link's WhatsApp message, ready for you to send (WhatsApp can't be sent for you).
    var whatsapp: String? = nil

    var symbol: String {
        switch tool {
        case "send_email": "paperplane.fill"
        case "delete_event": "calendar.badge.minus"
        case "create_event": "calendar.badge.plus"
        case "call_contact": "person.wave.2.fill"
        default: "calendar.badge.clock"
        }
    }
}

nonisolated struct AskResult: Codable, Sendable {
    let reply: String
    let proposals: [Proposal]
}

nonisolated struct SnoozeResult: Codable, Sendable {
    let id: String
    let callAt: String
    let at: String
}

/// Smart wake: the next call, the first meeting that day, and an earlier time when it's tight.
nonisolated struct CallPlan: Codable, Equatable, Sendable {
    struct First: Codable, Equatable, Sendable {
        let title: String
        let start: String
        let at: String
    }

    let callAt: String
    let first: First?
    let suggest: String?
}

nonisolated struct PairResult: Codable, Sendable {
    struct Owner: Codable, Sendable {
        let name: String
        /// No longer sent by newer servers.
        var email: String? = nil
    }

    let token: String
    let owner: Owner
    var mode: String? = nil
}

nonisolated struct ServerError: Codable, Sendable {
    let error: String
}

/// The realistic voice (ElevenLabs): whether this account can use it, and with which voices.
nonisolated struct RealisticStatus: Decodable, Sendable {
    struct Voice: Decodable, Identifiable, Hashable, Sendable {
        let id: String
        let name: String
        let style: String
        let gender: String
        let accent: String
        let preview: String?
    }

    struct Credits: Decodable, Sendable {
        let used: Int
        let limit: Int
        let resetsAt: String?
        let tier: String
    }

    let available: Bool
    var forCalls: Bool? = nil
    let reason: String?
    let voices: [Voice]
    let defaultVoice: String
    var credits: Credits? = nil
    let attribution: String
}

/// One turn of the live conversation on the call, as the server keeps the thread.
nonisolated struct AgentTurn: Codable, Sendable {
    let role: String
    let text: String
}

/// Changes she read back and is waiting on a yes for.
nonisolated struct PendingConfirm: Equatable, Sendable {
    let ids: [String]
    let summary: String
    let warning: String?
}

nonisolated enum AgentEvent: Sendable {
    /// A sentence to say now.
    case say(String)
    /// A look-up started ("Checking your calendar.").
    case working(String)
    case confirm(PendingConfirm)
    /// A message ready on WhatsApp (a list, a wish), for you to tap Send.
    case link(url: String, label: String)
    case done
}

nonisolated struct ConfirmResult: Decodable, Sendable {
    let say: String
    let proposals: [Proposal]
}

// MARK: People she reaches (calls and talk links)

/// A phone call Vaani makes (or made) for the user, as served by GET /api/voice/calls.
nonisolated struct OutboundCall: Codable, Equatable, Identifiable, Sendable {
    struct Contact: Codable, Equatable, Sendable {
        let name: String
        let phone: String
        /// The number as people write it ("+91 98765 43210").
        let shown: String
        var email: String? = nil

        var firstName: String { name.split(separator: " ").first.map(String.init) ?? name }
    }

    /// Read to the user before the call: how she opens, what she says, what she does if asked.
    struct Script: Codable, Equatable, Sendable {
        let opening: String
        let says: String
        let ifAsked: String
    }

    struct Meeting: Codable, Equatable, Sendable {
        let id: String
        let title: String
        let start: String
        let end: String
    }

    struct Slot: Codable, Equatable, Sendable {
        let start: String
        let end: String
    }

    /// What came of it: "agreed", "reschedule", "declined", "message_left", "callback_later", "no_answer" or "unknown".
    struct Outcome: Codable, Equatable, Sendable {
        let kind: String
        /// A time the contact asked for instead, local ("2026-10-03T16:00").
        var proposedStart: String? = nil
        var proposedEnd: String? = nil
        /// Whether that time is free in the user's calendar.
        var free: Bool? = nil
        var notes: String? = nil
    }

    struct Line: Codable, Equatable, Sendable {
        /// "agent" (Vaani) or "user" (the person she called).
        let role: String
        let text: String
        /// Seconds into the call.
        let at: Int
    }

    /// The reschedule waiting for the user's yes, and the call-back that asks it.
    struct FollowUp: Codable, Equatable, Sendable {
        var proposalId: String? = nil
        var callbackId: String? = nil
        /// "none", "waiting", "approved", "rejected", "told", "expired" or "failed".
        let status: String
        var toldBy: String? = nil
        /// The confirmation as a WhatsApp message, ready for you to send.
        var whatsappUrl: String? = nil
        /// Why nothing moved ("That time has passed, so nothing was moved."), when it couldn't be done.
        var note: String? = nil
    }

    let id: String
    /// "queued", "calling", "done", "no_answer", "voicemail" or "failed".
    let status: String
    let contact: Contact
    let purpose: String
    let message: String
    let script: Script
    var meeting: Meeting? = nil
    let mayReschedule: Bool
    var options: [Slot] = []
    var startedAt: String? = nil
    var endedAt: String? = nil
    var durationSecs: Int? = nil
    var summary: String? = nil
    var outcome: Outcome? = nil
    var transcript: [Line] = []
    var followUp: FollowUp? = nil
    /// The call this one confirms the outcome of (a short "it's moved" call).
    var confirms: String? = nil
    var error: String? = nil
    let createdAt: String
    /// "link": a WhatsApp link they talk to Vaani through in the browser; "phone": a call.
    var via: String? = nil
    var openedAt: String? = nil
    var channels: [String]? = nil
    var emailed: Bool? = nil
    /// Opens WhatsApp with the talk link's message filled in, for you to send.
    var whatsappUrl: String? = nil
    /// A way of reaching them that was asked for but didn't go ("No WhatsApp: I don't have a number for Priya.").
    var note: String? = nil

    /// Reaching them again later, as you asked ("check back tomorrow at 11 if he hasn't got back").
    struct CheckBack: Codable, Equatable, Sendable {
        /// Local "2026-10-08T11:00".
        let at: String
        let ask: String
        /// "scheduled", "sent", "skipped", "cancelled" or "failed".
        let status: String
        var note: String? = nil
        var callId: String? = nil
    }
    var checkBack: CheckBack? = nil
    /// This conversation checks back on an earlier one.
    var checksBackOn: String? = nil
    /// A check-back sent a fresh link before this one was opened.
    var superseded: Bool? = nil

    /// Sent with the same message to several people: reported back together.
    var grouped: Bool? = nil

    /// Finding a time to meet ("find a time with Priya next week"): the meeting and the days looked in.
    struct Schedule: Codable, Equatable, Sendable {
        let title: String
        let durationMinutes: Int
        let from: String
        let to: String
    }
    var schedule: Schedule? = nil

    /// They wrote back to the link's email: what they said.
    struct EmailReply: Codable, Equatable, Sendable {
        let subject: String
        let summary: String
        /// Local "2026-10-08T09:12".
        let receivedAt: String
    }
    var emailReply: EmailReply? = nil

    /// Still on the line, or about to be: worth polling.
    var isLive: Bool { status == "queued" || status == "calling" }
    /// A WhatsApp or email link they open to talk to Vaani in the browser (not a phone call).
    var isLink: Bool { via == "link" }

    /// A change came of it (they asked for another time) and it's waiting for your yes.
    var awaitsYes: Bool { followUp?.status == "waiting" && followUp?.proposalId != nil }

    /// "Move Meeting with Utkarsh to Sat 3 Oct, 12:00 pm?"
    var changeQuestion: String {
        if let schedule {
            guard let start = outcome?.proposedStart else { return "Book \(schedule.title)?" }
            return "Book \(schedule.title) for \(Self.spoken(local: start))?"
        }
        let title = meeting?.title ?? "the meeting"
        guard let start = outcome?.proposedStart else { return "Move \(title)?" }
        return "Move \(title) to \(Self.spoken(local: start))?"
    }

    /// How it's going, in plain words.
    var statusLabel: String {
        if isLink {
            if isLive { return openedAt == nil ? (checksBackOn == nil ? "Link sent" : "Checking back") : "Talking…" }
            if superseded == true { return "Sent again" }
            if status == "no_answer" { return "Not opened" }
        }
        return switch status {
        case "queued": "Calling soon"
        case "calling": "Calling…"
        case "done": "Talked"
        case "no_answer": "No answer"
        case "voicemail": "Voicemail"
        case "failed": "Didn't go through"
        default: status.replacingOccurrences(of: "_", with: " ").capitalized
        }
    }

    /// Why it didn't go through: the server's sentence when it's a plain one from Vaani,
    /// never a provider's code or message ("ContentSid Required").
    var problem: String {
        Self.plainSentence(error) ?? (isLink ? "The message couldn't be sent." : "The call couldn't be made.")
    }

    /// The text when it reads as a sentence for people: several words, no codes, ids or provider jargon.
    static func plainSentence(_ text: String?) -> String? {
        guard let text = text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty, text.count <= 220 else { return nil }
        let words = text.split(whereSeparator: \.isWhitespace)
        guard words.count >= 3, let first = text.first, first.isUppercase, let last = text.last, ".!?".contains(last) else { return nil }
        // Symbols that only show up in code, URLs and provider payloads.
        if ["{", "}", "[", "]", "<", ">", "=", "_", "://", "\\"].contains(where: { text.contains($0) }) { return nil }
        let jargon: Set<String> = ["twilio", "sid", "contentsid", "http", "https", "api", "exception", "null", "undefined", "nil", "json", "payload", "token", "errno", "stack"]
        let fine: Set<String> = ["WhatsApp", "iPhone", "FaceTime", "iCloud"]
        for word in words {
            let w = word.trimmingCharacters(in: .punctuationCharacters.union(.symbols))
            guard !w.isEmpty, !fine.contains(w) else { continue }
            if jargon.contains(w.lowercased()) { return nil }
            // An error number (21608), but not a phone number written with spaces.
            if w.filter(\.isNumber).count >= 5, !w.hasPrefix("+") { return nil }
            // An identifier: camelCase or PascalCase inside a word (ContentSid, messageId).
            let inner = w.dropFirst()
            if inner.contains(where: \.isUppercase), inner.contains(where: \.isLowercase) { return nil }
            // Letters and digits mixed (HX12ab), apart from a time like "8am".
            if w.contains(where: \.isNumber), w.contains(where: \.isLetter) {
                let lw = w.lowercased()
                let isTime = (lw.hasSuffix("am") || lw.hasSuffix("pm")) && lw.dropLast(2).allSatisfy { $0.isNumber || $0 == ":" || $0 == "." }
                if !isTime { return nil }
            }
        }
        return text
    }

    /// One line on what came of the call.
    var outcomeLine: String {
        if isLive { return script.says }
        if superseded == true { return "Not opened, so the check-back sent it again" }
        switch outcome?.kind {
        case "agreed": return "They're fine with it"
        case "reschedule": return outcome?.proposedStart.map { "\(schedule == nil ? "Asked for" : "Picked") \(Self.spoken(local: $0))" } ?? (schedule == nil ? "Asked to move it" : "Wants to meet, no time yet")
        case "declined": return "Can't make it"
        case "message_left": return "Left a voicemail"
        case "callback_later": return "Couldn't talk; try later"
        case "no_answer": return "No answer"
        default:
            if status == "failed" { return problem }
            if status == "no_answer" { return isLink ? "They didn't open the link" : "No answer" }
            if status == "voicemail" { return "Left a voicemail" }
            return summary ?? "Finished"
        }
    }

    var created: Date? { Self.parse(iso: createdAt) }
    var started: Date? { startedAt.flatMap(Self.parse(iso:)) }

    /// "Fri 3 Oct, 4:00 pm" from a local "2026-10-03T16:00".
    static func spoken(local: String) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd'T'HH:mm"
        guard let date = f.date(from: String(local.prefix(16))) else { return local }
        let out = DateFormatter()
        out.locale = Locale(identifier: "en_GB")
        out.dateFormat = "EEE d MMM, h:mm a"
        out.amSymbol = "am"
        out.pmSymbol = "pm"
        return out.string(from: date)
    }

    /// Server timestamps ("2026-10-01T10:00:00.000Z"), with or without the fraction.
    static func parse(iso: String) -> Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: iso) { return d }
        f.formatOptions = [.withInternetDateTime]
        return f.date(from: iso)
    }
}

/// Someone Vaani may phone for the user.
nonisolated struct PhoneContact: Codable, Equatable, Identifiable, Sendable {
    let id: String
    let name: String
    let phone: String
    /// The number as people write it.
    let shown: String
    var email: String? = nil
    /// "manual" (typed on the web or here) or "iphone" (from the Contacts picker).
    let source: String

    var firstName: String { name.split(separator: " ").first.map(String.init) ?? name }
}

/// Whether this account can have her make calls, the month's minutes, and the recent calls.
nonisolated struct VoiceStatus: Codable, Equatable, Sendable {
    let available: Bool
    var reason: String? = nil
    let minutesLeft: Int
    let minutesPerMonth: Int
    var calls: [OutboundCall] = []
}

/// What the server took from a batch of contacts, and what it turned down.
nonisolated struct ContactsAdded: Codable, Sendable {
    let contacts: [PhoneContact]
    var problems: [String] = []
}

nonisolated struct PhoneContacts: Codable, Sendable {
    let contacts: [PhoneContact]
}

/// Which updates notify you, quiet hours, and bundling into the evening wrap-up (the same settings as the web).
nonisolated struct NotifyPrefs: Codable, Equatable, Sendable {
    struct Kind: Codable, Equatable, Sendable, Identifiable {
        let id: String
        let label: String
    }
    struct Quiet: Codable, Equatable, Sendable {
        var from: String
        var to: String
    }
    var off: [String] = []
    var quiet: Quiet? = nil
    var digest = false
    var kinds: [Kind]? = nil

    func notifies(_ kind: String) -> Bool { !off.contains(kind) }

    /// The server's list (lib/notify-kinds.ts), until it has been read.
    static let defaultKinds: [Kind] = [
        ("reply", "Replies to your emails"), ("reach_out", "Conversations Vaani has for you"), ("promise", "Promises and bills due"),
        ("delivery", "Deliveries"), ("travel", "Trips"), ("birthday", "Birthdays"), ("checkin", "After-meeting check-ins"),
        ("wrapup", "Evening wrap-up"), ("reminder", "Repeating reminders"), ("focus", "Protected time moved"),
        ("keep_in_touch", "Stay in touch"), ("prep", "Meeting prep"), ("commute", "Leave-by alerts (iPhone)"), ("plan", "Weekly planning"), ("money", "Weekly spending"), ("recording", "Meeting notes ready"),
    ].map { Kind(id: $0.0, label: $0.1) }
}

/// Something Vaani told you on her own ("Yagnik replied", "Checking back with Priya"): shown as a
/// notification when the app fetches it, and on Today for a few days.
nonisolated struct Notice: Codable, Equatable, Identifiable, Sendable {
    let id: String
    /// "reply", "reach_out", "promise", "checkin", "place", "birthday", "travel", "keep_in_touch"...
    let kind: String
    let title: String
    let body: String
    var url: String? = nil
    /// When it was made (ISO 8601).
    let at: String
    /// Switched off, held for quiet hours or bundled into the wrap-up: listed, never posted as a notification.
    var silent: Bool? = nil

    var date: Date? { OutboundCall.parse(iso: at) }

    var symbol: String {
        switch kind {
        case "reply": "arrowshape.turn.up.left.fill"
        case "reach_out": "person.wave.2.fill"
        case "promise": "hand.raised.fill"
        case "checkin": "bubble.left.and.text.bubble.right.fill"
        case "place": "mappin.circle.fill"
        case "birthday": "gift.fill"
        case "wrapup": "moon.stars.fill"
        case "travel": "tram.fill"
        case "focus": "brain.head.profile"
        case "money": "indianrupeesign.circle.fill"
        case "delivery": "shippingbox.fill"
        case "plan": "calendar.badge.checkmark"
        case "keep_in_touch": "heart.circle.fill"
        case "recording": "waveform.circle.fill"
        default: "bell.fill"
        }
    }
}

nonisolated struct Notices: Codable, Sendable {
    let notices: [Notice]
}

/// Something someone promised: you ("me") or someone else ("them"), with the day it's due.
nonisolated struct PromiseItem: Codable, Equatable, Identifiable, Sendable {
    let id: String
    let who: String
    var person: String? = nil
    let what: String
    /// Local "2026-10-09".
    var due: String? = nil
    let source: String
    let status: String
    var nudgeWaiting: Bool = false
    /// A bill or deadline from email.
    var bill: Bool? = nil

    var isOpen: Bool { status == "open" }

    /// "You: send the deck (for Rahul)" or "Rahul: share the designs".
    var line: String {
        let first = person?.split(separator: " ").first.map(String.init)
        if who == "me" { return bill == true ? what : "You: \(what)\(first.map { " (for \($0))" } ?? "")" }
        return "\(first ?? "Someone"): \(what)"
    }

    /// Due before today.
    var isLate: Bool { due.map { $0 < Self.today } ?? false }

    /// "Due today", "Was due Fri 2 Oct", "Due Mon 5 Oct".
    var dueLabel: String? {
        guard let due else { return nil }
        if due == Self.today { return "Due today" }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        guard let d = f.date(from: due) else { return nil }
        let label = d.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated))
        return due < Self.today ? "Was due \(label)" : "Due \(label)"
    }

    static var today: String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: .now)
    }
}

nonisolated struct PromiseList: Codable, Sendable {
    let promises: [PromiseItem]
}

/// A reminder for a place ("buy milk when I get home"), armed on this iPhone as a location notification.
nonisolated struct PlaceReminder: Codable, Equatable, Identifiable, Sendable {
    let id: String
    let place: String
    /// The place as matched ("office" for "my office" or "work").
    let key: String
    let text: String
    /// "arrive" or "leave".
    let on: String
    /// "waiting" (not armed yet) or "armed".
    let status: String
}

nonisolated struct PlacesStatus: Codable, Sendable {
    let places: [String]
    let reminders: [PlaceReminder]
}

/// A place saved on this iPhone: its name and where it is (never sent anywhere).
nonisolated struct SavedPlace: Codable, Equatable, Identifiable, Sendable {
    var id: String { key }
    let name: String
    let latitude: Double
    let longitude: Double

    var key: String { Self.key(name) }

    /// The same place however it's said: "my office", "Work", "daftar" → "office"; "ghar", "house" → "home" (as on the server).
    static func key(_ name: String) -> String {
        var k = name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        k = String(k.unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) || $0 == " " })
        for prefix in ["my ", "the ", "mera ", "meri "] where k.hasPrefix(prefix) { k = String(k.dropFirst(prefix.count)) }
        k = k.split(separator: " ").joined(separator: " ")
        let same = ["ghar": "home", "house": "home", "work": "office", "workplace": "office", "daftar": "office", "dafter": "office", "घर": "home", "ऑफिस": "office", "दफ्तर": "office"]
        return same[k] ?? k
    }
}

/// Today's meetings with other people, for the phone's own "How did it go?" after each.
nonisolated struct CheckinPlan: Codable, Sendable {
    struct Meeting: Codable, Sendable {
        let id: String
        let title: String
        /// Local "2026-10-07T16:00".
        let end: String
        let people: [String]
        let question: String
        let body: String
    }
    let enabled: Bool
    let meetings: [Meeting]
}

/// A birthday coming up (from Google Contacts), with a wish ready to send.
nonisolated struct BirthdayItem: Codable, Equatable, Identifiable, Sendable {
    var id: String { "\(name)-\(date)" }
    let name: String
    /// Local "2026-10-09".
    let date: String
    /// "today", "tomorrow" or a weekday.
    let when: String
    var turns: Int? = nil
    var email: String? = nil
    let message: String
    var whatsappUrl: String? = nil
}

nonisolated struct BirthdayList: Codable, Sendable {
    let birthdays: [BirthdayItem]
}

/// One of your lists (shopping, to-do, any other) and what's still on it.
nonisolated struct UserList: Codable, Equatable, Identifiable, Sendable {
    struct Item: Codable, Equatable, Identifiable, Sendable {
        let id: String
        let text: String
        var due: String? = nil
    }
    var id: String { list }
    let list: String
    let label: String
    let items: [Item]
}

nonisolated struct UserLists: Codable, Sendable {
    let lists: [UserList]
}

/// The evening wrap-up: on or off, and its time ("21:00").
nonisolated struct WrapUpSettings: Codable, Equatable, Sendable {
    var enabled: Bool
    var time: String
}

/// A train, flight, bus or show booked (found in your email).
nonisolated struct Trip: Codable, Equatable, Identifiable, Sendable {
    let id: String
    let kind: String
    let title: String
    /// Local "2026-10-09T06:40".
    let start: String
    var place: String? = nil
    var reference: String? = nil
    var seat: String? = nil
    /// "Train 12951 to Mumbai leaves at 6:40 AM from Mumbai Central. PNR 1234567890."
    let line: String
    /// Local time to remind ("2026-10-09T05:10").
    let remindAt: String
    /// "Take your photo ID, boarding pass and phone charger."
    var take: String? = nil

    var symbol: String {
        switch kind {
        case "flight": "airplane"
        case "train": "tram.fill"
        case "bus": "bus.fill"
        case "movie": "film.fill"
        default: "ticket.fill"
        }
    }
}

nonisolated struct TripList: Codable, Sendable {
    let trips: [Trip]
}

/// What's next and what's due (for Siri and the widget).
nonisolated struct Glance: Codable, Equatable, Sendable {
    struct Next: Codable, Equatable, Sendable {
        let title: String
        let start: String
        let at: String
        var location: String? = nil
    }
    struct TripSoon: Codable, Equatable, Sendable {
        let title: String
        let start: String
        let line: String
    }
    var next: Next? = nil
    let meetingsLeft: Int
    let due: [String]
    let todos: [String]
    var trip: TripSoon? = nil
    let birthdays: [String]
    let say: String
}

/// A repeating reminder ("tablet at 9 pm every day"), scheduled on this iPhone.
nonisolated struct RepeatingReminder: Codable, Equatable, Identifiable, Sendable {
    let id: String
    let text: String
    /// 0 Sunday ... 6 Saturday; empty for every day.
    let days: [Int]
    /// The times of day it goes off ("21:00", or every N minutes between two times).
    let times: [String]
    let when: String
}

nonisolated struct ReminderList: Codable, Sendable {
    let reminders: [RepeatingReminder]
}

/// A meeting recorded on this iPhone, and its notes once written.
nonisolated struct MeetingRecording: Codable, Equatable, Identifiable, Sendable {
    struct Action: Codable, Equatable, Sendable {
        let who: String
        var person: String? = nil
        let what: String
        var when: String? = nil
    }
    let id: String
    let title: String
    /// "recording", "summarising", "done" or "failed".
    let status: String
    let pieces: Int
    var summary: String? = nil
    var decisions: [String] = []
    var actions: [Action] = []
    var error: String? = nil
}

/// A meeting at an address: when it starts and where.
nonisolated struct PlaceToGo: Codable, Equatable, Identifiable, Sendable {
    let id: String
    let title: String
    /// Local "2026-10-09T19:30".
    let start: String
    let location: String
}

/// Before a meeting: who's coming, the last email with them, and open promises (read by code on the server).
nonisolated struct PrepPack: Codable, Equatable, Identifiable, Sendable {
    let id: String
    let title: String
    /// Local "2026-10-09T16:00".
    let start: String
    let people: [String]
    let promises: [String]
    let line: String
}

/// Today's one list, the most pressing first: a trip leaving within a day, anything late, birthdays and
/// things due today, fresh updates, then tomorrow and the rest.
nonisolated enum FeedEntry: Identifiable, Equatable, Sendable {
    case trip(Trip)
    case promise(PromiseItem)
    case birthday(BirthdayItem)
    case notice(Notice)

    var id: String {
        switch self {
        case .trip(let t): "trip-\(t.id)"
        case .promise(let p): "promise-\(p.id)"
        case .birthday(let b): "birthday-\(b.id)"
        case .notice(let n): "notice-\(n.id)"
        }
    }

    /// Lower comes first.
    func rank(now: Date) -> Int {
        let today = PromiseItem.today
        switch self {
        case .trip(let t):
            let f = DateFormatter()
            f.locale = Locale(identifier: "en_US_POSIX")
            f.dateFormat = "yyyy-MM-dd'T'HH:mm"
            guard let at = f.date(from: String(t.start.prefix(16))) else { return 6 }
            return at.timeIntervalSince(now) <= 24 * 3600 ? 0 : 6
        case .promise(let p):
            guard let due = p.due else { return 8 }
            if due < today { return 1 }
            if due == today { return 2 }
            return due == Self.tomorrow(now) ? 5 : 7
        case .birthday(let b):
            return b.when == "today" ? 2 : b.when == "tomorrow" ? 5 : 7
        case .notice(let n):
            return (n.date ?? .distantPast) > now.addingTimeInterval(-24 * 3600) ? 3 : 8
        }
    }

    private static func tomorrow(_ now: Date) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: Calendar.current.date(byAdding: .day, value: 1, to: now) ?? now)
    }

    /// Everything, ranked; within a rank, as the lists come (late ones by due day, updates newest first).
    static func feed(trips: [Trip], promises: [PromiseItem], birthdays: [BirthdayItem], notices: [Notice], now: Date = .now) -> [FeedEntry] {
        let all: [FeedEntry] = trips.map(FeedEntry.trip) + promises.map(FeedEntry.promise) + birthdays.map(FeedEntry.birthday) + notices.map(FeedEntry.notice)
        return all.enumerated()
            .map { (entry: $0.element, order: $0.offset, rank: $0.element.rank(now: now)) }
            .sorted { ($0.rank, $0.order) < ($1.rank, $1.order) }
            .map(\.entry)
    }
}
