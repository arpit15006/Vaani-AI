import AlarmKit
import Foundation
import SwiftUI

/// One morning call, as a conversation:
///
/// 1. The greeting, then: "Is this a good time for your briefing?" If not,
///    "When should I call you back?" ("in 20 minutes", "at 7:30"): she rings
///    back then, with a briefing prepared fresh for that moment.
/// 2. "The quick version, the usual, or all the details?"
///    ("Quick, and skip the weather" works too.)
/// 3. The briefing, at that length, with the sections you chose.
/// 4. "Anything you'd like me to do?" Reply to someone, move a meeting:
///    each becomes a draft you approve after the call.
/// 5. The sign-off.
///
/// Every question can be answered by voice or with a tap, and has a default if
/// you say nothing. Used by the in-app call and by the system call (CallKit).
@MainActor
@Observable
final class CallSession {
    enum Stage: Equatable {
        case connecting
        case talking
        case listening(Question)
        case thinking
        case ended
        case failed(String)
    }

    enum Question: Equatable { case goodTime, when, length, anything }

    let player = BriefingPlayer()
    let listener = Listener()
    let test: Bool
    /// Which call: a date, "test", or a snooze ("2026-09-29~0610"); nil for today's.
    let callID: String?
    let callKit: Bool
    let api: VaaniAPI?
    let demo: Bool

    private(set) var briefing: Briefing?
    private(set) var stage: Stage = .connecting
    private(set) var length = CallPreferences.length
    /// Changes drafted on this call, waiting for an OK.
    private(set) var drafts: [Proposal] = []
    private(set) var exchanges: [SavedCall.Exchange] = []
    /// The last thing you said, shown under her caption.
    private(set) var said: String?
    private(set) var startedAt: Date?
    private(set) var endedAfter: TimeInterval = 0
    /// "6:11 AM" when the call was snoozed.
    private(set) var snoozedTo: String?
    /// You asked for a call-back but the alarm couldn't be set (alarms not allowed).
    private(set) var callBackFailed = false
    /// Playing the copy kept on the phone (the network didn't answer).
    private(set) var offline = false
    /// When the question on screen gives up and takes the default.
    private(set) var questionEnds: Date?
    private(set) var sectionsHeard: [String] = []

    /// Hangs up the system call when the conversation ends.
    var onEnd: (() -> Void)?

    private var run: Task<Void, Never>?
    private var pending: CheckedContinuation<String?, Never>?
    /// The question being asked: a late answer (a timer, the microphone) to an earlier one is ignored.
    private var question = 0
    private var ended = false
    /// The briefing itself is being read (the only time the mic button can interrupt).
    private var reading = false
    /// A question asked over the paused briefing, from the mic button.
    private var interrupting = false
    /// The microphone or the recognizer failed on this call: questions take taps instead.
    private var micUnavailable = false
    private let activity = CallActivityController()
    #if DEBUG
    private static var scripted: [String]?
    #endif

    /// A saved briefing played again (from the history): no network, no snooze question.
    let replay: Briefing?

    init(test: Bool, callID: String?, callKit: Bool, api: VaaniAPI?, demo: Bool = false, replay: Briefing? = nil) {
        self.replay = replay
        self.test = test
        self.callID = callID
        self.callKit = callKit
        self.api = api
        self.demo = demo
        player.onLine = { [weak self] in self?.updateActivity() }
    }

    var isReady: Bool { briefing != nil }
    var canListen: Bool { Listener.isAuthorized && !micUnavailable }
    /// The mic button: only while she reads the briefing, never over a question or one of her lines.
    var canInterrupt: Bool { canListen && reading && !interrupting && stage == .talking && pending == nil && (api != nil || demo) && !ended }
    /// Chapters and skipping: only while the briefing is being read.
    var canSkip: Bool { reading && !interrupting && stage == .talking && !ended }
    var isSnoozeCallback: Bool { callID?.contains("~") == true }

    private var firstName: String {
        briefing?.owner.name.split(separator: " ").first.map(String.init) ?? ""
    }

    // MARK: Connecting

    /// Every stage change goes through here: once the call has ended, it stays ended.
    private func setStage(_ new: Stage) {
        guard !ended else { return }
        stage = new
    }

    /// Fetches the briefing; if the network doesn't answer, plays the copy kept on the phone.
    func connect() async {
        setStage(.connecting)
        if let replay {
            briefing = replay
            return
        }
        if demo {
            briefing = .sample
            return
        }
        guard let api else {
            setStage(.failed("This iPhone isn't paired. Open Vaani to pair it."))
            return
        }
        // A test call the server rang (Call mode) has its briefing ready: replay it. Otherwise a test makes a fresh one.
        let fresh = test && callID != "test"
        do {
            let b = try await api.briefing(test: fresh, date: fresh ? nil : callID, timeout: fresh ? 45 : isSnoozeCallback ? 30 : 20)
            BriefingStore.shared.keep(b)
            briefing = b
        } catch VaaniAPI.Failure.notPaired {
            setStage(.failed(VaaniAPI.Failure.notPaired.localizedDescription))
        } catch {
            if let saved = BriefingStore.shared.offline(for: callID, test: test) {
                offline = true
                briefing = saved
            } else {
                setStage(.failed(error.localizedDescription))
            }
        }
    }

    /// Starts talking (once). The system call starts when its audio is ready.
    func start() {
        guard run == nil, briefing != nil, !ended else { return }
        run = Task { await conversation() }
    }

    // MARK: The conversation

    private func conversation() async {
        guard let b = briefing, !ended else { return }
        startedAt = .now
        setStage(.talking)
        CallControl.current = self
        // The realistic voice, if chosen: it falls back to the device voice by itself (no credits, no network).
        if let voice = VoiceCatalog.realisticID, let api, !demo {
            player.cloud = { text in try await api.tts(text, voice: voice, purpose: "call") }
        }
        player.prepare(inCall: callKit, listening: canListen)
        activity.start(message: test ? "Test call" : RingPreferences.message)
        if !demo, replay == nil, let api { Task { await api.markAnswered(b.id) } }

        // 1. The greeting, and: is this a good time? If not, when to call back.
        let hello = b.sections.first(where: { $0.id == "hello" })
        if hello != nil { sectionsHeard.append("hello") }
        if isSnoozeCallback {
            let hi = firstName.isEmpty ? "Hi again." : "Hi again, \(firstName)."
            await player.say(offline ? "\(hi) I couldn't get a fresh update, so here's the one I had." : "\(hi) As promised, here's your briefing, fresh as of now.")
        } else if CallPreferences.askSnooze, replay == nil {
            await player.say("\(greeting). Is this a good time for your briefing?")
            switch Replies.goodTime(await ask(.goodTime, timeout: 7)) {
            case .later(let when):
                await callBack(at: when)
                return
            case .no:
                await player.say("No problem. When should I call you back?")
                let answer = await ask(.when, timeout: 8)
                // Hung up without saying when: no call-back.
                if ended, answer == nil { return }
                if Replies.noCallBack(answer) {
                    await player.say("Okay, I won't call back. Your briefing is in the app whenever you want it.")
                    end()
                    return
                }
                let fallback = Date.now.addingTimeInterval(Double(CallPreferences.snoozeMinutes) * 60)
                await callBack(at: Replies.callBack(answer, bareMinutes: true) ?? fallback)
                return
            case .yes:
                await player.say(["Great.", "Lovely.", "Perfect."].randomElement()!)
            case nil:
                break
            }
        } else if let hello, !ended {
            await player.say(hello.text)
        }
        if let update = b.update, !ended { await player.say(update) }

        // 3. How much of it.
        var skip = Set<String>()
        var only: Set<String>?
        if CallPreferences.askLength, !ended {
            await player.say("Would you like the quick version, the usual, or all the details?")
            let answer = Replies.length(await ask(.length, timeout: 6))
            if let l = answer.length { length = l }
            skip = answer.skip
            only = answer.only
        }

        // 4. The briefing.
        let body = CallPreferences.body(of: b, skipping: skip, only: only).map { Briefing.Section(id: $0.id, title: $0.title, text: $0.text(for: length)) }
        if !ended, !body.isEmpty {
            player.load(sections: body)
            sectionsHeard += body.map(\.id)
            said = nil // the answer bubble goes once she starts reading
            setStage(.talking)
            updateActivity()
            reading = true
            await player.play()
            reading = false
            // A question asked over the last sentence finishes first.
            while interrupting, !ended { try? await Task.sleep(for: .milliseconds(100)) }
        }

        // 5. Anything to do?
        if CallPreferences.talkBack, canListen, api != nil || demo {
            var prompt = "Anything you'd like me to do? I can reply to someone, or move a meeting."
            for _ in 0..<4 where !ended {
                await player.say(prompt)
                let text = await ask(.anything, timeout: 7)
                guard let text, !Replies.isDone(text) else { break }
                await handle(text)
                prompt = "Anything else?"
            }
        }

        // 6. The sign-off.
        if let close = b.sections.first(where: { $0.id == "close" }), !ended {
            sectionsHeard.append(close.id)
            let drafted = drafts.isEmpty ? "" : " Your \(drafts.count == 1 ? "draft is" : "drafts are") on screen for your OK."
            await player.say(close.text + drafted)
        }
        end()
    }

    /// Waits for an answer: spoken, or a tap on screen. Nil when nothing comes in time.
    private func ask(_ question: Question, timeout: Double) async -> String? {
        guard !ended else { return nil }
        setStage(.listening(question))
        said = nil
        self.question += 1
        let token = self.question
        questionEnds = canListen ? nil : .now.addingTimeInterval(timeout)
        updateActivity()
        let answer: String? = await withCheckedContinuation { c in
            // Never leave an earlier question waiting forever.
            pending?.resume(returning: nil)
            pending = c
            #if DEBUG
            // Screenshots: "-answers 'not now|'" answers the questions in order ("" waits).
            if demo {
                // Launch arguments can't be rewritten, so the script is consumed in memory.
                if Self.scripted == nil { Self.scripted = UserDefaults.standard.string(forKey: "answers")?.components(separatedBy: "|") ?? [] }
                let next = Self.scripted?.isEmpty == false ? Self.scripted!.removeFirst() : ""
                if !next.isEmpty {
                    Task { try? await Task.sleep(for: .seconds(1.5)); self.resolve(next, token: token) }
                    return
                }
            }
            #endif
            let hints = hintWords(for: question)
            if canListen {
                Task {
                    // Answered with a tap before the microphone even opened.
                    guard token == self.question, self.pending != nil else { return }
                    switch await listener.listen(timeout: timeout, hints: hints) {
                    case .heard(let text): self.resolve(text, token: token)
                    case .silence: self.resolve(nil, token: token)
                    case .unavailable:
                        // No recognizer right now: the buttons, with the usual countdown.
                        guard token == self.question, !self.ended else { return }
                        self.micUnavailable = true
                        self.questionEnds = .now.addingTimeInterval(timeout)
                        try? await Task.sleep(for: .seconds(timeout))
                        self.resolve(nil, token: token)
                    }
                }
            } else {
                Task {
                    try? await Task.sleep(for: .seconds(timeout))
                    self.resolve(nil, token: token)
                }
            }
        }
        questionEnds = nil
        if let answer { said = answer }
        setStage(.talking)
        return answer
    }

    /// A button instead of a spoken answer.
    func choose(_ reply: String) {
        said = nil
        listener.cancel()
        resolve(reply)
    }

    /// Answers the question on screen; `token` (from a timer or the microphone) must be that question's.
    private func resolve(_ answer: String?, token: Int? = nil) {
        if let token, token != question { return }
        pending?.resume(returning: answer)
        pending = nil
    }

    /// Names on today's briefing, so "reply to Priya" is heard right.
    private func hintWords(for question: Question) -> [String] {
        switch question {
        case .goodTime: return ["yes", "go ahead", "not now", "call me back", "later"]
        case .when: return ["in ten minutes", "in twenty minutes", "half an hour", "in an hour", "at seven thirty", "at eight"]
        case .length: return ["quick", "the usual", "all the details", "skip the weather", "just my calendar"]
        case .anything:
            let people = briefing?.followUps?.emails.map(\.from) ?? []
            let meetings = briefing?.followUps?.events.map(\.title) ?? []
            return people + meetings + ["reply to", "move", "cancel", "that's all"]
        }
    }

    /// Talking back: "reply to Priya that I'll send it by noon".
    private func handle(_ text: String) async {
        setStage(.thinking)
        said = text
        updateActivity()
        if demo {
            await player.say("Sure, one moment.")
            try? await Task.sleep(for: .seconds(1))
            let draft = Proposal(id: "demo\(drafts.count)", tool: "send_email", summary: "Email Priya: \"Re: Onboarding screens\"", warning: nil, status: "pending", draft: .init(to: "priya@acme.example", subject: "Re: Onboarding screens", body: "Hi Priya, I'll send it by noon. Arpit"))
            drafts.append(draft)
            exchanges.append(.init(said: text, reply: "I've drafted a reply to Priya for your OK."))
            setStage(.talking)
            await player.say("I've drafted a reply to Priya for your OK.")
            return
        }
        guard let api, let id = briefing?.id else { return }
        async let result = api.ask(text, callID: id)
        await player.say(["On it.", "Sure, one moment.", "Okay, give me a second."].randomElement()!)
        do {
            let r = try await result
            drafts += r.proposals
            exchanges.append(.init(said: text, reply: r.reply))
            // Hung up while she was working on it: the drafts still reach the history.
            if ended, !r.proposals.isEmpty { saveDrafts() }
            setStage(.talking)
            await player.say(r.reply)
        } catch {
            setStage(.talking)
            let message = (error as? VaaniAPI.Failure) == .offline ? "I can't reach Vaani right now, so try that in the app after the call." : (error.localizedDescription.count < 140 ? error.localizedDescription : "Sorry, I couldn't do that one.")
            await player.say(message)
        }
    }

    /// Mid-briefing: tap the mic, say what you need, and she carries on after.
    func interrupt() {
        guard canInterrupt else { return }
        interrupting = true
        player.holding = true
        let wasPaused = player.state == .paused
        player.pause()
        Task {
            defer {
                interrupting = false
                player.holding = false
            }
            await player.say("Yes?")
            guard !ended else { return }
            let text = await ask(.anything, timeout: 6)
            if let text, !Replies.isDone(text), !ended { await handle(text) }
            guard !ended else { return }
            setStage(.talking)
            player.holding = false
            if !wasPaused { player.resume() }
        }
    }

    /// "Good morning, Arpit. It's Wednesday, 30 September."
    private var greeting: String {
        let h = Calendar.current.component(.hour, from: .now)
        let part = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"
        let name = firstName.isEmpty ? "" : ", \(firstName)"
        return "\(part)\(name). It's \(Date.now.formatted(.dateTime.weekday(.wide).day().month(.wide)))"
    }

    // MARK: Calling back

    /// Rings again at `at` with a briefing prepared fresh for then.
    private func callBack(at: Date) async {
        let minutes = max(1, Int((at.timeIntervalSinceNow / 60).rounded(.up)))
        let spoken = at.formatted(date: .omitted, time: .shortened)
        let soon = minutes < 60 ? ", in \(minutes) \(minutes == 1 ? "minute" : "minutes")" : ""
        // The server prepares a fresh briefing for then; the phone rings itself, so it works offline too.
        let api = demo ? nil : self.api
        let from = briefing?.id ?? callID
        let server = Task { try? await api?.snooze(from: from, minutes: minutes) }
        // Set now, so hanging up while she says it still shows (and keeps) the call-back.
        snoozedTo = spoken
        await player.say("Okay. I'll call you back at \(spoken)\(soon). Talk soon.")
        let callback = await server.value
        do {
            if !demo { try await AlarmBook.scheduleSnooze(at: at, callID: callback?.id, test: test) }
        } catch {
            snoozedTo = nil
            callBackFailed = true
            if ended, let id = briefing?.id, !demo, replay == nil { BriefingStore.shared.clearCallBack(for: id) }
            await player.say("Actually, I couldn't set that. Allow alarms for Vaani in Settings, and I'll call when you ask.")
        }
        end()
    }

    // MARK: Ending

    /// Ends the call (from the End button, the system call ending, or the conversation finishing).
    func end() {
        guard !ended else { return }
        listener.cancel()
        resolve(nil)
        ended = true
        reading = false
        endedAfter = startedAt.map { Date().timeIntervalSince($0) } ?? 0
        // The audio goes once the microphone is off, so other apps don't stay quiet.
        player.stop(inCall: callKit, releasing: false)
        let player = player, listener = listener
        Task {
            await listener.idle()
            player.releaseAudio()
        }
        stage = .ended
        activity.end(snoozedTo: snoozedTo)
        record()
        onEnd?()
    }

    /// The call in the history: what was heard, for how long, and what was drafted.
    private func record() {
        guard let b = briefing, startedAt != nil, !demo, replay == nil else { return }
        BriefingStore.shared.record(b, length: length, heard: sectionsHeard, duration: endedAfter, drafts: drafts, exchanges: exchanges, snoozedTo: snoozedTo)
    }

    /// Drafts decided (or added) in the recap, after the call was saved.
    private func saveDrafts() {
        guard ended, let b = briefing, startedAt != nil, !demo, replay == nil else { return }
        BriefingStore.shared.saveDrafts(drafts, for: b.id)
    }

    /// The call screen failed to connect and the user tried again.
    func retry() async {
        await connect()
        if briefing != nil { start() }
    }

    // MARK: Drafts

    func decide(_ draft: Proposal, approve: Bool) async throws {
        guard let i = drafts.firstIndex(where: { $0.id == draft.id }) else { return }
        if demo {
            drafts[i].status = approve ? "approved" : "rejected"
            return
        }
        guard let api else { return }
        let updated = try await api.decide(draft, approve: approve)
        guard let j = drafts.firstIndex(where: { $0.id == draft.id }) else { return }
        drafts[j].status = updated.status
        saveDrafts()
    }

    /// "Draft a reply" on an email after the call.
    func draftReply(to email: Briefing.FollowUps.Email) async throws {
        if demo {
            drafts.append(Proposal(id: "demo-\(email.id)", tool: "send_email", summary: "Reply to \(email.from): \"Re: \(email.subject)\"", warning: nil, status: "pending", draft: .init(to: nil, subject: "Re: \(email.subject)", body: "Thanks, I'll take a look this morning.")))
            return
        }
        guard let api else { return }
        let r = try await api.ask("Draft a short reply to the email from \(email.from) about \"\(email.subject)\".", callID: briefing?.id)
        drafts += r.proposals
        saveDrafts()
        if r.proposals.isEmpty { throw VaaniAPI.Failure.server(r.reply) }
    }

    // MARK: Live Activity

    private var isListeningStage: Bool {
        if case .listening = stage { return true }
        return false
    }

    private func updateActivity() {
        guard !ended else { return }
        let chapter: String
        switch stage {
        case .listening: chapter = "Listening"
        case .thinking: chapter = "On it"
        default: chapter = player.aside == nil ? (player.sections[safe: player.currentSection]?.title ?? "Vaani") : "Vaani"
        }
        activity.update(chapter: chapter, caption: player.caption, progress: player.progress, listening: isListeningStage, paused: player.state == .paused)
    }
}
