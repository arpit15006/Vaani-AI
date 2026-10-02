import AVFoundation

/// A sentence in the realistic voice: MP3, and where each word starts.
nonisolated struct CloudClip: Sendable {
    struct Word: Decodable, Sendable {
        /// Start, in seconds.
        let t: Double
        /// Where the word is in the sentence (UTF-16, like NSRange).
        let i: Int
        let n: Int
    }

    let audio: Data
    let words: [Word]
}

/// The realistic voice (ElevenLabs, through Vaani's server), behind the same
/// interface as AVSpeechSynthesizer: the briefing player queues utterances and
/// gets the same start / word / finish / cancel callbacks, so captions, pauses,
/// questions and interruptions work unchanged. The next sentences are fetched
/// while one plays. If a sentence can't be fetched (no credits, no network),
/// that sentence and the rest of the call switch to the device voice.
nonisolated final class CloudSynthesizer: AVSpeechSynthesizer, @unchecked Sendable {
    typealias Fetch = @Sendable (String) async throws -> CloudClip

    private let fetch: Fetch
    private let fallback = AVSpeechSynthesizer()
    private var relay: Relay?
    private var queue: [AVSpeechUtterance] = []
    private var clips: [ObjectIdentifier: Task<CloudClip?, Never>] = [:]
    private var current: AVSpeechUtterance?
    private var player: AVAudioPlayer?
    private var runner: Task<Void, Never>?
    private var held = false
    /// Switched to the device voice for the rest of the call.
    private(set) var failedOver = false
    /// Called once, when it switches to the device voice.
    var onFailover: (@MainActor () -> Void)?

    init(fetch: @escaping Fetch) {
        self.fetch = fetch
        super.init()
        fallback.usesApplicationAudioSession = true
    }

    override var isPaused: Bool { failedOver ? fallback.isPaused : held && current != nil }
    override var isSpeaking: Bool { failedOver ? fallback.isSpeaking : current != nil || !queue.isEmpty }

    override func speak(_ utterance: AVSpeechUtterance) {
        if failedOver {
            fallback.speak(utterance)
            return
        }
        queue.append(utterance)
        prefetch()
        // Everything here runs on the main thread (the player calls in from there).
        nonisolated(unsafe) let this = self
        if runner == nil { runner = Task { @MainActor in await this.drain() } }
    }

    @discardableResult
    override func stopSpeaking(at boundary: AVSpeechBoundary) -> Bool {
        let was = current
        queue.removeAll()
        for task in clips.values { task.cancel() }
        clips.removeAll()
        current = nil
        held = false
        player?.stop()
        player = nil
        let fallbackWas = fallback.stopSpeaking(at: boundary)
        if let was { delegate?.speechSynthesizer?(self, didCancel: was) }
        return was != nil || fallbackWas
    }

    @discardableResult
    override func pauseSpeaking(at boundary: AVSpeechBoundary) -> Bool {
        if failedOver { return fallback.pauseSpeaking(at: boundary) }
        guard current != nil else { return false }
        held = true
        player?.pause()
        return true
    }

    @discardableResult
    override func continueSpeaking() -> Bool {
        if failedOver { return fallback.continueSpeaking() }
        guard held else { return false }
        held = false
        player?.play()
        return true
    }

    // MARK: Playing

    /// The next sentences are fetched while one plays (four at a time, in parallel: each is a
    /// round trip to the server and ElevenLabs, longer than a short sentence takes to say).
    private func prefetch() {
        for u in queue.prefix(4) where clips[ObjectIdentifier(u)] == nil {
            let text = u.speechString
            let fetch = self.fetch
            clips[ObjectIdentifier(u)] = Task { try? await fetch(text) }
        }
    }

    @MainActor
    private func drain() async {
        while !queue.isEmpty, !failedOver {
            let u = queue.removeFirst()
            current = u
            prefetch()
            let pending = clips[ObjectIdentifier(u)] ?? { let fetch = self.fetch; let text = u.speechString; return Task { try? await fetch(text) } }()
            let clip = await pending.value
            clips[ObjectIdentifier(u)] = nil
            guard current === u else { continue } // stopped while it was being fetched
            guard let clip, let p = try? AVAudioPlayer(data: clip.audio) else {
                failOver(from: u)
                break
            }
            if u.preUtteranceDelay > 0 {
                try? await Task.sleep(for: .seconds(u.preUtteranceDelay))
                guard current === u else { continue }
            }
            // The speed setting, as on the device voice (its rate is the default times 0.97 times the setting).
            p.enableRate = true
            p.rate = min(2, max(0.5, u.rate / (AVSpeechUtteranceDefaultSpeechRate * 0.97)))
            p.prepareToPlay()
            player = p
            // It can't play at all (the audio session isn't usable): the device voice takes over.
            if !held, !p.play() {
                player = nil
                failOver(from: u)
                break
            }
            delegate?.speechSynthesizer?(self, didStart: u)

            var next = 0
            var heard: TimeInterval = 0
            while current === u {
                if p.isPlaying {
                    heard = max(heard, p.currentTime)
                } else if !held {
                    // Stopped short of the end without a pause: iOS cut the audio (a phone call, Siri)
                    // before the interruption reached the player. Hold here, as a pause, until it's resumed.
                    guard heard < p.duration - 0.25 else { break }
                    held = true
                }
                while next < clip.words.count, clip.words[next].t <= p.currentTime {
                    let w = clip.words[next]
                    delegate?.speechSynthesizer?(self, willSpeakRangeOfSpeechString: NSRange(location: w.i, length: w.n), utterance: u)
                    next += 1
                }
                try? await Task.sleep(for: .milliseconds(30))
            }
            guard current === u else { continue }
            if u.postUtteranceDelay > 0 {
                try? await Task.sleep(for: .seconds(u.postUtteranceDelay))
                guard current === u else { continue }
            }
            current = nil
            player = nil
            delegate?.speechSynthesizer?(self, didFinish: u)
        }
        runner = nil
    }

    /// This sentence and everything after it, in the device voice (its callbacks look like ours).
    @MainActor
    private func failOver(from u: AVSpeechUtterance) {
        failedOver = true
        current = nil
        let rest = [u] + queue
        queue.removeAll()
        for task in clips.values { task.cancel() }
        clips.removeAll()
        let relay = Relay(owner: self)
        self.relay = relay
        fallback.delegate = relay
        for x in rest { fallback.speak(x) }
        if held { fallback.pauseSpeaking(at: .immediate) }
        onFailover?()
    }

    /// Passes the device voice's callbacks on, as if they came from the realistic voice.
    private final class Relay: NSObject, AVSpeechSynthesizerDelegate, @unchecked Sendable {
        weak var owner: CloudSynthesizer?

        init(owner: CloudSynthesizer) {
            self.owner = owner
        }

        func speechSynthesizer(_ s: AVSpeechSynthesizer, didStart u: AVSpeechUtterance) {
            guard let owner else { return }
            owner.delegate?.speechSynthesizer?(owner, didStart: u)
        }

        func speechSynthesizer(_ s: AVSpeechSynthesizer, willSpeakRangeOfSpeechString range: NSRange, utterance u: AVSpeechUtterance) {
            guard let owner else { return }
            owner.delegate?.speechSynthesizer?(owner, willSpeakRangeOfSpeechString: range, utterance: u)
        }

        func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish u: AVSpeechUtterance) {
            guard let owner else { return }
            owner.delegate?.speechSynthesizer?(owner, didFinish: u)
        }

        func speechSynthesizer(_ s: AVSpeechSynthesizer, didCancel u: AVSpeechUtterance) {
            guard let owner else { return }
            owner.delegate?.speechSynthesizer?(owner, didCancel: u)
        }
    }
}
