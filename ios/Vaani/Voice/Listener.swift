import AVFoundation
import Speech

/// Listens for a short spoken answer on the call: on-device speech
/// recognition, ending a moment after you stop talking. Nothing is recorded
/// or sent anywhere; only the words come back.
@MainActor
@Observable
final class Listener {
    enum Outcome: Equatable {
        case heard(String)
        /// Nothing said in time, or listening was cut short (a tap).
        case silence
        /// No microphone or recognizer right now: the question needs its buttons.
        case unavailable
    }

    /// What's been heard so far, live.
    private(set) var transcript = ""
    /// Microphone level, 0...1, for the listening ring.
    private(set) var level: Double = 0
    private(set) var isListening = false

    private var engine: AVAudioEngine?
    private var task: SFSpeechRecognitionTask?
    private var feed: SpeechFeed?
    /// Bumped by every listen and every cancel: a listen carries on only while it's the latest.
    private var generation = 0

    static var isAuthorized: Bool {
        SFSpeechRecognizer.authorizationStatus() == .authorized && AVAudioApplication.shared.recordPermission == .granted
    }

    static var isDenied: Bool {
        SFSpeechRecognizer.authorizationStatus() == .denied || SFSpeechRecognizer.authorizationStatus() == .restricted || AVAudioApplication.shared.recordPermission == .denied
    }

    /// Asks for the microphone and speech recognition (once; afterwards it's in Settings).
    static func requestPermission() async -> Bool {
        let mic = await AVAudioApplication.requestRecordPermission()
        let speech = await speechPermission()
        return mic && speech
    }

    /// iOS answers the speech-recognition prompt on a background thread, so the callback
    /// must not be tied to the main thread (Swift would stop the app there).
    private nonisolated static func speechPermission() async -> Bool {
        await withCheckedContinuation { (c: CheckedContinuation<Bool, Never>) in
            SFSpeechRecognizer.requestAuthorization { status in c.resume(returning: status == .authorized) }
        }
    }

    /// The words said, silence if nothing was said within `timeout`, or unavailable when listening isn't possible.
    /// Ends 1.2 seconds after the speaker stops, or after `maxLength`.
    func listen(timeout: Double = 6, maxLength: Double = 14, hints: [String] = []) async -> Outcome {
        generation += 1
        let mine = generation
        guard Self.isAuthorized else { return .unavailable }
        // A previous answer that was cut short (a tap) finishes tidying up first.
        await idle()
        guard mine == generation else { return .silence }
        let locale = Locale.current.language.languageCode == .english ? Locale.current : Locale(identifier: "en-US")
        guard let recognizer = SFSpeechRecognizer(locale: locale) ?? SFSpeechRecognizer(locale: Locale(identifier: "en-US")), recognizer.isAvailable else { return .unavailable }

        let feed = SpeechFeed()
        feed.request.shouldReportPartialResults = true
        feed.request.contextualStrings = Array(hints.prefix(80))
        feed.request.taskHint = .dictation
        if recognizer.supportsOnDeviceRecognition { feed.request.requiresOnDeviceRecognition = true }

        let engine = AVAudioEngine()
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { return .unavailable }
        input.installTap(onBus: 0, bufferSize: 1024, format: format, block: Self.tap(feed))
        engine.prepare()
        do { try engine.start() } catch {
            input.removeTap(onBus: 0)
            return .unavailable
        }
        self.engine = engine
        self.feed = feed
        task = recognizer.recognitionTask(with: feed.request, resultHandler: Self.handler(feed))
        transcript = ""
        level = 0
        isListening = true
        defer { finish() }

        let began = Date()
        while mine == generation {
            try? await Task.sleep(for: .milliseconds(80))
            let now = feed.snapshot()
            transcript = now.text
            level = level * 0.6 + now.level * 0.4
            if now.final || now.failed { break }
            let elapsed = Date().timeIntervalSince(began)
            if let changed = now.changedAt {
                if Date().timeIntervalSince(changed) > 1.2 || elapsed > maxLength { break }
            } else if elapsed > timeout {
                break
            }
        }
        let heard = feed.snapshot().text.trimmingCharacters(in: .whitespacesAndNewlines)
        return mine != generation || heard.isEmpty ? .silence : .heard(heard)
    }

    /// Stops listening now (a button was tapped instead, or the call ended).
    func cancel() {
        generation += 1
    }

    /// Returns once the microphone is off.
    func idle() async {
        while isListening { try? await Task.sleep(for: .milliseconds(40)) }
    }

    private func finish() {
        feed?.request.endAudio()
        task?.cancel()
        engine?.inputNode.removeTap(onBus: 0)
        engine?.stop()
        engine = nil
        task = nil
        feed = nil
        isListening = false
        level = 0
    }

    // Built outside the main actor: the audio and speech callbacks run on their own threads.
    nonisolated static func tap(_ feed: SpeechFeed) -> AVAudioNodeTapBlock {
        { buffer, _ in feed.append(buffer) }
    }

    nonisolated static func handler(_ feed: SpeechFeed) -> (SFSpeechRecognitionResult?, (any Error)?) -> Void {
        { result, error in feed.update(result, error) }
    }
}

/// The audio going in and the words coming out, shared between the audio
/// thread, the recognizer and the main actor (read by polling, under a lock).
nonisolated final class SpeechFeed: @unchecked Sendable {
    let request = SFSpeechAudioBufferRecognitionRequest()
    private let lock = NSLock()
    private var text = ""
    private var final = false
    private var failed = false
    private var changedAt: Date?
    private var level: Double = 0

    func append(_ buffer: AVAudioPCMBuffer) {
        request.append(buffer)
        guard let samples = buffer.floatChannelData?[0] else { return }
        let n = Int(buffer.frameLength)
        guard n > 0 else { return }
        var sum: Float = 0
        for i in 0..<n { sum += samples[i] * samples[i] }
        let rms = sqrt(sum / Float(n))
        // Roughly -50 dB..-10 dB mapped to 0...1.
        let db = 20 * log10(max(rms, 0.000_01))
        let value = Double(min(1, max(0, (db + 50) / 40)))
        lock.withLock { level = value }
    }

    func update(_ result: SFSpeechRecognitionResult?, _ error: (any Error)?) {
        lock.withLock {
            if let result {
                let t = result.bestTranscription.formattedString
                if t != text {
                    text = t
                    changedAt = Date()
                }
                if result.isFinal { final = true }
            } else if error != nil {
                failed = true
            }
        }
    }

    func snapshot() -> (text: String, final: Bool, failed: Bool, changedAt: Date?, level: Double) {
        lock.withLock { (text, final, failed, changedAt, level) }
    }
}
