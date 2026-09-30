import AVFoundation
import SwiftUI

/// The realistic voices (ElevenLabs, when this account can use them), then every
/// English voice on the phone, best first, each with a preview.
struct VoicePickerView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(AppState.self) private var app
    @AppStorage("vaani.voice") private var chosenID: String?
    @State private var chosen = VoiceCatalog.realisticID.map { "eleven:\($0)" } ?? VoiceCatalog.current?.id
    @State private var player = BriefingPlayer()
    @State private var realistic: RealisticStatus?
    @State private var loadingRealistic = true
    @State private var sample: AVPlayer?
    @State private var sampling: String?
    private let voices = VoiceCatalog.english

    var body: some View {
        NavigationStack {
            List {
                realisticSection
                ForEach([3, 2, 1], id: \.self) { quality in
                    let group = voices.filter { $0.quality == quality }
                    if !group.isEmpty {
                        Section(quality == 3 ? "Premium · on this iPhone" : quality == 2 ? "Enhanced · on this iPhone" : "Standard · on this iPhone") {
                            ForEach(group) { v in
                                row(v)
                            }
                        }
                    }
                }
                Section {
                    Text("More natural Premium voices are free: Settings › Accessibility › Spoken Content › Voices › English. Download one, then pick it here.")
                        .font(Theme.sans(13))
                        .foregroundStyle(Theme.secondary)
                }
            }
            .scrollContentBackground(.hidden)
            .navigationTitle("Voice")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .sensoryFeedback(.selection, trigger: chosen)
        .task { await loadRealistic() }
        .onDisappear { sample?.pause() }
    }

    // MARK: Realistic (ElevenLabs)

    @ViewBuilder private var realisticSection: some View {
        if loadingRealistic {
            Section("Realistic · ElevenLabs") {
                HStack(spacing: 10) {
                    ProgressView()
                    Text("Checking the realistic voices…").font(Theme.sans(15)).foregroundStyle(Theme.secondary)
                }
                .listRowBackground(Color.white.opacity(0.04))
            }
        } else if let realistic, !realistic.voices.isEmpty {
            Section {
                ForEach(realistic.voices) { v in
                    realisticRow(v, usable: realistic.available)
                }
            } header: {
                Text("Realistic · ElevenLabs")
            } footer: {
                Text(realisticFooter(realistic))
                    .font(Theme.sans(12))
            }
        } else if let reason = realistic?.reason {
            Section("Realistic · ElevenLabs") {
                Text(reason).font(Theme.sans(14)).foregroundStyle(Theme.secondary)
                    .listRowBackground(Color.white.opacity(0.04))
            }
        }
    }

    private func realisticFooter(_ s: RealisticStatus) -> String {
        var parts: [String] = []
        if let c = s.credits {
            let left = max(0, c.limit - c.used)
            let reset = c.resetsAt.flatMap { ISO8601DateFormatter().date(from: $0) }.map { " · resets \($0.formatted(.dateTime.day().month(.abbreviated)))" } ?? ""
            parts.append("\(left.formatted()) of \(c.limit.formatted()) credits left this month\(reset). A morning call uses about 700.")
        }
        if !s.available, let reason = s.reason { parts.append(reason) }
        parts.append("When credits run out, or there's no connection, she switches to the iPhone voice below by herself. \(s.attribution).")
        return parts.joined(separator: " ")
    }

    private func realisticRow(_ v: RealisticStatus.Voice, usable: Bool) -> some View {
        let id = "eleven:\(v.id)"
        return Button {
            guard usable else { return }
            chosen = id
            VoiceCatalog.chooseRealistic(id: v.id, name: v.name)
            chosenID = VoiceCatalog.chosenID
            playSample(v)
        } label: {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(v.name).font(Theme.sans(17, .medium)).foregroundStyle(usable ? Theme.text : Theme.tertiary)
                        if v.id == realistic?.defaultVoice {
                            Text("Default").font(Theme.sans(10, .semibold)).foregroundStyle(Theme.ink).padding(.horizontal, 6).padding(.vertical, 2).background(Capsule().fill(Theme.live))
                        }
                    }
                    Text([v.style, v.accent.capitalized].filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(Theme.sans(13))
                        .foregroundStyle(Theme.secondary)
                        .lineLimit(1)
                }
                Spacer()
                if chosen == id {
                    Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.live).transition(.scale.combined(with: .opacity))
                } else {
                    Button {
                        playSample(v)
                    } label: {
                        Image(systemName: sampling == v.id ? "speaker.wave.2.fill" : "play.circle")
                            .foregroundStyle(sampling == v.id ? Theme.live : Theme.tertiary)
                            .symbolEffect(.variableColor.iterative, isActive: sampling == v.id)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Preview \(v.name)")
                }
            }
            .animation(.snappy, value: chosen)
        }
        .listRowBackground(Color.white.opacity(chosen == id ? 0.08 : 0.04))
    }

    /// ElevenLabs' own sample of the voice: no credits used.
    private func playSample(_ v: RealisticStatus.Voice) {
        guard let url = v.preview.flatMap(URL.init(string:)) else { return }
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
        try? AVAudioSession.sharedInstance().setActive(true)
        sample?.pause()
        let p = AVPlayer(url: url)
        sample = p
        sampling = v.id
        p.play()
        Task {
            try? await Task.sleep(for: .seconds(8))
            if sampling == v.id { sampling = nil }
        }
    }

    private func loadRealistic() async {
        defer { loadingRealistic = false }
        guard app.isPaired, !app.demo else { return }
        realistic = try? await app.api.ttsStatus()
    }

    // MARK: On this iPhone

    private func row(_ v: VoiceOption) -> some View {
        Button {
            chosen = v.id
            chosenID = v.id
            sample?.pause()
            player.preview(v)
        } label: {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(v.name).font(Theme.sans(17, .medium)).foregroundStyle(Theme.text)
                    Text(v.region).font(Theme.sans(13)).foregroundStyle(Theme.secondary)
                }
                Spacer()
                if chosen == v.id {
                    Image(systemName: "checkmark.circle.fill")
                        .foregroundStyle(Theme.text)
                        .transition(.scale.combined(with: .opacity))
                } else {
                    Image(systemName: "play.circle")
                        .foregroundStyle(Theme.tertiary)
                }
            }
            .animation(.snappy, value: chosen)
        }
        .listRowBackground(Color.white.opacity(0.04))
    }
}
