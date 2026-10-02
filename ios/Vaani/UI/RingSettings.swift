import AVFoundation
import SwiftUI

/// How Vaani rings (a call or an alarm), the sound, and the words on the alarm.
/// Shown in Settings, under its "Ring" header.
struct RingCard: View {
    @Environment(AppState.self) private var app
    @State private var sound = RingPreferences.sound
    @State private var message = RingPreferences.message
    @State private var picking = false
    @FocusState private var editing: Bool

    private var settings: CallSettings { app.settings }

    var body: some View {
        Card {
            VStack(alignment: .leading, spacing: 16) {
                ringStyle
                Divider().overlay(Theme.hairline)
                Button {
                    picking = true
                } label: {
                    HStack(spacing: 14) {
                        Image(systemName: "bell.and.waves.left.and.right.fill")
                            .scaledSystemFont(16)
                            .foregroundStyle(Theme.text)
                            .frame(minWidth: 34, minHeight: 34)
                            .background(Circle().fill(Theme.raised))
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Sound").font(Theme.sans(13)).foregroundStyle(Theme.tertiary)
                            Text(sound.name).font(Theme.sans(17, .semibold)).foregroundStyle(Theme.text)
                        }
                        Spacer()
                        Image(systemName: "chevron.right").foregroundStyle(Theme.tertiary)
                    }
                    .contentShape(Rectangle())
                }
                .pressable()
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Sound, \(sound.name)")
                .accessibilityHint("Choose the ring sound")
                .accessibilityAddTraits(.isButton)

                VStack(alignment: .leading, spacing: 8) {
                    Text("Message on the alarm").font(Theme.sans(13)).foregroundStyle(Theme.tertiary)
                    HStack {
                        TextField(RingPreferences.defaultMessage, text: $message)
                            .font(Theme.sans(17, .medium))
                            .foregroundStyle(Theme.text)
                            .focused($editing)
                            .accessibilityLabel("Message on the alarm")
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
                    .padding(.vertical, 12)
                    .frame(minHeight: 48)
                    .background(RoundedRectangle(cornerRadius: 14).fill(Theme.raised))
                    .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(editing ? Theme.live.opacity(0.8) : .clear, lineWidth: 1))
                    .animation(.smooth(duration: 0.2), value: editing)
                }
            }
        }
        .sensoryFeedback(.selection, trigger: settings.ringStyle)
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

    /// Call: the real call screen (Apple push). Alarm: rings on Silent and through Focus.
    private var ringStyle: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Rings as").font(Theme.sans(13)).foregroundStyle(Theme.tertiary)
            HStack(spacing: 6) {
                ForEach([("call", "Call", "phone.fill"), ("alarm", "Alarm", "alarm.fill")], id: \.0) { value, label, symbol in
                    let on = settings.ringStyle == value
                    let unavailable = value == "call" && !CallManager.shared.canRingAsCall && !app.demo
                    Button {
                        guard !on else { return }
                        var s = settings
                        s.ring = value
                        Task { await app.update(s) }
                    } label: {
                        Label(label, systemImage: symbol)
                            .font(Theme.sans(14, on ? .semibold : .regular))
                            .foregroundStyle(on ? Theme.ink : Theme.secondary)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(Capsule().fill(on ? Theme.text : Theme.raised))
                    }
                    .pressable()
                    .disabled(unavailable)
                    .opacity(unavailable ? 0.45 : 1)
                    .accessibilityLabel("Ring as \(label.lowercased())")
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            Text(!CallManager.shared.canRingAsCall && !app.demo
                ? "Call mode rings like a WhatsApp call. It needs an active Apple Developer membership, so Vaani rings as an alarm for now."
                : settings.ringStyle == "call"
                ? "Rings like a WhatsApp call. If Silent or Focus hides it, a backup alarm rings 3 minutes later."
                : "Rings like an alarm, even on Silent and through Focus.")
                .font(Theme.sans(13))
                .foregroundStyle(Theme.tertiary)
                .fixedSize(horizontal: false, vertical: true)
                .contentTransition(.opacity)
                .animation(.smooth, value: settings.ringStyle)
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
        .onDisappear {
            player?.stop()
            AppAudio.release()
        }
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
                    Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.text).transition(.scale.combined(with: .opacity)).accessibilityHidden(true)
                }
            }
            .animation(.snappy, value: selected)
        }
        .listRowBackground(Theme.rowFill)
        .accessibilityAddTraits(selected == sound ? .isSelected : [])
        .accessibilityHint("Selects this sound and plays a preview")
    }

    /// A few seconds of the sound. The iPhone default can't be played by apps, so there's nothing to preview.
    private func preview(_ sound: RingSound) {
        player?.stop()
        // Not over a system call's audio.
        guard CallManager.shared.activeCall == nil else { return }
        guard let file = sound.file, let url = Bundle.main.url(forResource: (file as NSString).deletingPathExtension, withExtension: "caf") else {
            playing = nil
            return
        }
        AppAudio.activateSoon(.playback)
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
