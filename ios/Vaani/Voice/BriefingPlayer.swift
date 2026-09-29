import AVFoundation
import MediaPlayer
import NaturalLanguage
import SwiftUI

/// Speaks the briefing with the best voice on the phone: sentence by sentence,
/// with the word being spoken exposed for captions and the orb, chapters you
/// can jump between, and lock-screen controls. Keeps talking when the phone locks.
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
    /// The word being spoken, within the current line.
    private(set) var spokenRange: NSRange?
    private(set) var lastWord: (at: Date, weight: Double)?
    private(set) var state: State = .idle
    var rate: Double = UserDefaults.standard.object(forKey: "vaani.rate") as? Double ?? 1 {
        didSet { UserDefaults.standard.set(rate, forKey: "vaani.rate") }
    }

    var currentLine: Line? { lines[safe: lineIndex] }
    var currentSection: Int { currentLine?.section ?? 0 }
    var progress: Double { lines.isEmpty ? 0 : Double(lineIndex) / Double(lines.count) }

    private let synth = AVSpeechSynthesizer()
    private let previewSynth = AVSpeechSynthesizer()
    /// Utterance -> line index, for the current generation only (skips cancel the rest).
    private var queued: [ObjectIdentifier: Int] = [:]

    override init() {
        super.init()
        synth.delegate = self
    }

    func load(_ briefing: Briefing) {
        sections = briefing.spokenSections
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

    func start() {
        activateAudio()
        setUpRemoteCommands()
        speak(from: 0)
    }

    func togglePause() {
        switch state {
        case .speaking:
            synth.pauseSpeaking(at: .word)
            state = .paused
        case .paused:
            synth.continueSpeaking()
            state = .speaking
        case .finished:
            speak(from: 0)
        case .idle:
            start()
        }
        updateNowPlaying()
    }

    func jump(toSection index: Int) {
        guard let line = lines.firstIndex(where: { $0.section == index }) else { return }
        speak(from: line)
    }

    func nextSection() {
        let next = currentSection + 1
        if next < sections.count { jump(toSection: next) } else { stop() }
    }

    /// A new speed applies from the current sentence.
    func setRate(_ value: Double) {
        rate = value
        if state == .speaking { speak(from: lineIndex) }
    }

    func stop() {
        queued.removeAll()
        synth.stopSpeaking(at: .immediate)
        state = .finished
        spokenRange = nil
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func speak(from index: Int) {
        queued.removeAll()
        synth.stopSpeaking(at: .immediate)
        guard index < lines.count else {
            state = .finished
            return
        }
        lineIndex = index
        spokenRange = nil
        let voice = VoiceCatalog.voice(VoiceCatalog.current)
        for i in index..<lines.count {
            let u = AVSpeechUtterance(string: lines[i].text)
            u.voice = voice
            u.rate = AVSpeechUtteranceDefaultSpeechRate * Float(0.97 * rate)
            u.pitchMultiplier = 1.0
            u.preUtteranceDelay = lines[i].startsSection && i != index ? 0.5 : 0
            u.postUtteranceDelay = 0.1
            queued[ObjectIdentifier(u)] = i
            synth.speak(u)
        }
        state = .speaking
        updateNowPlaying()
    }

    /// "Good morning. This is how I'll sound at six."
    func preview(_ option: VoiceOption) {
        previewSynth.stopSpeaking(at: .immediate)
        activateAudio()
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
        }
    }

    nonisolated func speechSynthesizer(_ s: AVSpeechSynthesizer, willSpeakRangeOfSpeechString range: NSRange, utterance: AVSpeechUtterance) {
        let id = ObjectIdentifier(utterance)
        Task { @MainActor in
            guard self.queued[id] != nil else { return }
            self.spokenRange = range
            // Longer words make a bigger pulse, so the orb follows the rhythm of speech.
            self.lastWord = (Date(), min(1, 0.45 + Double(range.length) / 12))
        }
    }

    nonisolated func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        let id = ObjectIdentifier(utterance)
        Task { @MainActor in
            guard let index = self.queued.removeValue(forKey: id) else { return }
            if index == self.lines.count - 1 { self.stop() }
        }
    }

    // MARK: Audio session and lock screen

    private func activateAudio() {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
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
        guard let section = sections[safe: currentSection] else { return }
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
