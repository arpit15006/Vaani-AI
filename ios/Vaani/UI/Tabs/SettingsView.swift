import SwiftUI

/// Settings, in groups: how she rings, what the briefing covers, her voice,
/// and this iPhone's pairing.
struct SettingsView: View {
    @Environment(AppState.self) private var app
    @Environment(\.showTab) private var showTab
    /// The briefing length (CallPreferences.length), observed so the row follows a change on the Briefings page.
    @AppStorage("vaani.length") private var length = BriefingLength.standard.rawValue
    @State private var confirmUnpair = false
    @State private var showAbout = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 28) {
                    SettingsSection("Ring", footer: "Applies to the morning call and its backup alarm.") {
                        RingCard()
                    }
                    SettingsSection("Briefing") {
                        briefingOptions
                    }
                    SettingsSection("Voice") {
                        VoiceCard()
                    }
                    SettingsSection("This iPhone") {
                        account
                    }
                    SettingsSection("About") {
                        Button {
                            showAbout = true
                        } label: {
                            Card(padding: 16) {
                                HStack(spacing: 14) {
                                    Orb(mode: .idle, size: 34)
                                        .frame(width: 40, height: 40)
                                        .accessibilityHidden(true)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text("About Vaani").font(Theme.sans(16, .semibold)).foregroundStyle(Theme.text)
                                        Text("The idea behind her, and who made her").font(Theme.sans(13)).foregroundStyle(Theme.secondary)
                                    }
                                    Spacer()
                                    Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.tertiary)
                                }
                            }
                        }
                        .buttonStyle(.plain)
                    }
                    about
                }
                .padding(.horizontal, 20)
                .padding(.top, 4)
                .padding(.bottom, 32)
            }
            .scrollIndicators(.hidden)
            .scrollDismissesKeyboard(.interactively)
            .background(Backdrop())
            .navigationTitle("Settings")
            .navigationDestination(isPresented: $showAbout) { AboutView() }
            #if DEBUG
            // Screenshots: "-screen about".
            .task { if UserDefaults.standard.string(forKey: "screen") == "about" { showAbout = true } }
            #endif
        }
        .confirmationDialog("Unpair this iPhone?", isPresented: $confirmUnpair, titleVisibility: .visible) {
            Button("Unpair", role: .destructive) { app.unpair() }
        } message: {
            Text("Vaani stops calling this iPhone, and its alarms, saved briefings and chat are removed from it. Pair again from Vaani on the web.")
        }
    }

    // MARK: Briefing (the options live on the Briefings page)

    private var briefingOptions: some View {
        Button {
            showTab(.briefings)
        } label: {
            HStack(spacing: 14) {
                Image(systemName: "slider.horizontal.3")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.text)
                    .frame(width: 34, height: 34)
                    .background(Circle().fill(Theme.raised))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Briefing options")
                        .font(Theme.sans(16, .semibold))
                        .foregroundStyle(Theme.text)
                    Text("\((BriefingLength(rawValue: length) ?? .standard).name) · sections and what she asks, on the Briefings page")
                        .font(Theme.sans(13))
                        .foregroundStyle(Theme.secondary)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right")
                    .foregroundStyle(Theme.tertiary)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, minHeight: 60, alignment: .leading)
            .contentShape(Rectangle())
            .glassEffect(.regular.tint(Theme.surface.opacity(0.55)).interactive(), in: .rect(cornerRadius: 28))
            .overlay(RoundedRectangle(cornerRadius: 28).strokeBorder(Theme.hairline, lineWidth: 0.5))
        }
        .pressable()
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens the Briefings page")
    }

    // MARK: Account

    private var account: some View {
        Card {
            VStack(alignment: .leading, spacing: 16) {
                HStack(spacing: 14) {
                    Text(initial)
                        .font(Theme.sans(17, .semibold))
                        .foregroundStyle(Theme.ink)
                        .frame(width: 44, height: 44)
                        .background(Circle().fill(Theme.text))
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(app.ownerName.isEmpty ? "Paired" : app.ownerName)
                            .font(Theme.sans(17, .semibold))
                            .foregroundStyle(Theme.text)
                        Label(app.demo ? "Sample mode" : app.mode == "google" ? "Google account connected" : "Demo workspace", systemImage: app.mode == "google" && !app.demo ? "person.crop.circle.badge.checkmark" : "sparkles")
                            .font(Theme.sans(13))
                            .foregroundStyle(Theme.secondary)
                    }
                    Spacer(minLength: 0)
                }
                .accessibilityElement(children: .combine)

                Divider().overlay(Theme.hairline)

                Button {
                    UIApplication.shared.open(app.server)
                } label: {
                    HStack {
                        Label("Open Vaani on the web", systemImage: "safari")
                            .font(Theme.sans(16, .medium))
                            .foregroundStyle(Theme.text)
                        Spacer()
                        Text(app.server.host() ?? "")
                            .font(Theme.sans(13))
                            .foregroundStyle(Theme.tertiary)
                            .lineLimit(1)
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .pressable()

                Button(role: .destructive) {
                    confirmUnpair = true
                } label: {
                    Label("Unpair this iPhone", systemImage: "iphone.slash")
                        .font(Theme.sans(16, .medium))
                        .foregroundStyle(Theme.hangUp)
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .pressable()
            }
        }
    }

    private var initial: String {
        String(app.ownerName.first ?? "V").uppercased()
    }

    // MARK: About

    private var about: some View {
        VStack(spacing: 10) {
            Wordmark(size: 16)
            Text(app.settings.ringStyle == "call" ? "Vaani calls you like any caller. Answer and she starts talking." : "Rings like an alarm, on Silent and through Focus. Tap Answer and Vaani starts talking.")
                .font(Theme.sans(12))
                .foregroundStyle(Theme.tertiary)
                .multilineTextAlignment(.center)
            AboutCredit()
                .padding(.top, 6)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 4)
    }
}

/// A group in Settings: a header above, the card, and an optional note below.
struct SettingsSection<Content: View>: View {
    let title: String
    var footer: String?
    @ViewBuilder var content: Content

    init(_ title: String, footer: String? = nil, @ViewBuilder content: () -> Content) {
        self.title = title
        self.footer = footer
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(Theme.sans(13, .semibold))
                .foregroundStyle(Theme.secondary)
                .textCase(.uppercase)
                .tracking(0.6)
                .padding(.leading, 4)
                .accessibilityAddTraits(.isHeader)
            content
            if let footer {
                Text(footer)
                    .font(Theme.sans(12))
                    .foregroundStyle(Theme.tertiary)
                    .padding(.horizontal, 4)
            }
        }
    }
}

/// Her voice: the one chosen (realistic or on the iPhone), and how fast she talks.
struct VoiceCard: View {
    @State private var choosing = false
    /// The chosen voice, observed so the card updates the moment it changes.
    @AppStorage("vaani.voice") private var voiceID: String?
    /// Bumped when the app comes back, so newly downloaded voices appear.
    @State private var voicesSeen = 0
    @Environment(\.scenePhase) private var phase

    var body: some View {
        let _ = (voiceID, voicesSeen) // re-read when either changes
        let current = VoiceCatalog.current
        let realistic = VoiceCatalog.realisticName
        Card {
            VStack(alignment: .leading, spacing: 16) {
                Button {
                    choosing = true
                } label: {
                    HStack(spacing: 12) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(realistic ?? current?.name ?? "System voice")
                                .font(Theme.sans(20, .semibold))
                                .foregroundStyle(Theme.text)
                            Text(realistic != nil ? "Voice by ElevenLabs · falls back to \(current?.name ?? "the iPhone voice")" : current.map { "English · \($0.region)" } ?? "English")
                                .font(Theme.sans(14))
                                .foregroundStyle(Theme.secondary)
                        }
                        Spacer()
                        if realistic != nil {
                            Label("Realistic", systemImage: "waveform")
                                .font(Theme.sans(11, .semibold))
                                .foregroundStyle(Theme.ink)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .background(Capsule().fill(Theme.live))
                        } else if let current {
                            Text(current.qualityLabel)
                                .font(Theme.sans(11, .semibold))
                                .foregroundStyle(current.quality == 3 ? Theme.ink : Theme.text)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .background(Capsule().fill(current.quality == 3 ? Theme.text : Theme.raised))
                        }
                        Image(systemName: "chevron.right")
                            .foregroundStyle(Theme.tertiary)
                            .accessibilityHidden(true)
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .pressable()
                .accessibilityHint("Choose her voice")
                VStack(alignment: .leading, spacing: 8) {
                    Text("Speed").font(Theme.sans(13)).foregroundStyle(Theme.tertiary)
                    SpeedPicker()
                }
                if !VoiceCatalog.hasPremium && realistic == nil {
                    Text("For the most natural voice, download a Premium one: Settings › Accessibility › Spoken Content › Voices › English.")
                        .font(Theme.sans(13))
                        .foregroundStyle(Theme.tertiary)
                }
            }
        }
        .sheet(isPresented: $choosing) {
            VoicePickerView()
                .presentationDetents([.medium, .large])
                .presentationBackground(.ultraThinMaterial)
                .presentationCornerRadius(32)
        }
        .onChange(of: phase) { _, now in if now == .active { voicesSeen += 1 } }
    }
}

/// How fast Vaani talks.
struct SpeedPicker: View {
    @AppStorage("vaani.rate") private var rate = 1.0
    private let options: [(Double, String)] = [(0.9, "0.9×"), (1.0, "1×"), (1.15, "1.15×"), (1.3, "1.3×")]

    var body: some View {
        HStack(spacing: 6) {
            ForEach(options, id: \.0) { value, label in
                let on = abs(rate - value) < 0.01
                Button {
                    withAnimation(.snappy) { rate = value }
                } label: {
                    Text(label)
                        .font(Theme.sans(14, on ? .semibold : .regular))
                        .foregroundStyle(on ? Theme.ink : Theme.secondary)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background(Capsule().fill(on ? Theme.text : Theme.raised))
                }
                .pressable()
                .accessibilityLabel("\(label) speed")
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .sensoryFeedback(.selection, trigger: rate)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Speaking speed")
    }
}
