import AVFoundation
import SwiftUI

/// How Vaani rings (a call or an alarm), the sound, and the words on the alarm, as the "Ring" section
/// of the Settings list.
struct RingSection: View {
    @Environment(AppState.self) private var app
    @State private var sound = RingPreferences.sound
    @State private var message = RingPreferences.message
    @FocusState private var editing: Bool

    private var settings: CallSettings { app.settings }
    /// Call mode needs an active Apple Developer membership (VoIP push); until then it's alarm only.
    private var callAvailable: Bool { CallManager.shared.canRingAsCall || app.demo }

    var body: some View {
        Section {
            if callAvailable {
                Picker("Rings As", selection: Binding(get: { settings.ringStyle }, set: { value in
                    guard value != settings.ringStyle else { return }
                    var s = settings
                    s.ring = value
                    Task { await app.update(s) }
                })) {
                    // Text only: a segmented control uses text or images, not both (HIG 4.45).
                    Text("Call").tag("call")
                    Text("Alarm").tag("alarm")
                }
                .pickerStyle(.segmented)
                .listRowSeparator(.hidden)
            } else {
                LabeledContent { Text("Alarm").foregroundStyle(Theme.listSecondary) } label: { Text("Rings As") }
            }

            NavigationLink {
                RingSoundPicker(selected: $sound)
            } label: {
                LabeledContent { Text(sound.name).foregroundStyle(Theme.listSecondary) } label: { Text("Sound") }
            }
            .accessibilityIdentifier("sound-row")

            VStack(alignment: .leading, spacing: 6) {
                Text("Message on the Alarm").font(Theme.sans(13)).foregroundStyle(Theme.secondary)
                HStack {
                    TextField(text: $message, prompt: Text(RingPreferences.defaultMessage).foregroundStyle(Theme.placeholder)) {
                        Text("Message on the Alarm")
                    }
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
                            .accessibilityLabel("\(message.count) of \(RingPreferences.maxMessage) characters")
                    }
                }
            }
            .padding(.vertical, 4)
        } header: {
            Text("Ring").foregroundStyle(Theme.listSecondary)
        } footer: {
            Text(footer).foregroundStyle(Theme.listSecondary)
        }
        .sensoryFeedback(.selection, trigger: settings.ringStyle)
        .onChange(of: editing) { _, now in if !now { save() } }
        .onChange(of: sound) { _, s in
            RingPreferences.sound = s
            Task { await app.ringPreferencesChanged() }
        }
    }

    private var footer: String {
        if !callAvailable {
            return "Call mode rings like a WhatsApp call. It needs an active Apple Developer membership, so Vaani rings as an alarm for now. Applies to the morning call and its backup alarm."
        }
        return settings.ringStyle == "call"
            ? "Rings like a WhatsApp call. If Silent or Focus hides it, a backup alarm rings 3 minutes later."
            : "Rings like an alarm, even on Silent and through Focus."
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
    @State private var player: AVAudioPlayer?
    @State private var playing: RingSound?

    var body: some View {
        List {
            Section {
                ForEach(RingSound.allCases) { sound in
                    row(sound)
                }
            } footer: {
                Text("iOS doesn't let apps use the iPhone's built-in ringtones for alarms, apart from its default sound. In Call mode, “iPhone default” is your own ringtone.").foregroundStyle(Theme.listSecondary)
            }
            .vaaniRows()
        }
        .scrollContentBackground(.hidden)
        .background(Backdrop())
        .navigationTitle("Sound")
        .navigationBarTitleDisplayMode(.inline)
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
                    .accessibilityHidden(true)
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
