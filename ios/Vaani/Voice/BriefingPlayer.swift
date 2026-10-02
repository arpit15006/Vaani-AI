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
    /// A question is on over the paused reading: chapters, skips and play wait until it's answered.
    var holding = false
    private var inCall = false
    /// Heard on the loudspeaker (true) or the earpiece at the top (false).
    private(set) var speaker = false

    /// Switches between the earpiece and the loudspeaker, mid-sentence.
    func setSpeaker(_ on: Bool) {
        speaker = on
        AppAudio.route(speaker: on)
    }

    /// The realistic voice for this call: set before prepare() to use it instead of the device voice.
    var cloud: CloudSynthesizer.Fetch?
    /// Speaking in the realistic voice right now (false once it has fallen back to the device voice).
    private(set) var realistic = false
    private var synth = AVSpeechSynthesizer()
    /// Her own lines, spoken over a paused briefing.
    private var asideSynth = AVSpeechSynthesizer()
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
        let sections = sections.filter { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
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
        let whole = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return out.isEmpty && !whole.isEmpty ? [whole] : out
    }

    // MARK: Playback

    /// In a call, CallKit owns the audio session and the lock-screen controls; outside one, Vaani does.
    func prepare(inCall: Bool = false, speaker: Bool = false) {
        self.inCall = inCall
        self.speaker = speaker
        stopped = false
        if let cloud, !(synth is CloudSynthesizer) {
            // Her lines and the briefing both in the realistic voice; each falls back to the device voice on its own if it must.
            let reading = CloudSynthesizer(fetch: cloud)
            let lines = CloudSynthesizer(fetch: cloud)
            let fellBack: @MainActor () -> Void = { [weak self] in self?.realistic = false }
            reading.onFailover = fellBack
            lines.onFailover = fellBack
            synth = reading
            asideSynth = lines
            synth.delegate = self
            asideSynth.delegate = self
            realistic = true
        }
        synth.usesApplicationAudioSession = true
        asideSynth.usesApplicationAudioSession = true
        if !inCall {
            activateAudio()
            setUpRemoteCommands()
        }
        // Earpiece or speaker (a system call starts on the earpiece; this switches it if you prefer the speaker).
        AppAudio.route(speaker: speaker)
        observeInterruptions()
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
        guard !stopped, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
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
            if !holding { resume() }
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
        guard state == .paused, !stopped else { return }
        state = pausedFrom
        if state == .speaking {
            // An interruption (a phone call, Siri) can stop the voice instead of pausing it: start the sentence again.
            if synth.isPaused { synth.continueSpeaking() } else if !synth.isSpeaking { speak(from: lineIndex) }
        }
        if asideSynth.isPaused { asideSynth.continueSpeaking() } else if aside != nil, !asideSynth.isSpeaking { finishAside() }
    }

    /// The chapters can be moved through only while they're being read (not during a question, or after the call).
    private var canMove: Bool { !stopped && playing != nil && !holding }

    func jump(toSection index: Int) {
        guard canMove, let line = lines.firstIndex(where: { $0.section == index }) else { return }
        speak(from: line)
    }

    func nextSection() {
        guard canMove else { return }
        let next = currentSection + 1
        if next < sections.count { jump(toSection: next) } else { endPart() }
    }

    /// A new speed applies from the current sentence.
    func setRate(_ value: Double) {
        rate = value
        if canMove, state == .speaking, aside == nil { speak(from: lineIndex) }
    }

    /// Stops everything: whoever is waiting for a part or a line carries on at once.
    /// `releasing: false` keeps the audio session for now (the microphone is still closing); `releaseAudio()` follows.
    func stop(inCall: Bool? = nil, releasing: Bool = true) {
        stopped = true
        holding = false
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
        if let inCall { self.inCall = inCall }
        removeRemoteCommands()
        if let interruptions {
            NotificationCenter.default.removeObserver(interruptions)
            self.interruptions = nil
        }
        if releasing { releaseAudio() }
    }

    /// Lets other apps' audio back up (outside a system call, which releases its own).
    func releaseAudio() {
        guard !inCall else { return }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        AppAudio.release()
    }

    /// You started talking over her own line: it stops mid-word, and whoever waits for it carries on.
    func cutAside() {
        guard aside != nil else { return }
        finishAside()
    }

    /// Her line is over (or can't go on): whoever waits for it carries on.
    private func finishAside() {
        asideSynth.stopSpeaking(at: .immediate)
        asideID = nil
        aside = nil
        saying?.resume()
        saying = nil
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

    func stopPreview() {
        previewSynth.stopSpeaking(at: .immediate)
    }

    /// "Good morning. This is how I'll sound at six."
    func preview(_ option: VoiceOption) {
        previewSynth.stopSpeaking(at: .immediate)
        AppAudio.use(.playback, mode: .spokenAudio, options: [.duckOthers])
        AppAudio.activateNow()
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

    /// A call-style session: it's what lets her speak through the earpiece, and listen for your answers.
    private func activateAudio() {
        AppAudio.use(.playAndRecord, mode: .default, options: [.allowBluetoothA2DP, .duckOthers])
        AppAudio.activateNow()
    }

    /// The lock-screen targets this player added, so stopping removes exactly those.
    private var remoteTargets: [(MPRemoteCommand, Any)] = []
    private func setUpRemoteCommands() {
        guard remoteTargets.isEmpty else { return }
        let center = MPRemoteCommandCenter.shared()
        remoteTargets = [
            (center.togglePlayPauseCommand, center.togglePlayPauseCommand.addTarget(handler: Self.remote(self) { $0.togglePause() })),
            (center.playCommand, center.playCommand.addTarget(handler: Self.remote(self) { if $0.state == .paused { $0.togglePause() } })),
            (center.pauseCommand, center.pauseCommand.addTarget(handler: Self.remote(self) { if $0.state == .speaking { $0.togglePause() } })),
            (center.nextTrackCommand, center.nextTrackCommand.addTarget(handler: Self.remote(self) { $0.nextSection() })),
            (center.previousTrackCommand, center.previousTrackCommand.addTarget(handler: Self.remote(self) { $0.jump(toSection: $0.currentSection) })),
        ]
    }

    /// A lock-screen button's handler, built outside the main actor: iOS may call it from another
    /// thread, and a main-actor closure would stop the app there. The action itself runs on the main actor.
    private nonisolated static func remote(_ player: BriefingPlayer, _ action: @escaping @MainActor @Sendable (BriefingPlayer) -> Void) -> @Sendable (MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus {
        { [weak player] _ in
            guard let player else { return .commandFailed }
            Task { @MainActor in action(player) }
            return .success
        }
    }

    private func removeRemoteCommands() {
        for (command, target) in remoteTargets { command.removeTarget(target) }
        remoteTargets = []
    }

    // MARK: Interruptions (a phone call, an alarm, Siri)

    private var interruptions: (any NSObjectProtocol)?

    private func observeInterruptions() {
        guard interruptions == nil else { return }
        interruptions = NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
            let info = note.userInfo
            let type = (info?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init(rawValue:))
            let options = AVAudioSession.InterruptionOptions(rawValue: info?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0)
            MainActor.assumeIsolated { self?.interrupted(type, resume: options.contains(.shouldResume)) }
        }
    }

    private func interrupted(_ type: AVAudioSession.InterruptionType?, resume shouldResume: Bool) {
        guard !stopped else { return }
        switch type {
        case .began:
            pause()
        case .ended:
            if !inCall { AppAudio.activateNow() }
            AppAudio.route(speaker: speaker)
            if shouldResume, !holding {
                resume()
            } else if aside != nil {
                // Her line never waits for a tap: it carries on, or (cut off) the conversation goes on without it.
                if shouldResume, asideSynth.isPaused { asideSynth.continueSpeaking() } else if !shouldResume || !asideSynth.isSpeaking { finishAside() }
            }
        default:
            break
        }
        updateNowPlaying()
    }

    /// The lock screen's picture. Its image handler is called on a background thread, so it's
    /// built outside the main actor (a main-actor closure there stops the app).
    private static let icon = UIImage(named: "AppIcon") ?? UIImage(named: "CallKitIcon")

    private nonisolated static func artwork(_ image: UIImage) -> MPMediaItemArtwork {
        MPMediaItemArtwork(boundsSize: image.size) { @Sendable _ in image }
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
        if let icon = Self.icon { info[MPMediaItemPropertyArtwork] = Self.artwork(icon) }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }
}
