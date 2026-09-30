import AVFoundation
import SwiftUI

/// The sound Vaani rings with and the words on the alarm.
struct RingCard: View {
    @Environment(AppState.self) private var app
    @State private var sound = RingPreferences.sound
    @State private var message = RingPreferences.message
    @State private var picking = false
    @FocusState private var editing: Bool

    var body: some View {
        Card {
            VStack(alignment: .leading, spacing: 16) {
                Eyebrow(text: "Ring")
                Button {
                    picking = true
                } label: {
                    HStack(spacing: 14) {
                        Image(systemName: "bell.and.waves.left.and.right.fill")
                            .font(.system(size: 16))
                            .foregroundStyle(Theme.text)
                            .frame(width: 34, height: 34)
                            .background(Circle().fill(Theme.raised))
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Sound").font(Theme.sans(13)).foregroundStyle(Theme.tertiary)
                            Text(sound.name).font(Theme.sans(17, .semibold)).foregroundStyle(Theme.text)
                        }
                        Spacer()
                        Image(systemName: "chevron.right").foregroundStyle(Theme.tertiary)
                    }
                }
                .pressable()

                VStack(alignment: .leading, spacing: 8) {
                    Text("Message on the alarm").font(Theme.sans(13)).foregroundStyle(Theme.tertiary)
                    HStack {
                        TextField(RingPreferences.defaultMessage, text: $message)
                            .font(Theme.sans(17, .medium))
                            .foregroundStyle(Theme.text)
                            .focused($editing)
                            .submitLabel(.done)
                            .onChange(of: message) { _, v in if v.count > RingPreferences.maxMessage { message = String(v.prefix(RingPreferences.maxMessage)) } }
                            .onSubmit(save)
                        if editing {
                            Text("\(message.count)/\(RingPreferences.maxMessage)")
                                .font(Theme.mono(12))
                                .foregroundStyle(Theme.tertiary)
                        }
                    }
                    .padding(.horizontal, 14)
                    .frame(height: 48)
                    .background(RoundedRectangle(cornerRadius: 14).fill(Theme.raised))
                    .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(editing ? Theme.live.opacity(0.8) : .clear, lineWidth: 1))
                    .animation(.smooth(duration: 0.2), value: editing)
                }
            }
        }
        .onChange(of: editing) { _, now in if !now { save() } }
        .sheet(isPresented: $picking) {
            RingSoundPicker(selected: $sound)
                .presentationDetents([.medium, .large])
                .presentationBackground(.ultraThinMaterial)
                .presentationCornerRadius(32)
        }
        .onChange(of: sound) { _, s in
            RingPreferences.sound = s
            Task { await app.ringPreferencesChanged() }
        }
    }

    /// Runs on Done and again as the field loses focus: the alarms are rescheduled only for a real change.
    private func save() {
        let before = RingPreferences.message
        RingPreferences.message = message.trimmingCharacters(in: .whitespacesAndNewlines)
        message = RingPreferences.message
        guard RingPreferences.message != before else { return }
        Task { await app.ringPreferencesChanged() }
    }
}

/// The ring sounds, each with a preview.
struct RingSoundPicker: View {
    @Binding var selected: RingSound
    @Environment(\.dismiss) private var dismiss
    @State private var player: AVAudioPlayer?
    @State private var playing: RingSound?

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(RingSound.allCases) { sound in
                        row(sound)
                    }
                } footer: {
                    Text("iOS doesn't let apps use the iPhone's built-in ringtones for alarms, apart from its default sound. In Call mode, “iPhone default” is your own ringtone.")
                        .font(Theme.sans(12))
                }
            }
            .scrollContentBackground(.hidden)
            .navigationTitle("Sound")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .sensoryFeedback(.selection, trigger: selected)
        .onDisappear { player?.stop() }
    }

    private func row(_ sound: RingSound) -> some View {
        Button {
            selected = sound
            preview(sound)
        } label: {
            HStack(spacing: 12) {
                Image(systemName: playing == sound ? "speaker.wave.2.fill" : "speaker.wave.2")
                    .foregroundStyle(playing == sound ? Theme.live : Theme.tertiary)
                    .symbolEffect(.variableColor.iterative, isActive: playing == sound)
                    .frame(width: 24)
                VStack(alignment: .leading, spacing: 2) {
                    Text(sound.name).font(Theme.sans(17, .medium)).foregroundStyle(Theme.text)
                    Text(sound.detail).font(Theme.sans(13)).foregroundStyle(Theme.secondary)
                }
                Spacer()
                if selected == sound {
                    Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.text).transition(.scale.combined(with: .opacity))
                }
            }
            .animation(.snappy, value: selected)
        }
        .listRowBackground(Color.white.opacity(0.04))
    }

    /// A few seconds of the sound. The iPhone default can't be played by apps, so there's nothing to preview.
    private func preview(_ sound: RingSound) {
        player?.stop()
        guard let file = sound.file, let url = Bundle.main.url(forResource: (file as NSString).deletingPathExtension, withExtension: "caf") else {
            playing = nil
            return
        }
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
        try? AVAudioSession.sharedInstance().setActive(true)
        player = try? AVAudioPlayer(contentsOf: url)
        player?.currentTime = 9 // past the gentle start, where it's at full voice
        player?.play()
        playing = sound
        Task {
            try? await Task.sleep(for: .seconds(5))
            if playing == sound {
                player?.setVolume(0, fadeDuration: 0.6)
                try? await Task.sleep(for: .seconds(0.7))
                player?.stop()
                playing = nil
            }
        }
    }
}
