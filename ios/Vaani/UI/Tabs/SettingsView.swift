import SwiftUI

/// Settings, as a grouped list: how she rings, what the briefing covers, her voice,
/// and this iPhone's pairing.
struct SettingsView: View {
    @Environment(AppState.self) private var app
    /// The briefing length (CallPreferences.length), observed so the row follows a change on the Briefings page.
    @AppStorage("vaani.length") private var length = BriefingLength.standard.rawValue
    @State private var confirmUnpair = false
    @State private var showAbout = false
    @State private var choosingVoice = false
    @AppStorage(Snowfall.key) private var snow = true

    var body: some View {
        NavigationStack {
            List {
              // A Group hands its modifiers to each section: the app's row fill on every row.
              Group {
                RingSection()

                Section {
                    NavigationLink {
                        BriefingOptionsView()
                    } label: {
                        LabeledContent { Text((BriefingLength(rawValue: length) ?? .standard).name).foregroundStyle(Theme.listSecondary) } label: { Text("Briefing Options") }
                    }
                    .accessibilityIdentifier("briefing-options-row")
                } header: {
                    Text("Briefing").foregroundStyle(Theme.listSecondary)
                }

                VoiceSection(choosing: $choosingVoice)

                Section {
                    NavigationLink {
                        AssistantSettingsView()
                    } label: {
                        LabeledContent { Text(assistantSummary).foregroundStyle(Theme.listSecondary) } label: { Label("Assistant", systemImage: "sparkles") }
                    }
                    .accessibilityIdentifier("assistant-row")
                } header: {
                    Text("Assistant").foregroundStyle(Theme.listSecondary)
                } footer: {
                    Text("Reminders, the evening wrap-up, spending, and which updates notify you.").foregroundStyle(Theme.listSecondary)
                }

                if SnowSeason.contains() {
                    Section {
                        Toggle(isOn: $snow) {
                            Label("Snowfall", systemImage: "snowflake")
                        }
                        .accessibilityIdentifier("snow-toggle")
                    } header: {
                        Text("Holidays").foregroundStyle(Theme.listSecondary)
                    } footer: {
                        Text("Snow over the app until January 6. Drag the snow into a snowball, put two together for a snowman, and shake your iPhone to clear it. Each page has a visitor to tap, and Santa drops presents as he passes. It stops with Reduce Motion or Low Power Mode.").foregroundStyle(Theme.listSecondary)
                    }
                }

                Section {
                    account
                    Link(destination: app.server) {
                        LabeledContent {
                            Text(app.server.host() ?? "").lineLimit(1)
                        } label: {
                            Label("Open Vaani on the Web", systemImage: "safari")
                        }
                    }
                    Button(role: .destructive) {
                        confirmUnpair = true
                    } label: {
                        Label("Unpair This iPhone", systemImage: "iphone.slash")
                    }
                    .foregroundStyle(Theme.hangUp)
                } header: {
                    Text("This iPhone").foregroundStyle(Theme.listSecondary)
                }

                Section {
                    NavigationLink {
                        AboutView()
                    } label: {
                        HStack(spacing: 14) {
                            Orb(mode: .idle, size: 30)
                                .frame(width: 36, height: 36)
                                .accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("About Vaani").font(Theme.sans(16, .semibold)).foregroundStyle(Theme.text)
                                Text("The idea behind her, and who made her").font(Theme.sans(13)).foregroundStyle(Theme.secondary)
                            }
                        }
                    }
                    .accessibilityIdentifier("about-row")
                } footer: {
                    about.padding(.top, 20)
                }
              }
              .vaaniRows()
            }
            .font(Theme.sans(17))
            .scrollContentBackground(.hidden)
            .scrollDismissesKeyboard(.interactively)
            .background(Backdrop())
            .navigationTitle("Settings")
            // Presented from the screen, not the row: a sheet on a lazy list row can fail to present
            // once the list has scrolled or a pushed screen has come back.
            .sheet(isPresented: $choosingVoice) {
                VoicePickerView()
                    .presentationDetents([.medium, .large])
                    .presentationCornerRadius(32)
                    .vaaniSheetBackground()
            }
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

    /// "21:00" as today's date at that time, and back.
    static func date(_ hhmm: String) -> Date {
        let p = hhmm.split(separator: ":").compactMap { Int($0) }
        return Calendar.current.date(bySettingHour: p.first ?? 21, minute: p.count > 1 ? p[1] : 0, second: 0, of: .now) ?? .now
    }

    static func hhmm(_ date: Date) -> String {
        let c = Calendar.current.dateComponents([.hour, .minute], from: date)
        // Evenings only (the server takes 5 PM to 11:30 PM).
        let h = min(23, max(17, c.hour ?? 21))
        let m = h == 23 ? min(30, c.minute ?? 0) : (c.minute ?? 0)
        return String(format: "%02d:%02d", h, m)
    }

    /// "Quiet 22:00–07:00", "3 off", or "All on".
    private var assistantSummary: String {
        if let q = app.notify.quiet { return "Quiet \(q.from)\u{2013}\(q.to)" }
        if !app.notify.off.isEmpty { return "\(app.notify.off.count) off" }
        return app.notify.digest ? "Bundled" : "All on"
    }

    // MARK: Account

    private var account: some View {
        HStack(spacing: 14) {
            Text(initial)
                .font(Theme.sans(17, .semibold))
                .foregroundStyle(Theme.ink)
                .frame(minWidth: 44, minHeight: 44)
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
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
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
    }
}

/// Everything Vaani does on her own, in groups: reminders, the evening, money, and notifications.
struct AssistantSettingsView: View {
    @Environment(AppState.self) private var app

    var body: some View {
        List {
          Group {
            Section {
                NavigationLink {
                    PlacesView()
                } label: {
                    LabeledContent { Text(app.places.isEmpty ? "None" : "\(app.places.count)").foregroundStyle(Theme.listSecondary) } label: { Label("Places", systemImage: "mappin.and.ellipse") }
                }
                .accessibilityIdentifier("places-row")
                Toggle(isOn: Binding(get: { app.checkinsEnabled }, set: { on in Task { await app.setCheckins(on) } })) {
                    Label("After-Meeting Check-Ins", systemImage: "bubble.left.and.text.bubble.right")
                }
                Toggle(isOn: Binding(get: { app.notify.notifies("commute") && app.locationAllowed }, set: { on in Task { await app.setCommute(on) } })) {
                    Label("Leave-By Alerts", systemImage: "car")
                }
            } header: {
                Text("Reminders").foregroundStyle(Theme.listSecondary)
            } footer: {
                Text("Ask Vaani \u{201C}remind me to buy milk when I get home\u{201D}: she reminds you when you reach a place saved here. After a meeting with other people, she asks how it went and sets up the follow-ups for your OK. Leave-By Alerts: for a meeting at an address, when to leave with traffic now (Apple Maps, worked out on this iPhone).").foregroundStyle(Theme.listSecondary)
            }

            Section {
                Toggle(isOn: Binding(get: { app.wrapUp.enabled }, set: { on in Task { await app.setWrapUp(WrapUpSettings(enabled: on, time: app.wrapUp.time)) } })) {
                    Label("Evening Wrap-Up", systemImage: "moon.stars")
                }
                if app.wrapUp.enabled {
                    DatePicker("Wrap-Up Time", selection: Binding(get: { SettingsView.date(app.wrapUp.time) }, set: { d in Task { await app.setWrapUp(WrapUpSettings(enabled: true, time: SettingsView.hhmm(d))) } }), displayedComponents: .hourAndMinute)
                    Button { app.playWrapUp() } label: { Label("Hear Today\u{2019}s Wrap-Up", systemImage: "play.circle") }
                }
            } header: {
                Text("Evening").foregroundStyle(Theme.listSecondary)
            }

            Section {
                Toggle(isOn: Binding(get: { app.moneySummary }, set: { on in Task { await app.setMoneySummary(on) } })) {
                    Label("Weekly Spending Summary", systemImage: "indianrupeesign.circle")
                }
            } header: {
                Text("Money").foregroundStyle(Theme.listSecondary)
            } footer: {
                Text("Monday morning, from your bank and UPI alert emails. Nothing about your spending is stored.").foregroundStyle(Theme.listSecondary)
            }

            Section {
                if app.notificationsAllowed == .denied {
                    Button {
                        if let url = URL(string: UIApplication.openNotificationSettingsURLString) { UIApplication.shared.open(url) }
                    } label: {
                        Label("Notifications Are Off on This iPhone", systemImage: "bell.slash")
                    }
                } else if app.notificationsAllowed == .notDetermined {
                    Button { Task { await app.allowNotifications(); await app.refresh() } } label: {
                        Label("Turn On Notifications", systemImage: "bell.badge")
                    }
                }
                Toggle(isOn: Binding(get: { app.notify.quiet != nil }, set: { on in save { $0.quiet = on ? .init(from: "22:00", to: "07:00") : nil } })) {
                    Label("Quiet Hours", systemImage: "moon.zzz")
                }
                if let q = app.notify.quiet {
                    DatePicker("From", selection: Binding(get: { Self.date(q.from) }, set: { d in save { $0.quiet?.from = Self.hhmm(d) } }), displayedComponents: .hourAndMinute)
                    DatePicker("To", selection: Binding(get: { Self.date(q.to) }, set: { d in save { $0.quiet?.to = Self.hhmm(d) } }), displayedComponents: .hourAndMinute)
                }
                Toggle(isOn: Binding(get: { app.notify.digest }, set: { on in save { $0.digest = on } })) {
                    Label("Bundle Into the Wrap-Up", systemImage: "tray.full")
                }
            } header: {
                Text("Notifications").foregroundStyle(Theme.listSecondary)
            } footer: {
                Text(app.notify.digest ? "Replies, birthdays and the like wait for the evening wrap-up. Reminders, trips and check-ins still come at their time." : "Updates in quiet hours wait until they end. Reminders and trips scheduled on this iPhone still come.").foregroundStyle(Theme.listSecondary)
            }

            Section {
                ForEach(app.notify.kinds ?? NotifyPrefs.defaultKinds) { k in
                    Toggle(k.label, isOn: Binding(get: { app.notify.notifies(k.id) }, set: { on in save { $0.off = on ? $0.off.filter { $0 != k.id } : $0.off + [k.id] } }))
                }
            } header: {
                Text("Notify Me About").foregroundStyle(Theme.listSecondary)
            } footer: {
                Text("Switched off, they\u{2019}re still listed on Today and on the web.").foregroundStyle(Theme.listSecondary)
            }
          }
          .vaaniRows()
        }
        .font(Theme.sans(17))
        .scrollContentBackground(.hidden)
        .background(Backdrop())
        .navigationTitle("Assistant")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await app.refreshNotificationStatus()
            await app.loadNotify()
        }
    }

    private func save(_ change: (inout NotifyPrefs) -> Void) {
        var next = app.notify
        change(&next)
        // The same time twice isn't quiet hours.
        if let q = next.quiet, q.from == q.to { return }
        Task { await app.setNotify(next) }
    }

    static func date(_ hhmm: String) -> Date {
        let p = hhmm.split(separator: ":").compactMap { Int($0) }
        return Calendar.current.date(bySettingHour: p.first ?? 22, minute: p.count > 1 ? p[1] : 0, second: 0, of: .now) ?? .now
    }

    static func hhmm(_ date: Date) -> String {
        let c = Calendar.current.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", c.hour ?? 22, c.minute ?? 0)
    }
}

/// Her voice (the one chosen: realistic or on the iPhone) and how fast she talks, as the "Voice" section.
struct VoiceSection: View {
    /// Shows the voice picker (presented by Settings).
    @Binding var choosing: Bool
    /// The chosen voice, observed so the row updates the moment it changes.
    @AppStorage("vaani.voice") private var voiceID: String?
    @AppStorage("vaani.rate") private var rate = 1.0
    /// Bumped when the app comes back, so newly downloaded voices appear.
    @State private var voicesSeen = 0
    @Environment(\.scenePhase) private var phase

    private static let speeds: [(Double, String)] = [(0.9, "0.9×"), (1.0, "1×"), (1.15, "1.15×"), (1.3, "1.3×")]

    var body: some View {
        let _ = (voiceID, voicesSeen) // re-read when either changes
        let current = VoiceCatalog.current
        let realistic = VoiceCatalog.realisticName
        Section {
            Button {
                choosing = true
            } label: {
                // Stacked at the accessibility sizes: the quality badge never squeezes the name.
                AdaptiveStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(realistic ?? current?.name ?? "System voice")
                            .font(Theme.sans(17, .semibold))
                            .foregroundStyle(Theme.text)
                        Text(realistic != nil ? "Voice by ElevenLabs · falls back to \(current?.name ?? "the iPhone voice")" : current.map { "English · \($0.region)" } ?? "English")
                            .font(Theme.sans(13))
                            .foregroundStyle(Theme.secondary)
                    }
                    Spacer(minLength: 0)
                    if realistic != nil {
                        Text("Realistic")
                            .fixedSize()
                            .font(Theme.sans(12, .semibold))
                            .foregroundStyle(Theme.ink)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(Capsule().fill(Theme.live))
                    } else if let current {
                        Text(current.qualityLabel)
                            .fixedSize()
                            .font(Theme.sans(12, .semibold))
                            .foregroundStyle(current.quality == 3 ? Theme.ink : Theme.text)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(Capsule().fill(current.quality == 3 ? Theme.text : Theme.raised))
                    }
                }
                .contentShape(Rectangle())
            }
            .accessibilityHint("Choose her voice")
            .accessibilityIdentifier("voice-row")

            Picker("Speed", selection: $rate) {
                ForEach(Self.speeds, id: \.0) { value, label in
                    Text(label).tag(value).accessibilityLabel("\(label) speed")
                }
            }
            .pickerStyle(.segmented)
            .sensoryFeedback(.selection, trigger: rate)

            // Hindi lines (Hinglish too) are read by a Hindi voice: which one, and how to get a better one.
            LabeledContent("Hindi") {
                Text(VoiceCatalog.hindi.map { "\($0.name) \u{00B7} \($0.qualityLabel)" } ?? "Not on this iPhone").foregroundStyle(Theme.listSecondary)
            }
            .accessibilityIdentifier("hindi-voice")
            if !VoiceCatalog.hasPremium && realistic == nil {
                // iOS has no public link to Spoken Content: this opens Settings, the closest it allows.
                Button("Get a Premium Voice in Settings") {
                    if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                }
            }
        } header: {
            Text("Voice").foregroundStyle(Theme.listSecondary)
        } footer: {
            if !VoiceCatalog.hasPremium && realistic == nil {
                Text("For the most natural voice, download a Premium one: Settings › Accessibility › Spoken Content › Voices › English (and Hindi, for Hindi replies).").foregroundStyle(Theme.listSecondary)
            }
        }
        .onChange(of: phase) { _, now in if now == .active { voicesSeen += 1 } }
    }
}

/// Places saved on this iPhone ("Home", "Office"), for reminders when you get there. Where they are
/// stays on the phone; Vaani only knows their names.
struct PlacesView: View {
    @Environment(AppState.self) private var app
    @State private var name = ""
    @State private var saving = false
    @State private var problem: String?
    @FocusState private var naming: Bool

    var body: some View {
        List {
            Group {
                Section {
                    TextField("Name this spot, like Home or Office", text: $name)
                        .focused($naming)
                        .submitLabel(.done)
                        .onSubmit(save)
                        .textInputAutocapitalization(.words)
                    Button(action: save) {
                        HStack {
                            Label("Save Where I Am Now", systemImage: "location.fill")
                            Spacer()
                            if saving { ProgressView() }
                        }
                    }
                    .disabled(saving || name.trimmingCharacters(in: .whitespaces).isEmpty)
                    if let problem {
                        Label(problem, systemImage: "exclamationmark.triangle.fill").font(Theme.sans(14)).foregroundStyle(Theme.attention)
                    }
                } header: {
                    Text("Add a place").foregroundStyle(Theme.listSecondary)
                } footer: {
                    Text("Stand at the place and save it. Saving the same name again moves it here.").foregroundStyle(Theme.listSecondary)
                }

                if !app.places.isEmpty {
                    Section {
                        ForEach(app.places) { place in
                            Label(place.name, systemImage: "mappin.circle")
                                .swipeActions {
                                    Button(role: .destructive) { Task { await app.removePlace(place) } } label: { Label("Remove", systemImage: "trash") }
                                }
                                .contextMenu {
                                    Button(role: .destructive) { Task { await app.removePlace(place) } } label: { Label("Remove \(place.name)", systemImage: "trash") }
                                }
                        }
                    } header: {
                        Text("Saved").foregroundStyle(Theme.listSecondary)
                    }
                }

                if !app.placeReminders.isEmpty {
                    Section {
                        ForEach(app.placeReminders) { r in
                            VStack(alignment: .leading, spacing: 2) {
                                Text(r.text).foregroundStyle(Theme.text)
                                Text("\(r.on == "leave" ? "When you leave" : "When you reach") \(r.place)\(app.places.contains { $0.key == r.key } ? "" : " · save this place to start")")
                                    .font(Theme.sans(13))
                                    .foregroundStyle(Theme.listSecondary)
                            }
                            .accessibilityElement(children: .combine)
                        }
                    } header: {
                        Text("Waiting for a place").foregroundStyle(Theme.listSecondary)
                    }
                }
            }
            .vaaniRows()
        }
        .font(Theme.sans(17))
        .scrollContentBackground(.hidden)
        .background(Backdrop())
        .navigationTitle("Places")
        .navigationBarTitleDisplayMode(.inline)
        .task { await app.syncPlaceReminders() }
    }

    private func save() {
        let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !n.isEmpty, !saving else { return }
        saving = true
        problem = nil
        naming = false
        Task {
            defer { saving = false }
            do {
                try await app.saveCurrentPlace(named: n)
                name = ""
            } catch {
                problem = error.localizedDescription
            }
        }
    }
}
