import SwiftUI

/// How the call goes: how much she reads, which sections, and what she asks, as list sections.
/// Shown at the top of the Briefings page and on Settings › Briefing Options.
struct BriefingOptionsSections: View {
    @State private var length = CallPreferences.length
    @State private var rules: [String: CallPreferences.Rule] = Dictionary(uniqueKeysWithValues: CallPreferences.optional.map { ($0.id, CallPreferences.rule($0.id)) })
    @State private var askSnooze = CallPreferences.askSnooze
    @State private var snoozeMinutes = CallPreferences.snoozeMinutes
    @State private var askLength = CallPreferences.askLength
    @State private var talkBack = CallPreferences.talkBack
    @State private var startOnSpeaker = CallPreferences.startOnSpeaker
    @State private var canListen = Listener.isAuthorized
    @State private var denied = Listener.isDenied
    @Environment(\.scenePhase) private var phase

    var body: some View {
        Group {
            Section {
                Picker("Length", selection: $length) {
                    ForEach(BriefingLength.allCases) { Text($0.name).tag($0) }
                }
                .pickerStyle(.segmented)
                .listRowSeparator(.hidden)
            } header: {
                Text("Length").foregroundStyle(Theme.listSecondary)
            } footer: {
                Text(askLength ? "\(length.detail). She'll still ask on the call, and this is what you get if you don't answer." : "\(length.detail).").foregroundStyle(Theme.listSecondary)
                    .contentTransition(.opacity)
            }

            Section {
                LabeledContent {
                    Text("Always")
                } label: {
                    Label("Needs attention", systemImage: "exclamationmark.circle.fill")
                }
                ForEach(CallPreferences.optional, id: \.id) { section in
                    Picker(selection: binding(for: section.id)) {
                        ForEach(CallPreferences.Rule.allCases) { Text($0.name).tag($0) }
                    } label: {
                        Label(section.name, systemImage: section.symbol)
                    }
                }
            } header: {
                Text("Sections").foregroundStyle(Theme.listSecondary)
            }

            Section {
                Toggle(isOn: $startOnSpeaker) {
                    rowText("Start on Speaker", "Off: she speaks through the earpiece at the top, like a phone call, and the screen turns off at your ear. Switch any time with the Speaker button. AirPods and headphones are used when connected.")
                }
                .tint(Theme.answer)
                Toggle(isOn: $askSnooze) {
                    rowText("Ask If It's a Good Time", "After the greeting: “Is this a good time for your briefing?” If not, she asks when to call back, and rings again then with a fresh briefing.")
                }
                .tint(Theme.answer)
                if askSnooze {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("If you don't say when, call back after").font(Theme.sans(13)).foregroundStyle(Theme.secondary)
                        Picker("Call back after", selection: $snoozeMinutes) {
                            ForEach([5, 10, 15, 30], id: \.self) { Text("\($0) min").tag($0) }
                        }
                        .pickerStyle(.segmented)
                    }
                    .padding(.vertical, 4)
                }
                Toggle(isOn: $askLength) {
                    rowText("Ask How Much I Want to Hear", "Then: “Quick, the usual, or all the details?”")
                }
                .tint(Theme.answer)
                Toggle(isOn: $talkBack) {
                    rowText("Live Conversation", "Talk any time, even over her. Ask anything, or have her do it: “reply to Priya that I'll send it by noon”. She reads every change back and only makes it when you say yes.")
                }
                .tint(Theme.answer)
                if (askSnooze || askLength || talkBack) && !canListen {
                    AdaptiveStack(spacing: 12) {
                        Image(systemName: "mic.fill").foregroundStyle(Theme.answer).accessibilityHidden(true)
                        Text(denied ? "To answer by voice, allow the microphone and speech recognition for Vaani in Settings. Buttons work either way." : "Answer by voice: allow the microphone. She listens only while you talk with her, on your iPhone.")
                            .font(Theme.sans(13))
                            .foregroundStyle(Theme.secondary)
                        Spacer(minLength: 0)
                        Button(denied ? "Open Settings" : "Allow") {
                            if denied {
                                if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                            } else {
                                Task {
                                    canListen = await Listener.requestPermission()
                                    denied = Listener.isDenied
                                }
                            }
                        }
                        .buttonStyle(.bordered)
                    }
                }
            } header: {
                Text("On the Call").foregroundStyle(Theme.listSecondary)
            }
        }
        .vaaniRows()
        .animation(.smooth, value: askSnooze)
        .animation(.smooth, value: canListen)
        .sensoryFeedback(.selection, trigger: length)
        .onChange(of: length) { _, v in CallPreferences.length = v }
        .onChange(of: askSnooze) { _, v in CallPreferences.askSnooze = v }
        .onChange(of: snoozeMinutes) { _, v in CallPreferences.snoozeMinutes = v }
        .onChange(of: askLength) { _, v in CallPreferences.askLength = v }
        .onChange(of: talkBack) { _, v in CallPreferences.talkBack = v }
        .onChange(of: startOnSpeaker) { _, v in CallPreferences.startOnSpeaker = v }
        .onChange(of: phase) { _, now in
            if now == .active {
                canListen = Listener.isAuthorized
                denied = Listener.isDenied
            }
        }
    }

    private func rowText(_ title: String, _ detail: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title).font(Theme.sans(16, .semibold)).foregroundStyle(Theme.text)
            Text(detail).font(Theme.sans(13)).foregroundStyle(Theme.secondary)
        }
    }

    private func binding(for id: String) -> Binding<CallPreferences.Rule> {
        Binding(get: { rules[id] ?? .always }, set: { rule in
            rules[id] = rule
            CallPreferences.setRule(rule, for: id)
        })
    }
}

/// Settings › Briefing Options: the same options as on the Briefings page, in place.
struct BriefingOptionsView: View {
    var body: some View {
        List {
            BriefingOptionsSections()
            NewsTopicsSection().vaaniRows()
        }
            .font(Theme.sans(17))
            .scrollContentBackground(.hidden)
            .background(Backdrop())
            .navigationTitle("Briefing Options")
            .navigationBarTitleDisplayMode(.inline)
    }
}

/// Up to three topics, a headline each on the morning call.
struct NewsTopicsSection: View {
    @Environment(AppState.self) private var app
    @State private var topics: [String] = []
    @State private var adding = ""
    @State private var problem: String?

    var body: some View {
        Section {
            ForEach(topics, id: \.self) { t in
                Text(t)
                    .swipeActions { Button(role: .destructive) { save(topics.filter { $0 != t }) } label: { Label("Remove", systemImage: "trash") } }
            }
            if topics.count < 3 {
                TextField("Add a topic, like AI or cricket", text: $adding)
                    .submitLabel(.done)
                    .onSubmit {
                        let t = adding.trimmingCharacters(in: .whitespaces)
                        guard !t.isEmpty else { return }
                        adding = ""
                        save(topics + [t])
                    }
            }
            if let problem { Text(problem).foregroundStyle(Theme.attention) }
        } header: {
            Text("In the news").foregroundStyle(Theme.listSecondary)
        } footer: {
            Text("A headline for each topic on the morning call. Swipe to remove.").foregroundStyle(Theme.listSecondary)
        }
        .task {
            guard app.isPaired, !app.demo else { return }
            topics = (try? await app.api.newsTopics()) ?? []
        }
    }

    private func save(_ next: [String]) {
        let before = topics
        topics = next
        problem = nil
        Task {
            do { topics = try await app.api.setNewsTopics(next) } catch {
                topics = before
                problem = error.localizedDescription
            }
        }
    }
}
