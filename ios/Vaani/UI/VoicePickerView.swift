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
    /// Why the realistic voices couldn't be checked (offline), instead of an empty section.
    @State private var realisticProblem: String?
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
                        Section {
                            ForEach(group) { v in
                                row(v)
                            }
                        } header: {
                            Text(quality == 3 ? "Premium · on this iPhone" : quality == 2 ? "Enhanced · on this iPhone" : "Standard · on this iPhone").foregroundStyle(Theme.listSecondary)
                        }
                    }
                }
                Section {
                    Text("More natural Premium voices are free: Settings › Accessibility › Spoken Content › Voices › English. Download one, then pick it here.")
                        .font(Theme.sans(13))
                        .foregroundStyle(Theme.secondary)
                    // iOS has no public link to Spoken Content: this opens Settings, the closest it allows.
                    Button("Open Settings") {
                        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .navigationTitle("Voice")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .sensoryFeedback(.selection, trigger: chosen)
        .task { await loadRealistic() }
        .onDisappear {
            sample?.pause()
            player.stopPreview()
            // Other apps' audio (music, a podcast) comes back up.
            AppAudio.release()
        }
    }

    // MARK: Realistic (ElevenLabs)

    @ViewBuilder private var realisticSection: some View {
        if loadingRealistic {
            Section {
                HStack(spacing: 10) {
                    ProgressView()
                    Text("Checking the realistic voices…").font(Theme.sans(15)).foregroundStyle(Theme.secondary)
                }
                .listRowBackground(Theme.rowFill)
            } header: {
                Text("Realistic · ElevenLabs").foregroundStyle(Theme.listSecondary)
            }
        } else if let realistic, !realistic.voices.isEmpty {
            Section {
                ForEach(realistic.voices) { v in
                    // Calls and Talk use it, so it must be available for calls (not only for chat).
                    realisticRow(v, usable: realistic.available && realistic.forCalls != false)
                }
            } header: {
                Text("Realistic · ElevenLabs").foregroundStyle(Theme.listSecondary)
            } footer: {
                Text(realisticFooter(realistic)).foregroundStyle(Theme.listSecondary)
                    .font(Theme.sans(12))
            }
        } else if let reason = realistic?.reason ?? realisticProblem {
            Section {
                Text(reason).font(Theme.sans(14)).foregroundStyle(Theme.secondary)
                    .listRowBackground(Theme.rowFill)
            } header: {
                Text("Realistic · ElevenLabs").foregroundStyle(Theme.listSecondary)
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

    /// The voice (tap to choose it, and hear it), and beside it, not inside it, a separate Preview button.
    private func realisticRow(_ v: RealisticStatus.Voice, usable: Bool) -> some View {
        let id = "eleven:\(v.id)"
        return HStack(spacing: 12) {
            Button {
                guard usable else { return }
                chosen = id
                VoiceCatalog.chooseRealistic(id: v.id, name: v.name)
                app.voiceChanged()
                chosenID = VoiceCatalog.chosenID
                playSample(v)
            } label: {
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            Text(v.name).font(Theme.sans(17, .medium)).foregroundStyle(usable ? Theme.text : Theme.tertiary)
                            if v.id == realistic?.defaultVoice {
                                Text("Default").font(Theme.sans(11, .semibold)).foregroundStyle(Theme.ink).padding(.horizontal, 6).padding(.vertical, 2).background(Capsule().fill(Theme.live))
                            }
                        }
                        Text([v.style, v.accent.capitalized].filter { !$0.isEmpty }.joined(separator: " · "))
                            .font(Theme.sans(13))
                            .foregroundStyle(Theme.secondary)
                            .rowLineLimit()
                    }
                    Spacer(minLength: 0)
                    if chosen == id {
                        Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.live).transition(.scale.combined(with: .opacity)).accessibilityHidden(true)
                    }
                }
                .contentShape(Rectangle())
            }
            .accessibilityAddTraits(chosen == id ? .isSelected : [])
            .accessibilityHint("Selects this voice and plays a sample")
            if chosen != id {
                Button {
                    playSample(v)
                } label: {
                    Image(systemName: sampling == v.id ? "speaker.wave.2.fill" : "play.circle")
                        .foregroundStyle(sampling == v.id ? Theme.live : Theme.tertiary)
                        .symbolEffect(.variableColor.iterative, isActive: sampling == v.id)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel("Preview \(v.name)")
            }
        }
        // Two buttons in one row: each takes only its own taps.
        .buttonStyle(.borderless)
        .animation(.snappy, value: chosen)
        .listRowBackground(chosen == id ? Theme.fill : Theme.rowFill)
    }

    /// ElevenLabs' own sample of the voice: no credits used.
    private func playSample(_ v: RealisticStatus.Voice) {
        guard let url = v.preview.flatMap(URL.init(string:)), CallManager.shared.activeCall == nil else { return }
        player.stopPreview()
        AppAudio.activateSoon(.playback)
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
        do {
            realistic = try await app.api.ttsStatus()
        } catch {
            realisticProblem = "Couldn't check the realistic voices right now. \(error.localizedDescription)"
        }
    }

    // MARK: On this iPhone

    private func row(_ v: VoiceOption) -> some View {
        Button {
            chosen = v.id
            chosenID = v.id
            app.voiceChanged()
            sample?.pause()
            sampling = nil
            // Not over a system call's audio.
            if CallManager.shared.activeCall == nil { player.preview(v) }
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
                        .accessibilityHidden(true)
                } else {
                    Image(systemName: "play.circle")
                        .foregroundStyle(Theme.tertiary)
                        .accessibilityHidden(true)
                }
            }
            .animation(.snappy, value: chosen)
        }
        .listRowBackground(Theme.rowFill)
        .accessibilityAddTraits(chosen == v.id ? .isSelected : [])
        .accessibilityHint("Selects this voice and plays a sample")
    }
}
