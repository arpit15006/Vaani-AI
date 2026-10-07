import AlarmKit
import AVFoundation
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
/// 4. A live conversation: talk any time, even over her. Ask anything, or
///    have her do it ("move standup to 11", "reply to Priya"): she answers as
///    the answer forms, reads every change back, and makes it when you say yes.
///    Cutting in during the briefing, she answers, then carries on reading.
/// 5. The sign-off.
///
/// Every question can be answered by voice or with a tap, and has a default if
/// you say nothing. Used by the in-app call and by the system call (CallKit).
///
/// Talk mode (`CallSession.talk`): the Talk tab's conversation in the app. No
/// briefing, no questions first: "Hi Arpit. What can I do for you?", then the
/// same live conversation as the call (look-ups, changes read back and made on
/// a spoken yes, talking over her, mute), then the sign-off. On the speaker,
/// with no CallKit, Live Activity, proximity sensor or history entry.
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
    /// The Talk tab's conversation (no briefing): see `CallSession.talk`.
    let talk: Bool
    /// The owner's name from the app, for talk mode (there's no briefing to take it from).
    private let ownerName: String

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
    /// Tells the system call when the mute button changes.
    var onMute: ((Bool) -> Void)?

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
    /// On the loudspeaker (true) or the earpiece at the top, like a phone call (false).
    private(set) var onSpeaker = CallPreferences.startOnSpeaker
    /// On headphones, AirPods or the car: the earpiece/speaker choice doesn't apply.
    private(set) var onHeadset = false
    private var routeWatch: (any NSObjectProtocol)?

    // MARK: Live conversation state

    /// Listening the whole time (talk any time, even over her). Nil when the live conversation is off.
    private(set) var live: LiveListener?
    /// Changes she read back, waiting for your yes.
    private(set) var pendingConfirm: PendingConfirm?
    /// "Checking your calendar." while a look-up runs.
    private(set) var workingLabel: String?
    /// The conversation so far, for the server (it keeps the thread: "and the one after that?").
    private var history: [AgentTurn] = []
    private var lastReply = ""
    private var utteranceWaiter: CheckedContinuation<String?, Never>?
    private var waiterToken = 0
    /// Something you said while nobody was waiting for it (you talked over her answer).
    private var queuedUtterance: String?
    /// Her answer, a sentence at a time, spoken in order.
    private var speechQueue: [String] = []
    private var speaker: Task<Void, Never>?
    /// Bumped when you talk over her: the rest of the answer she was giving is dropped.
    private var turn = 0
    /// What she said in the last few seconds, to tell her voice (from the speaker) from yours.
    private var herLines: [(text: String, at: Date)] = []
    /// The briefing is paused because you started talking.
    private var readingHeld = false
    private var pausedBeforeYouSpoke = false
    private var handlingInterruption = false
    private var lastHeardAt = Date.distantPast
    /// This turn's answer so far, and whether she already said "one moment" for it.
    private var answering = ""
    private var announced = false
    #if DEBUG
    private static var scripted: [String]?
    #endif

    /// A saved briefing played again (from the history): no network, no snooze question.
    let replay: Briefing?

    init(test: Bool, callID: String?, callKit: Bool, api: VaaniAPI?, demo: Bool = false, replay: Briefing? = nil, talk: Bool = false, ownerName: String = "") {
        self.replay = replay
        self.test = test
        self.callID = callID
        self.callKit = callKit
        self.api = api
        self.demo = demo
        self.talk = talk
        self.ownerName = ownerName
        // In the app, on the speaker (not the earpiece like a call).
        if talk { onSpeaker = true }
        player.onLine = { [weak self] in
            self?.updateActivity()
            self?.noteHerLine()
        }
    }

    /// A talk-mode conversation with Vaani in the app: no briefing, straight to "What can I do for you?".
    /// A Talk conversation is on right now (nothing should ring on screen over it).
    private(set) static var talking = false

    static func talk(api: VaaniAPI?, demo: Bool, ownerName: String) -> CallSession {
        CallSession(test: false, callID: nil, callKit: false, api: api, demo: demo, talk: true, ownerName: ownerName)
    }

    var isReady: Bool { briefing != nil }
    var canListen: Bool { Listener.isAuthorized && !micUnavailable }
    /// The mic button: only while she reads the briefing, never over a question or one of her lines.
    var canInterrupt: Bool { live == nil && canListen && reading && !interrupting && stage == .talking && pending == nil && (api != nil || demo) && !ended }
    /// What you're saying right now, live.
    var heardNow: String { live?.transcript ?? listener.transcript }
    /// Your voice's level, for the orb.
    var micLevel: Double { live?.level ?? listener.level }
    /// Chapters and skipping: only while the briefing is being read.
    var canSkip: Bool { reading && !interrupting && stage == .talking && !ended }
    var isSnoozeCallback: Bool { callID?.contains("~") == true }

    /// What the call is, under "Vaani": the ring message, "Calling back", or who a call-back is about.
    var label: String {
        if test { return "Test call · \(RingPreferences.message)" }
        if briefing?.callback != nil { return briefing?.sections.first?.title ?? "Calling back" }
        if isSnoozeCallback { return "Calling back" }
        return RingPreferences.message
    }

    private var firstName: String {
        (briefing?.owner.name ?? ownerName).split(separator: " ").first.map(String.init) ?? ""
    }

    /// Where a change waiting for an OK can be found afterwards.
    private var onScreen: String { talk ? "on screen" : "on the call screen" }

    // MARK: Connecting

    /// Every stage change goes through here: once the call has ended, it stays ended.
    private func setStage(_ new: Stage) {
        guard !ended else { return }
        stage = new
    }

    /// Fetches the briefing; if the network doesn't answer, plays the copy kept on the phone.
    func connect() async {
        setStage(.connecting)
        if talk {
            await prepareTalk()
            return
        }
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

    /// Talk mode: paired, and allowed to listen (asked here the first time).
    private func prepareTalk() async {
        guard api != nil || demo else {
            setStage(.failed("This iPhone isn't paired. Open Vaani on the web to pair it."))
            return
        }
        guard !Listener.isAuthorized else { return }
        let allowed = Listener.isDenied ? false : await Listener.requestPermission()
        if !allowed {
            setStage(.failed("To talk with Vaani, allow the microphone and speech recognition for Vaani in Settings. Or tap to chat instead."))
        }
    }

    /// Starts talking (once). The system call starts when its audio is ready.
    func start() {
        guard run == nil, briefing != nil || talk, !ended else { return }
        if case .failed = stage { return }
        run = Task { talk ? await talkConversation() : await conversation() }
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
        // The microphone opens before she speaks: turning it on later re-routes the audio.
        if CallPreferences.talkBack, canListen, api != nil || demo {
            await listener.idle()
            // In the app, the call-style session first: the microphone can't open in the default (playback) one.
            // A system call has its own, set up by CallKit.
            if !callKit {
                AppAudio.use(.playAndRecord, mode: .default, options: [.allowBluetoothA2DP, .duckOthers])
                AppAudio.activateNow()
            }
            startLive()
        }
        player.prepare(inCall: callKit, speaker: onSpeaker)
        followRoute()
        activity.start(message: label)
        if !demo, replay == nil, let api { Task { await api.markAnswered(b.id) } }

        // After a call she made for you: what happened, and the one question if a change is waiting.
        if let callback = b.callback {
            await callbackConversation(callback)
            return
        }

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
            // Something you asked over the last sentence finishes first.
            while (interrupting || handlingInterruption || readingHeld), !ended { try? await Task.sleep(for: .milliseconds(100)) }
            reading = false
        }

        // 5. The conversation.
        if live != nil, !ended {
            await speak(body.isEmpty ? "Anything I can do for you, or anything you'd like to know?" : "That's your briefing. Anything I can do, or anything you'd like to know?")
            await openConversation()
        } else if CallPreferences.talkBack, canListen, api != nil || demo {
            var prompt = "Anything you'd like me to do? I can reply to someone, or move a meeting."
            for _ in 0..<4 where !ended {
                await player.say(prompt)
                let text = await ask(.anything, timeout: 7)
                guard let text, !Replies.isDone(text) else { break }
                await handle(text)
                prompt = "Anything else?"
            }
        }

        // 6. The sign-off. After a conversation, just the goodbye (not "that's your briefing" again).
        let waiting = drafts.filter { $0.status == "pending" }.count
        let drafted = waiting == 0 ? "" : " \(waiting == 1 ? "One change is" : "\(waiting) changes are") waiting for your OK on screen."
        if live != nil, !ended {
            await speak(signOff + drafted)
        } else if let close = b.sections.first(where: { $0.id == "close" }), !ended {
            sectionsHeard.append(close.id)
            await player.say(close.text + drafted)
        }
        end()
    }

    /// Talk mode: the live conversation on its own, from the first "What can I do for you?".
    private func talkConversation() async {
        guard !ended else { return }
        Self.talking = true
        startedAt = .now
        setStage(.talking)
        if let voice = VoiceCatalog.realisticID, let api, !demo {
            player.cloud = { text in try await api.tts(text, voice: voice, purpose: "call") }
        }
        // The microphone opens before she speaks (turning it on later re-routes the audio),
        // in the same call-style session the player uses, so nothing switches mid-sentence.
        await listener.idle()
        AppAudio.use(.playAndRecord, mode: .default, options: [.allowBluetoothA2DP, .duckOthers])
        AppAudio.activateNow()
        startLive()
        guard live != nil else {
            end()
            stage = .failed("Vaani can't hear you right now (the microphone or speech recognition isn't available). Try again, or tap to chat instead.")
            return
        }
        player.prepare(inCall: false, speaker: onSpeaker)
        followRoute()
        endOnInterruption()
        await speak(firstName.isEmpty ? "Hi. What can I do for you?" : "Hi \(firstName). What can I do for you?")
        await openConversation()
        if !ended { await speak(signOff) }
        end()
    }

    /// "I spoke to Priya. She'd like Friday at 4. Shall I move it?" A yes makes the change
    /// (and lets Priya know); anything else is handled like any request; silence leaves it waiting.
    private func callbackConversation(_ cb: Briefing.Callback) async {
        let hi = firstName.isEmpty ? "Hi, it's Vaani." : "Hi \(firstName), it's Vaani."
        sectionsHeard.append("hello")
        await player.say("\(hi) \(cb.say)")
        // Played again from the history: what she said, but the question was answered (or not) back then.
        if replay != nil {
            if !ended { await player.say(signOff) }
            end()
            return
        }
        if let question = cb.question, !cb.proposalIds.isEmpty, !ended {
            let change = PendingConfirm(ids: cb.proposalIds, summary: question, warning: nil)
            pendingConfirm = change
            for id in change.ids where !drafts.contains(where: { $0.id == id }) {
                drafts.append(Proposal(id: id, tool: "update_event", summary: question, warning: nil, status: "pending", draft: nil))
            }
            await player.say(question)
            // The answer: spoken (live), or the buttons on screen.
            let answer = live != nil ? await nextUtterance(timeout: 14) : await ask(.anything, timeout: 14)
            if ended { saveDrafts(); return }
            if let answer, let yes = Replies.confirmation(answer) {
                await confirm(change, yes)
            } else if let answer, live != nil {
                await agentTurn(answer)
            } else if pendingConfirm != nil {
                pendingConfirm = nil
                await speak("No rush. It's waiting for your OK on screen and in Vaani.")
            }
        }
        if live != nil, !ended {
            await speak("Anything else?")
            await openConversation()
        }
        if !ended { await speak(signOff) }
        saveDrafts()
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
            if let live {
                // The live microphone is already open: the next thing you say is the answer.
                live.hints = hints
                Task {
                    guard token == self.question, self.pending != nil else { return }
                    // The question (and its answer buttons) stays on screen while she listens.
                    let heard = await self.nextUtterance(timeout: timeout, for: question)
                    self.resolve(heard, token: token)
                }
            } else if canListen {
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
        if let waiter = utteranceWaiter {
            utteranceWaiter = nil
            waiter.resume(returning: reply)
            return
        }
        if live != nil, pending == nil {
            queuedUtterance = reply
            return
        }
        listener.cancel()
        resolve(reply)
    }

    /// The Yes / No buttons under a change she read back.
    func answerConfirm(_ yes: Bool) {
        choose(yes ? "yes" : "no")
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

    // MARK: Earpiece or speaker

    /// Muted: she can't hear you until you tap the mic again (the briefing keeps going).
    private(set) var muted = false

    func toggleMute() {
        guard !ended, let live else { return }
        muted.toggle()
        live.muted = muted
        onMute?(muted)
        if muted, readingHeld, !handlingInterruption { resumeReading() }
    }

    /// The Speaker button: switches mid-sentence, like the Phone app.
    func toggleSpeaker() {
        guard !ended else { return }
        onSpeaker.toggle()
        player.setSpeaker(onSpeaker)
        updateProximity()
    }

    /// Keeps the button honest when the route changes elsewhere (AirPods connect, the system call screen's own speaker button).
    private func followRoute() {
        onSpeaker = AppAudio.onSpeaker || (onSpeaker && !AppAudio.onHeadset && !callKit)
        onHeadset = AppAudio.onHeadset
        updateProximity()
        guard routeWatch == nil else { return }
        routeWatch = NotificationCenter.default.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, !self.ended else { return }
                self.onHeadset = AppAudio.onHeadset
                // iOS moved the audio by itself (the mic engine starting, a chapter change): put it back where you chose.
                if !self.onHeadset, !self.callKit, AppAudio.onSpeaker != self.onSpeaker { AppAudio.route(speaker: self.onSpeaker) }
                self.updateProximity()
            }
        }
    }

    /// On the earpiece the screen turns off at your ear (so your cheek doesn't press anything), as in a phone call.
    private func updateProximity() {
        // Talk mode is in the app, looking at the screen: never the proximity sensor.
        UIDevice.current.isProximityMonitoringEnabled = !talk && !ended && !onSpeaker && !onHeadset
    }

    /// Talk mode: a phone call, FaceTime or Siri taking the audio ends the conversation (like any voice
    /// chat), rather than leaving it half-paused with the microphone waiting behind the call.
    private var interruptionWatch: (any NSObjectProtocol)?

    private func endOnInterruption() {
        guard talk, interruptionWatch == nil else { return }
        interruptionWatch = NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
            let type = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init(rawValue:))
            MainActor.assumeIsolated {
                guard let self, type == .began, !self.ended else { return }
                self.end()
            }
        }
    }

    // MARK: The live conversation

    private func startLive() {
        let l = LiveListener()
        l.hints = hintWords(for: .anything)
        l.echo = { [weak self] in self?.herVoice ?? "" }
        l.onEvent = { [weak self] event in self?.liveEvent(event) }
        if l.start() { live = l }
    }

    /// What she's saying now and said in the last few seconds (her voice reaching the microphone).
    private var herVoice: String {
        let recent = herLines.filter { Date().timeIntervalSince($0.at) < 6 }.map(\.text)
        return (recent + [player.caption]).joined(separator: " ")
    }

    private func noteHerLine() {
        let line = player.caption
        guard !line.isEmpty else { return }
        herLines = (herLines.filter { Date().timeIntervalSince($0.at) < 8 } + [(line, Date())]).suffix(4)
    }

    private func liveEvent(_ event: LiveListener.Event) {
        guard !ended else { return }
        switch event {
        case .speechStarted:
            lastHeardAt = .now
            if reading, !readingHeld, player.aside == nil {
                // You started talking over the briefing: she stops to listen.
                readingHeld = true
                pausedBeforeYouSpoke = player.state == .paused
                player.pause()
                player.holding = true
                setStage(.listening(.anything))
                // Only noise (no words came): she carries on, but only after eight quiet seconds
                // since the last thing she heard, so you get time to think and finish.
                Task {
                    while readingHeld, !handlingInterruption, !ended {
                        try? await Task.sleep(for: .seconds(1))
                        let quietFor = Date().timeIntervalSince(lastHeardAt)
                        let stillTalking = live?.transcript.isEmpty == false
                        if stillTalking { lastHeardAt = .now; continue }
                        if quietFor >= 8 { resumeReading(); break }
                    }
                }
            } else if player.aside != nil {
                // You talked over her own line (an answer, a question): she stops mid-word, and the rest of that answer is dropped.
                speechQueue.removeAll()
                turn += 1
                player.cutAside()
                setStage(.listening(.anything))
            }
        case .utterance(let text):
            lastHeardAt = .now
            said = text
            if let waiter = utteranceWaiter {
                utteranceWaiter = nil
                waiter.resume(returning: text)
            } else if reading, !handlingInterruption {
                Task { await handleInterruption(text) }
            } else {
                // You spoke again while she was still working out an answer: that answer is stale now.
                if stage == .thinking {
                    turn += 1
                    speechQueue.removeAll()
                }
                queuedUtterance = text
            }
        }
    }

    /// You cut in during the briefing: handle it, then carry on reading.
    private func handleInterruption(_ text: String) async {
        handlingInterruption = true
        defer { handlingInterruption = false }
        if !readingHeld {
            readingHeld = true
            pausedBeforeYouSpoke = player.state == .paused
            player.pause()
            player.holding = true
        }
        if let command = Replies.command(text) {
            resumeReading(command)
            return
        }
        if Replies.isGoodbye(text) {
            await speak("Okay. Talk soon.")
            end()
            return
        }
        await agentTurn(text)
        guard !ended else { return }
        await speak("Back to your briefing.")
        resumeReading()
    }

    private func resumeReading(_ how: Replies.Command? = nil) {
        guard readingHeld, !ended else { return }
        readingHeld = false
        player.holding = false
        setStage(.talking)
        switch how {
        case .next: player.nextSection()
        case .previous: player.jump(toSection: max(0, player.currentSection - 1))
        case .repeatThat: player.jump(toSection: player.currentSection)
        case .pause: break // stays paused; the play button carries on
        case .slower:
            player.setRate(max(0.8, player.rate - 0.15))
            if !pausedBeforeYouSpoke { player.resume() }
        case .faster:
            player.setRate(min(1.4, player.rate + 0.15))
            if !pausedBeforeYouSpoke { player.resume() }
        case .resume, nil:
            if !pausedBeforeYouSpoke { player.resume() }
        }
    }

    /// After the briefing: ask anything until you say bye, or go quiet.
    private func openConversation() async {
        var quiet = 0
        while !ended {
            guard let text = await nextUtterance(timeout: quiet == 0 ? 12 : 9) else {
                quiet += 1
                if quiet == 1 {
                    await speak("I'm still here if you need anything. Or just say bye.")
                    continue
                }
                await speak("Okay, I'll let you go.")
                return
            }
            quiet = 0
            // "No", "that's all", "bye": the end. "No wait, what's on tomorrow?" isn't.
            if Replies.isGoodbye(text) || (Replies.isDone(text) && text.split(separator: " ").count <= 3) { return }
            if let command = Replies.command(text) {
                switch command {
                case .repeatThat: await speak(lastReply.isEmpty ? "I haven't said anything yet. What would you like to know?" : lastReply)
                case .slower: player.rate = max(0.8, player.rate - 0.15); await speak("Okay, slower.")
                case .faster: player.rate = min(1.4, player.rate + 0.15); await speak("Okay, faster.")
                default: await speak("Sure. What would you like?")
                }
                continue
            }
            await agentTurn(text)
        }
    }

    /// Waits for the next thing you say (or a tap). Nil after `timeout` of silence (longer while you're mid-sentence).
    private func nextUtterance(timeout: Double, for question: Question = .anything) async -> String? {
        if let queued = queuedUtterance {
            queuedUtterance = nil
            return queued
        }
        guard !ended else { return nil }
        setStage(.listening(question))
        updateActivity()
        waiterToken += 1
        let token = waiterToken
        return await withCheckedContinuation { c in
            utteranceWaiter?.resume(returning: nil)
            utteranceWaiter = c
            Task {
                try? await Task.sleep(for: .seconds(timeout))
                // Still talking: give them time to finish.
                for _ in 0..<10 where live?.transcript.isEmpty == false { try? await Task.sleep(for: .seconds(1)) }
                guard token == self.waiterToken, let waiter = self.utteranceWaiter else { return }
                self.utteranceWaiter = nil
                waiter.resume(returning: nil)
            }
        }
    }

    /// One request, and whatever follows from it: a spoken yes or no to a change she read back,
    /// or something else instead (then the change is withdrawn and that's answered).
    private func agentTurn(_ first: String) async {
        var next: String? = first
        while let text = next, !ended {
            next = nil
            if let p = pendingConfirm, let yes = Replies.confirmation(text) {
                await confirm(p, yes)
                return
            }
            await ask(agent: text)
            guard pendingConfirm != nil, !ended else { return }
            // Waiting on a yes. Silence leaves it in your drafts to approve later.
            next = await nextUtterance(timeout: 10)
            if next == nil, pendingConfirm != nil {
                pendingConfirm = nil
                await speak("I'll leave that for now. It's waiting for your OK \(onScreen) and in Vaani.")
            }
        }
    }

    /// Asks the live agent and speaks the answer as it streams in.
    private func ask(agent text: String) async {
        said = text
        workingLabel = nil
        setStage(.thinking)
        updateActivity()
        if demo {
            await speak(talk ? "This is a demo, so I can't do that here. On a paired iPhone I'd do it right now, and read any change back before making it." : "On your real call I'd do that right now, and read any change back before making it.")
            return
        }
        guard let api else { return }
        let myTurn = turn + 1
        turn = myTurn
        let pending = pendingConfirm
        pendingConfirm = nil
        history.append(AgentTurn(role: "user", text: text))
        var reply = ""
        answering = ""
        announced = false
        // Silence for more than a moment feels broken on a call: a short "one moment".
        let filler = Task {
            try? await Task.sleep(for: .seconds(1.4))
            if self.turn == myTurn, self.answering.isEmpty, !self.announced, !self.ended {
                self.announced = true
                self.enqueue(["One moment.", "Let me check.", "Sure, one sec."].randomElement()!)
            }
        }
        do {
            for try await event in api.agent(text, history: Array(history.dropLast().suffix(12)), callID: talk ? nil : briefing?.id, pending: pending, mode: talk ? "talk" : "call") {
                guard turn == myTurn, !ended else { break }
                switch event {
                case .say(let line):
                    reply += "\(line) "
                    answering = reply
                    enqueue(line)
                case .working(let label):
                    workingLabel = label
                    if reply.isEmpty, !announced {
                        announced = true
                        enqueue(label)
                    }
                case .link:
                    // Said in her words; the message itself waits in the chat and the app's lists.
                    break
                case .confirm(let p):
                    pendingConfirm = p
                    for id in p.ids where !drafts.contains(where: { $0.id == id }) {
                        drafts.append(Proposal(id: id, tool: "change", summary: p.summary, warning: p.warning, status: "pending", draft: nil))
                    }
                case .done:
                    break
                }
            }
        } catch is CancellationError {
        } catch VaaniAPI.Failure.offline {
            if turn == myTurn { enqueue("I lost the connection for a second. Could you say that again?") }
        } catch {
            if turn == myTurn { enqueue(error.localizedDescription.count < 140 ? error.localizedDescription : "Sorry, I couldn't do that one.") }
        }
        filler.cancel()
        workingLabel = nil
        await speechIdle()
        let answer = reply.trimmingCharacters(in: .whitespaces)
        if !answer.isEmpty {
            lastReply = answer
            history.append(AgentTurn(role: "assistant", text: answer))
            exchanges.append(.init(said: text, reply: answer))
        }
        if ended { saveDrafts() }
    }

    /// Your yes (or no) to changes she read back.
    private func confirm(_ p: PendingConfirm, _ yes: Bool) async {
        pendingConfirm = nil
        history.append(AgentTurn(role: "user", text: yes ? "Yes, go ahead." : "No, don't."))
        if demo {
            await speak(yes ? "Done." : "Okay, I won't.")
            return
        }
        guard let api else { return }
        setStage(.thinking)
        workingLabel = yes ? "On it" : nil
        do {
            let r = try await api.confirm(p, approve: yes)
            for proposal in r.proposals {
                if let i = drafts.firstIndex(where: { $0.id == proposal.id }) { drafts[i] = proposal } else { drafts.append(proposal) }
            }
            workingLabel = nil
            history.append(AgentTurn(role: "assistant", text: r.say))
            lastReply = r.say
            exchanges.append(.init(said: yes ? "Yes" : "No", reply: r.say))
            await speak(r.say)
        } catch {
            workingLabel = nil
            await speak("I couldn't reach Vaani to do that. It's waiting for your OK \(onScreen).")
        }
        saveDrafts()
    }

    /// Says it after whatever she's already saying.
    private func speak(_ line: String) async {
        enqueue(line)
        await speechIdle()
    }

    private func enqueue(_ line: String) {
        guard !ended, !line.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        speechQueue.append(line)
        guard speaker == nil else { return }
        speaker = Task {
            while !speechQueue.isEmpty, !ended {
                let next = speechQueue.removeFirst()
                setStage(.talking)
                await player.say(next)
            }
            speaker = nil
        }
    }

    private func speechIdle() async {
        while let task = speaker { await task.value }
    }

    /// "Have a great day, Arpit." (or afternoon / evening, by the clock).
    private var signOff: String {
        let h = Calendar.current.component(.hour, from: .now)
        let wish = h < 12 ? "Have a great day" : h < 17 ? "Have a good afternoon" : "Have a good evening"
        return firstName.isEmpty ? "\(wish)." : "\(wish), \(firstName)."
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
        live?.stop()
        UIDevice.current.isProximityMonitoringEnabled = false
        if let routeWatch { NotificationCenter.default.removeObserver(routeWatch) }
        routeWatch = nil
        if let interruptionWatch { NotificationCenter.default.removeObserver(interruptionWatch) }
        interruptionWatch = nil
        speechQueue.removeAll()
        turn += 1
        if let waiter = utteranceWaiter {
            utteranceWaiter = nil
            waiter.resume(returning: nil)
        }
        ended = true
        if talk { Self.talking = false }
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

    /// The call in the history: what was heard, for how long, and what was drafted. (Talk mode has no briefing, so no entry.)
    private func record() {
        guard let b = briefing, startedAt != nil, !demo, replay == nil, !talk else { return }
        BriefingStore.shared.record(b, length: length, heard: sectionsHeard, duration: endedAfter, drafts: drafts, exchanges: exchanges, snoozedTo: snoozedTo)
    }

    /// Drafts decided (or added) in the recap, after the call was saved.
    private func saveDrafts() {
        guard ended, let b = briefing, startedAt != nil, !demo, replay == nil, !talk else { return }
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
