import AVFoundation
import Speech

/// Listening for the whole conversation, like a real call: you can talk any
/// time, including over her. The microphone stays open with the phone's echo
/// cancellation, and anything that matches what she's saying right now is
/// treated as her own voice, not yours. It reports when you start talking (so
/// she can stop) and each thing you say once you pause. On-device speech
/// recognition; nothing is recorded or sent anywhere, only the words.
@MainActor
@Observable
final class LiveListener {
    enum Event {
        /// You started talking (she should stop and listen).
        case speechStarted
        /// What you said, once you paused.
        case utterance(String)
    }

    /// What you're saying right now, live.
    private(set) var transcript = ""
    /// Microphone level, 0...1.
    private(set) var level: Double = 0
    private(set) var running = false

    /// What she's saying right now (and just said), to tell her voice from yours.
    var echo: () -> String = { "" }
    var onEvent: (Event) -> Void = { _ in }
    /// Names and phrases to listen out for ("Priya", "standup").
    var hints: [String] = []
    /// Muted: the microphone stays open (switching it off re-routes the audio) but nothing heard counts.
    var muted = false {
        didSet { if muted { newRequest() } }
    }

    private var engine: AVAudioEngine?
    private var recognizer: SFSpeechRecognizer?
    private var task: SFSpeechRecognitionTask?
    private let box = FeedBox()
    private var watcher: Task<Void, Never>?
    private var announced = false
    private var requestStarted = Date()

    /// Starts listening; false if it can't (no permission, no recognizer, no microphone).
    func start() -> Bool {
        guard !running, Listener.isAuthorized else { return running }
        let locale = Locale.current.language.languageCode == .english ? Locale.current : Locale(identifier: "en-US")
        guard let recognizer = SFSpeechRecognizer(locale: locale) ?? SFSpeechRecognizer(locale: Locale(identifier: "en-US")), recognizer.isAvailable else { return false }
        guard let engine = makeEngine() else { return false }
        self.engine = engine
        self.recognizer = recognizer
        running = true
        newRequest()
        watcher = Task { [weak self] in await self?.watch() }
        observeAudioChanges()
        return true
    }

    /// The microphone with the phone's echo cancellation, feeding whichever recognition is current.
    private func makeEngine() -> AVAudioEngine? {
        let engine = AVAudioEngine()
        let input = engine.inputNode
        // Echo cancellation, so her voice from the speaker isn't heard as yours; and don't turn her down while listening.
        try? input.setVoiceProcessingEnabled(true)
        input.voiceProcessingOtherAudioDuckingConfiguration = .init(enableAdvancedDucking: false, duckingLevel: .min)
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { return nil }
        input.installTap(onBus: 0, bufferSize: 1024, format: format, block: Self.tap(box))
        engine.prepare()
        do { try engine.start() } catch {
            input.removeTap(onBus: 0)
            return nil
        }
        return engine
    }

    // MARK: The microphone changing under it

    private var observers: [any NSObjectProtocol] = []
    private var restarting: Task<Void, Never>?

    /// AirPods connecting or leaving, the car, a phone call or Siri: iOS stops the engine (and changes the
    /// microphone's format). Without a restart the conversation would go deaf, so it starts again.
    private func observeAudioChanges() {
        guard observers.isEmpty else { return }
        let center = NotificationCenter.default
        observers = [
            center.addObserver(forName: .AVAudioEngineConfigurationChange, object: nil, queue: .main) { [weak self] note in
                let from = (note.object as AnyObject?).map(ObjectIdentifier.init)
                MainActor.assumeIsolated {
                    // Only when it actually stopped (iOS stops the engine on a real change).
                    guard let self, let engine = self.engine, from == ObjectIdentifier(engine), !engine.isRunning else { return }
                    self.restart()
                }
            },
            center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
                let type = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init(rawValue:))
                MainActor.assumeIsolated {
                    guard let self, type == .ended, self.engine?.isRunning != true else { return }
                    self.restart()
                }
            },
            center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.restart() }
            },
        ]
    }

    /// A new engine on the current route, a moment after the change settles.
    private func restart() {
        guard running else { return }
        restarting?.cancel()
        restarting = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(250))
            guard let self, !Task.isCancelled, self.running, self.engine?.isRunning != true else { return }
            self.engine?.inputNode.removeTap(onBus: 0)
            self.engine?.stop()
            self.engine = nil
            // Try a few times: right after a route change the input can briefly have no format.
            for attempt in 0..<4 {
                if let engine = self.makeEngine() {
                    self.engine = engine
                    self.newRequest()
                    return
                }
                try? await Task.sleep(for: .milliseconds(300 * (attempt + 1)))
                guard !Task.isCancelled, self.running else { return }
            }
        }
    }

    func stop() {
        guard running else { return }
        running = false
        restarting?.cancel()
        restarting = nil
        observers.forEach { NotificationCenter.default.removeObserver($0) }
        observers = []
        watcher?.cancel()
        watcher = nil
        task?.cancel()
        task = nil
        box.feed?.request.endAudio()
        box.feed = nil
        engine?.inputNode.removeTap(onBus: 0)
        engine?.stop()
        engine = nil
        transcript = ""
        level = 0
    }

    /// A fresh recognition for the next thing you say.
    private func newRequest() {
        task?.cancel()
        box.feed?.request.endAudio()
        guard let recognizer else { return }
        let feed = SpeechFeed()
        feed.request.shouldReportPartialResults = true
        feed.request.contextualStrings = Array(hints.prefix(80))
        feed.request.taskHint = .dictation
        if recognizer.supportsOnDeviceRecognition { feed.request.requiresOnDeviceRecognition = true }
        box.feed = feed
        task = recognizer.recognitionTask(with: feed.request, resultHandler: Listener.handler(feed))
        announced = false
        transcript = ""
        requestStarted = Date()
    }

    private func watch() async {
        while running, !Task.isCancelled {
            try? await Task.sleep(for: .milliseconds(80))
            guard running, let feed = box.feed else { continue }
            if muted {
                transcript = ""
                level = 0
                continue
            }
            let now = feed.snapshot()
            level = level * 0.6 + now.level * 0.4
            let herVoice = echo()
            let yours = Self.yourWords(now.text, echo: herVoice)
            transcript = yours
            if !announced, !yours.isEmpty {
                // Sure it's you: two words she isn't saying, or anything while she's quiet.
                if yours.split(separator: " ").count >= 2 || herVoice.isEmpty {
                    announced = true
                    onEvent(.speechStarted)
                }
            }
            // Two seconds of quiet means you've finished (people pause mid-sentence to think).
            if announced, let changed = now.changedAt, now.final || Date().timeIntervalSince(changed) > 2.0 {
                let said = yours
                newRequest()
                if !said.isEmpty { onEvent(.utterance(said)) }
            } else if (now.failed && Date().timeIntervalSince(requestStarted) > 1) || (!announced && Date().timeIntervalSince(requestStarted) > 45) {
                // (A recognizer that fails straight away, in the background say, isn't restarted in a tight loop.)
                // The recognizer gave up, or a long quiet stretch: start a fresh one.
                newRequest()
            }
        }
    }

    /// Words that lead into what you say, kept even though she may have said them too ("what", "wait").
    nonisolated private static let leadWords: Set<String> = ["what", "when", "where", "who", "how", "why", "wait", "can", "could", "is", "are", "do", "did", "move", "reply", "send", "cancel", "no", "yes", "stop", "hey", "tell", "read", "and", "but", "sorry", "actually", "email", "call"]

    /// What you said, without her own words picked up from the speaker: everything from the
    /// first word she isn't saying (and the lead-in word just before it).
    nonisolated static func yourWords(_ heard: String, echo: String) -> String {
        let words = heard.split(separator: " ").map(String.init)
        guard !words.isEmpty else { return "" }
        let hers = Set(echo.lowercased().split { !$0.isLetter && !$0.isNumber && $0 != "'" }.map(String.init))
        guard !hers.isEmpty else { return heard.trimmingCharacters(in: .whitespaces) }
        let key = { (w: String) in w.lowercased().trimmingCharacters(in: .punctuationCharacters) }
        guard var first = words.firstIndex(where: { !hers.contains(key($0)) }) else { return "" }
        if first > 0, leadWords.contains(key(words[first - 1])) { first -= 1 }
        return words[first...].joined(separator: " ")
    }

    nonisolated private static func tap(_ box: FeedBox) -> AVAudioNodeTapBlock {
        { buffer, _ in box.feed?.append(buffer) }
    }
}

/// The recognition the audio goes to right now, swapped for each thing you say.
private nonisolated final class FeedBox: @unchecked Sendable {
    private let lock = NSLock()
    private var current: SpeechFeed?

    var feed: SpeechFeed? {
        get { lock.withLock { current } }
        set { lock.withLock { current = newValue } }
    }
}
