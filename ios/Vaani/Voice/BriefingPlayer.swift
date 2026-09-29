import AVFoundation
import MediaPlayer
import NaturalLanguage
import SwiftUI

/// Speaks the briefing with the best voice on the phone: sentence by sentence,
/// with the word being spoken exposed for captions and the orb, chapters you
/// can jump between, and lock-screen controls. Keeps talking when the phone locks.
///
/// The call is a conversation, so it speaks in parts: `play()` reads the
/// loaded chapters and returns when they're done; `say()` speaks one line of
/// her own (a question, an answer) and returns when it's said.
@MainActor
@Observable
final class BriefingPlayer: NSObject, AVSpeechSynthesizerDelegate {
    enum State: Equatable { case idle, speaking, paused, finished }

    struct Line: Equatable {
        let section: Int
        let text: String
        let startsSection: Bool
    }

    private(set) var sections: [Briefing.Section] = []
    private(set) var lines: [Line] = []
    private(set) var lineIndex = 0
    /// The word being spoken, within the current line (or the aside).
    private(set) var spokenRange: NSRange?
    private(set) var lastWord: (at: Date, weight: Double)?
    private(set) var state: State = .idle
    /// A line of her own (a question or an answer) while it's being said.
    private(set) var aside: String?
    var rate: Double = UserDefaults.standard.object(forKey: "vaani.rate") as? Double ?? 1 {
        didSet { UserDefaults.standard.set(rate, forKey: "vaani.rate") }
    }

    var currentLine: Line? { lines[safe: lineIndex] }
    var currentSection: Int { currentLine?.section ?? 0 }
    var progress: Double { lines.isEmpty ? 0 : Double(lineIndex) / Double(lines.count) }
    /// The caption to show: her aside, or the sentence of the briefing.
    var caption: String { aside ?? currentLine?.text ?? "" }

    /// Called whenever a new sentence starts (for the Live Activity).
    var onLine: (() -> Void)?
    private var inCall = false
    private let synth = AVSpeechSynthesizer()
    /// Her own lines, spoken over a paused briefing.
    private let asideSynth = AVSpeechSynthesizer()
    private let previewSynth = AVSpeechSynthesizer()
    /// Utterance -> line index, for the current generation only (skips cancel the rest).
    private var queued: [ObjectIdentifier: Int] = [:]
    private var asideID: ObjectIdentifier?
    private var playing: CheckedContinuation<Void, Never>?
    private var saying: CheckedContinuation<Void, Never>?
    /// After stop(): nothing more is said on this call.
    private var stopped = false
    private var pausedFrom: State = .speaking

    /// Talking right now (the briefing or one of her lines), for the orb.
    var isTalking: Bool { state == .speaking || (aside != nil && state != .paused) }

    override init() {
        super.init()
        synth.delegate = self
        asideSynth.delegate = self
    }

    func load(_ briefing: Briefing) {
        load(sections: briefing.spokenSections)
    }

    func load(sections: [Briefing.Section]) {
        self.sections = sections
        lines = sections.enumerated().flatMap { index, section in
            Self.sentences(section.text).enumerated().map { i, s in Line(section: index, text: s, startsSection: i == 0) }
        }
        lineIndex = 0
        spokenRange = nil
        state = .idle
    }

    static func sentences(_ text: String) -> [String] {
        let tokenizer = NLTokenizer(unit: .sentence)
        tokenizer.string = text
        var out: [String] = []
        tokenizer.enumerateTokens(in: text.startIndex..<text.endIndex) { range, _ in
            let s = text[range].trimmingCharacters(in: .whitespacesAndNewlines)
            if !s.isEmpty { out.append(s) }
            return true
        }
        return out.isEmpty ? [text] : out
    }

    // MARK: Playback

    /// In a call, CallKit owns the audio session and the lock-screen controls; outside one, Vaani does.
    func prepare(inCall: Bool = false, listening: Bool = false) {
        self.inCall = inCall
        stopped = false
        synth.usesApplicationAudioSession = true
        asideSynth.usesApplicationAudioSession = true
        if !inCall {
            activateAudio(listening: listening)
            setUpRemoteCommands()
        }
    }

    /// Reads the loaded chapters from the start; returns when they're done or the call stops.
    func play() async {
        guard !stopped else { return }
        await withCheckedContinuation { c in
            playing?.resume()
            playing = c
            speak(from: 0)
        }
    }

    /// Says one line of her own and returns once it's said. Pauses the briefing while it does.
    func say(_ text: String) async {
        guard !stopped else { return }
        let resume = state == .speaking
        if resume { synth.pauseSpeaking(at: .word) }
        await withCheckedContinuation { c in
            saying?.resume()
            saying = c
            asideSynth.stopSpeaking(at: .immediate)
            let u = utterance(text)
            asideID = ObjectIdentifier(u)
            aside = text
            spokenRange = nil
            asideSynth.speak(u)
            onLine?()
        }
        aside = nil
        spokenRange = nil
        if resume, state == .speaking { synth.continueSpeaking() }
    }

    func togglePause() {
        switch state {
        case .paused:
            resume()
        case .speaking, .idle:
            pause()
        case .finished:
            break
        }
        updateNowPlaying()
    }

    func pause() {
        guard state != .paused, state == .speaking || aside != nil else { return }
        pausedFrom = state
        synth.pauseSpeaking(at: .word)
        if aside != nil { asideSynth.pauseSpeaking(at: .word) }
        state = .paused
    }

    func resume() {
        guard state == .paused else { return }
        state = pausedFrom
        if state == .speaking { synth.continueSpeaking() }
        if asideSynth.isPaused { asideSynth.continueSpeaking() }
    }

    func jump(toSection index: Int) {
        guard let line = lines.firstIndex(where: { $0.section == index }) else { return }
        speak(from: line)
    }

    func nextSection() {
        let next = currentSection + 1
        if next < sections.count { jump(toSection: next) } else { endPart() }
    }

    /// A new speed applies from the current sentence.
    func setRate(_ value: Double) {
        rate = value
        if state == .speaking, aside == nil { speak(from: lineIndex) }
    }

    /// Stops everything: whoever is waiting for a part or a line carries on at once.
    func stop(inCall: Bool? = nil) {
        stopped = true
        queued.removeAll()
        synth.stopSpeaking(at: .immediate)
        asideSynth.stopSpeaking(at: .immediate)
        state = .finished
        spokenRange = nil
        aside = nil
        playing?.resume()
        playing = nil
        saying?.resume()
        saying = nil
        guard !(inCall ?? self.inCall) else { return }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    /// The chapters are done (or skipped past the last one).
    private func endPart() {
        queued.removeAll()
        synth.stopSpeaking(at: .immediate)
        lineIndex = max(0, lines.count - 1)
        spokenRange = nil
        state = .idle
        playing?.resume()
        playing = nil
    }

    private func utterance(_ text: String) -> AVSpeechUtterance {
        let u = AVSpeechUtterance(string: text)
        u.voice = VoiceCatalog.voice(VoiceCatalog.current)
        u.rate = AVSpeechUtteranceDefaultSpeechRate * Float(0.97 * rate)
        u.pitchMultiplier = 1.0
        u.postUtteranceDelay = 0.1
        return u
    }

    private func speak(from index: Int) {
        queued.removeAll()
        synth.stopSpeaking(at: .immediate)
        guard index < lines.count else {
            endPart()
            return
        }
        lineIndex = index
        spokenRange = nil
        for i in index..<lines.count {
            let u = utterance(lines[i].text)
            u.preUtteranceDelay = lines[i].startsSection && i != index ? 0.5 : 0
            queued[ObjectIdentifier(u)] = i
            synth.speak(u)
        }
        state = .speaking
        updateNowPlaying()
    }

    /// "Good morning. This is how I'll sound at six."
    func preview(_ option: VoiceOption) {
        previewSynth.stopSpeaking(at: .immediate)
        activateAudio(listening: false)
        let u = AVSpeechUtterance(string: "Good morning. This is how I'll sound when I call you tomorrow.")
        u.voice = VoiceCatalog.voice(option)
        u.rate = AVSpeechUtteranceDefaultSpeechRate * Float(0.97 * rate)
        previewSynth.speak(u)
    }

    // MARK: Speech callbacks (they can arrive off the main thread)

    nonisolated func speechSynthesizer(_ s: AVSpeechSynthesizer, didStart utterance: AVSpeechUtterance) {
        let id = ObjectIdentifier(utterance)
        Task { @MainActor in
            guard let index = self.queued[id] else { return }
            self.lineIndex = index
            self.spokenRange = nil
            self.updateNowPlaying()
            self.onLine?()
        }
    }

    nonisolated func speechSynthesizer(_ s: AVSpeechSynthesizer, willSpeakRangeOfSpeechString range: NSRange, utterance: AVSpeechUtterance) {
        let id = ObjectIdentifier(utterance)
        Task { @MainActor in
            guard self.queued[id] != nil || self.asideID == id else { return }
            self.spokenRange = range
            // Longer words make a bigger pulse, so the orb follows the rhythm of speech.
            self.lastWord = (Date(), min(1, 0.45 + Double(range.length) / 12))
        }
    }

    nonisolated func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        let id = ObjectIdentifier(utterance)
        Task { @MainActor in
            if self.asideID == id {
                self.asideID = nil
                self.saying?.resume()
                self.saying = nil
                return
            }
            guard let index = self.queued.removeValue(forKey: id) else { return }
            if index == self.lines.count - 1 { self.endPart() }
        }
    }

    nonisolated func speechSynthesizer(_ s: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        let id = ObjectIdentifier(utterance)
        Task { @MainActor in
            guard self.asideID == id else { return }
            self.asideID = nil
            self.saying?.resume()
            self.saying = nil
        }
    }

    // MARK: Audio session and lock screen

    /// Listening for answers needs the microphone too; the speaker stays loud either way.
    private func activateAudio(listening: Bool) {
        let session = AVAudioSession.sharedInstance()
        if listening {
            try? session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothA2DP, .duckOthers])
        } else {
            try? session.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
        }
        try? session.setActive(true)
    }

    private var remoteReady = false
    private func setUpRemoteCommands() {
        guard !remoteReady else { return }
        remoteReady = true
        let center = MPRemoteCommandCenter.shared()
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            self?.togglePause()
            return .success
        }
        center.playCommand.addTarget { [weak self] _ in
            if self?.state == .paused { self?.togglePause() }
            return .success
        }
        center.pauseCommand.addTarget { [weak self] _ in
            if self?.state == .speaking { self?.togglePause() }
            return .success
        }
        center.nextTrackCommand.addTarget { [weak self] _ in
            self?.nextSection()
            return .success
        }
        center.previousTrackCommand.addTarget { [weak self] _ in
            guard let self else { return .commandFailed }
            self.jump(toSection: self.currentSection)
            return .success
        }
    }

    private func updateNowPlaying() {
        guard !inCall, let section = sections[safe: currentSection] else { return }
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: section.title,
            MPMediaItemPropertyArtist: "Vaani",
            MPMediaItemPropertyAlbumTitle: "Morning briefing",
            MPNowPlayingInfoPropertyPlaybackRate: state == .speaking ? 1.0 : 0.0,
            MPNowPlayingInfoPropertyPlaybackProgress: progress,
        ]
        if let icon = UIImage(named: "AppIcon") {
            info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: icon.size) { _ in icon }
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }
}
