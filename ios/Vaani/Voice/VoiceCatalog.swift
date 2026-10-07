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

    /// The chosen device voice if it's still installed, else the best available. With a realistic
    /// voice chosen, this is the one it falls back to.
    static var current: VoiceOption? {
        let all = english
        let device = UserDefaults.standard.string(forKey: deviceKey)
        return all.first { $0.id == chosenID } ?? all.first { $0.id == device } ?? all.first
    }

    // MARK: The realistic voice (ElevenLabs)

    private static let realisticPrefix = "eleven:"
    private static let deviceKey = "vaani.deviceVoice"
    private static let realisticNameKey = "vaani.realisticName"

    /// The ElevenLabs voice chosen, if any.
    static var realisticID: String? {
        chosenID.flatMap { $0.hasPrefix(realisticPrefix) ? String($0.dropFirst(realisticPrefix.count)) : nil }
    }

    static var realisticName: String? { realisticID == nil ? nil : UserDefaults.standard.string(forKey: realisticNameKey) }

    static func chooseRealistic(id: String, name: String) {
        if let device = chosenID, !device.hasPrefix(realisticPrefix) { UserDefaults.standard.set(device, forKey: deviceKey) }
        UserDefaults.standard.set(name, forKey: realisticNameKey)
        chosenID = realisticPrefix + id
    }

    /// What the voice card and call screen show: "Sarah · Realistic" or "Rishi · Premium".
    static var label: (name: String, quality: String)? {
        if let name = realisticName { return (name, "Realistic") }
        return current.map { ($0.name, $0.qualityLabel) }
    }

    static var hasPremium: Bool { english.contains { $0.quality == 3 } }

    // MARK: Hindi

    /// Hindi in either script: Devanagari, or Roman Hinglish with two or more distinctly Hindi words
    /// (the same test as the server's isHinglish).
    static func isHindi(_ text: String) -> Bool {
        if text.unicodeScalars.contains(where: { (0x0900...0x097F).contains($0.value) }) { return true }
        let words = text.lowercased().split { !$0.isLetter }
        return words.filter { hinglishWords.contains(String($0)) }.count >= 2
    }

    private static let hinglishWords: Set<String> = ["hai", "hain", "kal", "aaj", "baje", "kar", "karo", "karna", "dijiye", "ke", "ka", "ki", "ko", "saath", "mein", "nahi", "haan", "kya", "aap", "aapka", "aapke", "mera", "meri", "rakh", "bhej", "batao", "shaam", "subah", "raat", "hoon", "gaya", "diya"]

    /// The best Hindi voice on this iPhone (Premium, then Enhanced, then the built-in one).
    static var hindi: VoiceOption? {
        AVSpeechSynthesisVoice.speechVoices()
            .filter { $0.language == "hi-IN" && !$0.voiceTraits.contains(.isNoveltyVoice) && !$0.voiceTraits.contains(.isPersonalVoice) }
            .map { v in VoiceOption(id: v.identifier, name: v.name, language: v.language, quality: v.quality == .premium ? 3 : v.quality == .enhanced ? 2 : 1) }
            .max { $0.quality < $1.quality }
    }

    /// The voice for this line: Hindi for a Hindi line (an English voice mangles it), else the chosen one.
    static func voice(for text: String) -> AVSpeechSynthesisVoice? {
        if isHindi(text), let h = hindi, let v = AVSpeechSynthesisVoice(identifier: h.id) { return v }
        return voice(current)
    }

    static func voice(_ option: VoiceOption?) -> AVSpeechSynthesisVoice? {
        option.flatMap { AVSpeechSynthesisVoice(identifier: $0.id) } ?? AVSpeechSynthesisVoice(language: "en-IN")
    }
}
