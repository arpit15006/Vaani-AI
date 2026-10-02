import SwiftUI

/// How the call goes: how much she reads, which sections, and what she asks.
/// Shown at the top of the Briefings page, under "How she briefs you".
struct BriefingCard: View {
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
    @Namespace private var pill

    var body: some View {
        Card {
            VStack(alignment: .leading, spacing: 20) {
                // Length
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 6) {
                        ForEach(BriefingLength.allCases) { option in
                            let on = option == length
                            Button {
                                withAnimation(.spring(response: 0.35, dampingFraction: 0.8)) { length = option }
                            } label: {
                                Text(option.name)
                                    .font(Theme.sans(14, on ? .semibold : .regular))
                                    .foregroundStyle(on ? Theme.ink : Theme.secondary)
                                    .frame(maxWidth: .infinity, minHeight: 44)
                                    .background {
                                        if on { Capsule().fill(Theme.text).matchedGeometryEffect(id: "length", in: pill) } else { Capsule().fill(Theme.raised) }
                                    }
                            }
                            .pressable()
                            .accessibilityAddTraits(on ? .isSelected : [])
                        }
                    }
                    Text(askLength ? "\(length.detail). She'll still ask on the call, and this is what you get if you don't answer." : "\(length.detail).")
                        .font(Theme.sans(13))
                        .foregroundStyle(Theme.tertiary)
                        .contentTransition(.opacity)
                }

                // Sections
                VStack(spacing: 0) {
                    SectionRow(symbol: "exclamationmark.circle.fill", tint: Theme.attention, name: "Needs attention") {
                        Text("Always").font(Theme.sans(14)).foregroundStyle(Theme.tertiary)
                    }
                    ForEach(CallPreferences.optional, id: \.id) { section in
                        Divider().overlay(Theme.hairline).padding(.leading, 48)
                        SectionRow(symbol: section.symbol, tint: section.id == "weather" ? Theme.live : Theme.text, name: section.name) {
                            Menu {
                                Picker(section.name, selection: binding(for: section.id)) {
                                    ForEach(CallPreferences.Rule.allCases) { Text($0.name).tag($0) }
                                }
                            } label: {
                                HStack(spacing: 4) {
                                    Text(rules[section.id]?.name ?? "Every day")
                                    Image(systemName: "chevron.up.chevron.down").scaledSystemFont(11, .semibold)
                                }
                                .font(Theme.sans(14, .medium))
                                .foregroundStyle(rules[section.id] == .never ? Theme.tertiary : Theme.text)
                            }
                        }
                    }
                }

                // On the call
                VStack(alignment: .leading, spacing: 14) {
                    Text("On the call").font(Theme.sans(13)).foregroundStyle(Theme.tertiary)
                    ToggleRow(title: "Start on speaker", detail: "Off: she speaks through the earpiece at the top, like a phone call, and the screen turns off at your ear. Switch any time with the Speaker button. AirPods and headphones are used when connected.", isOn: $startOnSpeaker)
                    ToggleRow(title: "Ask if it's a good time", detail: "After the greeting: “Is this a good time for your briefing?” If not, she asks when to call back, and rings again then with a fresh briefing.", isOn: $askSnooze)
                    if askSnooze {
                        Text("If you don't say when").font(Theme.sans(13)).foregroundStyle(Theme.tertiary)
                        HStack(spacing: 6) {
                            ForEach([5, 10, 15, 30], id: \.self) { m in
                                let on = m == snoozeMinutes
                                Button {
                                    withAnimation(.snappy) { snoozeMinutes = m }
                                } label: {
                                    Text("\(m) min")
                                        .font(Theme.sans(14, on ? .semibold : .regular))
                                        .foregroundStyle(on ? Theme.ink : Theme.secondary)
                                        .frame(maxWidth: .infinity, minHeight: 44)
                                        .background(Capsule().fill(on ? Theme.text : Theme.raised))
                                }
                                .pressable()
                                .accessibilityLabel("Call back after \(m) minutes")
                                .accessibilityAddTraits(on ? .isSelected : [])
                            }
                        }
                        .transition(.opacity.combined(with: .move(edge: .top)))
                    }
                    ToggleRow(title: "Ask how much I want to hear", detail: "Then: “Quick, the usual, or all the details?”", isOn: $askLength)
                    ToggleRow(title: "Live conversation", detail: "Talk any time, even over her. Ask anything, or have her do it: “reply to Priya that I'll send it by noon”. She reads every change back and only makes it when you say yes.", isOn: $talkBack)

                    if (askSnooze || askLength || talkBack) && !canListen {
                        HStack(spacing: 12) {
                            Image(systemName: "mic.fill").foregroundStyle(Theme.answer)
                            Text(denied ? "To answer by voice, allow the microphone and speech recognition for Vaani in Settings. Buttons work either way." : "Answer by voice: allow the microphone. She listens only while you talk with her, on your iPhone.")
                                .font(Theme.sans(13))
                                .foregroundStyle(Theme.secondary)
                            Spacer(minLength: 0)
                            Button(denied ? "Settings" : "Allow") {
                                if denied {
                                    if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                                } else {
                                    Task {
                                        canListen = await Listener.requestPermission()
                                        denied = Listener.isDenied
                                    }
                                }
                            }
                            .buttonStyle(.glass)
                        }
                        .padding(12)
                        .background(RoundedRectangle(cornerRadius: 16).fill(Theme.answer.opacity(0.08)))
                    }
                }
            }
        }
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

    private func binding(for id: String) -> Binding<CallPreferences.Rule> {
        Binding(get: { rules[id] ?? .always }, set: { rule in
            rules[id] = rule
            CallPreferences.setRule(rule, for: id)
        })
    }
}

private struct SectionRow<Trailing: View>: View {
    let symbol: String
    let tint: Color
    let name: String
    @ViewBuilder var trailing: Trailing

    var body: some View {
        HStack(spacing: 14) {
            Image(systemName: symbol)
                .scaledSystemFont(15)
                .foregroundStyle(tint)
                .frame(minWidth: 34, minHeight: 34)
                .background(Circle().fill(Theme.raised))
            Text(name).font(Theme.sans(16, .medium)).foregroundStyle(Theme.text)
            Spacer()
            trailing
        }
        .padding(.vertical, 8)
    }
}

private struct ToggleRow: View {
    let title: String
    let detail: String
    @Binding var isOn: Bool

    var body: some View {
        Toggle(isOn: $isOn) {
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(Theme.sans(15, .semibold)).foregroundStyle(Theme.text)
                Text(detail).font(Theme.sans(13)).foregroundStyle(Theme.secondary)
            }
        }
        .tint(Theme.answer)
    }
}
