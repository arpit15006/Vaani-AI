import AVFoundation

/// The app's audio session, changed only when something actually changes, and
/// switched on and off away from the main thread when nothing is waiting on it
/// (iOS warns that doing it on the main thread can make the screen stutter).
nonisolated enum AppAudio {
    private static let queue = DispatchQueue(label: "vaani.audio-session", qos: .userInitiated)

    /// The category, only if it's different (re-setting it while audio plays is what's slow).
    static func use(_ category: AVAudioSession.Category, mode: AVAudioSession.Mode = .default, options: AVAudioSession.CategoryOptions = []) {
        let session = AVAudioSession.sharedInstance()
        guard session.category != category || session.mode != mode || session.categoryOptions != options else { return }
        try? session.setCategory(category, mode: mode, options: options)
    }

    /// For previews and the ringtone: a moment's delay doesn't matter, so it's done off the main thread.
    static func activateSoon(_ category: AVAudioSession.Category, mode: AVAudioSession.Mode = .default, options: AVAudioSession.CategoryOptions = []) {
        use(category, mode: mode, options: options)
        queue.async { try? AVAudioSession.sharedInstance().setActive(true) }
    }

    /// On now, for the call: it starts speaking straight after. Queued behind any pending
    /// release, so a release from a moment ago can't switch the call's audio off.
    static func activateNow() {
        queue.sync { _ = try? AVAudioSession.sharedInstance().setActive(true) }
    }

    /// Where the call is heard: the loudspeaker, or the earpiece at the top (like a phone call).
    /// Headphones, AirPods and car audio take over by themselves either way.
    static func route(speaker: Bool) {
        try? AVAudioSession.sharedInstance().overrideOutputAudioPort(speaker ? .speaker : .none)
    }

    /// Heard on the loudspeaker right now.
    static var onSpeaker: Bool {
        AVAudioSession.sharedInstance().currentRoute.outputs.contains { $0.portType == .builtInSpeaker }
    }

    /// Heard on headphones, AirPods or the car (the earpiece/speaker choice doesn't apply).
    static var onHeadset: Bool {
        AVAudioSession.sharedInstance().currentRoute.outputs.contains { $0.portType != .builtInSpeaker && $0.portType != .builtInReceiver }
    }

    /// Hands the audio back to other apps (music comes back up), off the main thread.
    static func release() {
        queue.async { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
    }
}
