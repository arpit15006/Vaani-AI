import AVFoundation
import Foundation

/// One English voice the user can pick.
nonisolated struct VoiceOption: Identifiable, Hashable {
    let id: String
    let name: String
    let language: String
    /// 3 premium, 2 enhanced, 1 standard.
    let quality: Int

    var qualityLabel: String { quality == 3 ? "Premium" : quality == 2 ? "Enhanced" : "Standard" }
    var region: String {
        let code = language.split(separator: "-").last.map(String.init) ?? ""
        return Locale(identifier: "en").localizedString(forRegionCode: code) ?? language
    }
}

/// The best voices on this iPhone. Premium voices are free downloads in
/// Settings > Accessibility > Spoken Content > Voices > English.
nonisolated enum VoiceCatalog {
    private static let key = "vaani.voice"
    /// Indian English first for an Indian user, then the most natural-sounding others.
    private static let regionOrder = ["en-IN", "en-GB", "en-US", "en-AU", "en-IE", "en-ZA"]

    static var english: [VoiceOption] {
        AVSpeechSynthesisVoice.speechVoices()
            // Not the novelty or old "Eloquence" voices (Grandpa, Eddy, Flo...): they sound robotic for a briefing.
            .filter { $0.language.hasPrefix("en") && !$0.voiceTraits.contains(.isNoveltyVoice) && !$0.voiceTraits.contains(.isPersonalVoice) && !$0.identifier.contains("eloquence") }
            .map { voice in
                let quality = switch voice.quality {
                case .premium: 3
                case .enhanced: 2
                default: 1
                }
                return VoiceOption(id: voice.identifier, name: voice.name, language: voice.language, quality: quality)
            }
            .sorted { a, b in
                if a.quality != b.quality { return a.quality > b.quality }
                let ra = regionOrder.firstIndex(of: a.language) ?? 99
                let rb = regionOrder.firstIndex(of: b.language) ?? 99
                return ra != rb ? ra < rb : a.name < b.name
            }
    }

    static var chosenID: String? {
        get { UserDefaults.standard.string(forKey: key) }
        set { UserDefaults.standard.set(newValue, forKey: key) }
    }

    /// The chosen voice if it's still installed, else the best available.
    static var current: VoiceOption? {
        let all = english
        return all.first { $0.id == chosenID } ?? all.first
    }

    static var hasPremium: Bool { english.contains { $0.quality == 3 } }

    static func voice(_ option: VoiceOption?) -> AVSpeechSynthesisVoice? {
        option.flatMap { AVSpeechSynthesisVoice(identifier: $0.id) } ?? AVSpeechSynthesisVoice(language: "en-IN")
    }
}
