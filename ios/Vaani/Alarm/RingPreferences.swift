import Foundation

/// How Vaani rings: the sound, and the words on the alarm and call screens.
nonisolated enum RingSound: String, CaseIterable, Identifiable, Sendable {
    case vaani, sunrise, pulse, glass, system

    var id: String { rawValue }

    var name: String {
        switch self {
        case .vaani: "Vaani"
        case .sunrise: "Sunrise"
        case .pulse: "Pulse"
        case .glass: "Glass"
        case .system: "iPhone default"
        }
    }

    var detail: String {
        switch self {
        case .vaani: "A warm three-note chime"
        case .sunrise: "A slow rising arpeggio, like first light"
        case .pulse: "Two soft beeps, then a breath"
        case .glass: "Bright bells that ring out"
        case .system: "Your iPhone's own sound"
        }
    }

    /// The bundled file; nil means the system's (the default alarm, or your ringtone for a call).
    var file: String? {
        switch self {
        case .vaani: "vaani-ring.caf"
        case .system: nil
        default: "vaani-\(rawValue).caf"
        }
    }
}

nonisolated enum RingPreferences {
    static let defaultMessage = "Your morning briefing"
    static let maxMessage = 40

    static var sound: RingSound {
        get { UserDefaults.standard.string(forKey: "vaani.ringSound").flatMap(RingSound.init(rawValue:)) ?? .vaani }
        set { UserDefaults.standard.set(newValue.rawValue, forKey: "vaani.ringSound") }
    }

    /// What the alarm says ("Rise and shine, Arpit"); shown under Vaani on the call screen too.
    static var message: String {
        get {
            let saved = UserDefaults.standard.string(forKey: "vaani.ringMessage")?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return saved.isEmpty ? defaultMessage : saved
        }
        set { UserDefaults.standard.set(String(newValue.prefix(maxMessage)), forKey: "vaani.ringMessage") }
    }
}
