import SwiftUI

/// People: Vaani reaching people for you (a phone call, or a link they open to
/// talk to her in the browser), and the contacts she's allowed to reach.
struct PeopleView: View {
    @Environment(AppState.self) private var app
    @State private var picking = false
    @State private var typing = false
    @State private var problems: [String] = []
    @State private var saving = false
    /// Edit shows a remove button on each person (touch and hold works too).
    @State private var editingContacts = false
    /// The conversation open on its own page (its id: the app keeps the latest copy).
    @State private var detail: String?

    private var conversations: [OutboundCall] { app.voice?.calls ?? [] }

    var body: some View {
        NavigationStack {
            Group {
                if app.demo {
                    demoState
                } else {
                    list
                }
            }
            .background(Backdrop())
            .navigationTitle("People")
            .navigationDestination(item: $detail) { id in
                if let call = conversations.first(where: { $0.id == id }) {
                    OutboundCallDetail(call: call)
                } else {
                    ContentUnavailableView("This conversation is gone", systemImage: "person.2", description: Text("It's no longer kept.").foregroundStyle(Theme.listSecondary))
                }
            }
        }
        .task { await app.loadVoice() }
        .sheet(isPresented: $picking) {
            ContactPicker(onPick: add) { picking = false }
                .ignoresSafeArea()
        }
        .sheet(isPresented: $typing) {
            NewContactSheet { name, phone, email in add([(name, phone, email)]) }
                .presentationDetents([.height(380), .large])
                // The system sheet background: it keeps text legible whatever is underneath (ultra-thin let a white button show through).
                .presentationCornerRadius(32)
                .vaaniSheetBackground()
        }
    }

    /// Sample mode (screenshots): there's no one to reach, so say what this page is for.
    private var demoState: some View {
        ContentUnavailableView {
            Label("No one yet", systemImage: "person.2")
        } description: {
            Text("On a paired iPhone, Vaani reaches out to people for you: she sends them a link by email or WhatsApp, and they talk to her in their browser. Add the people she may reach, then ask her: “reach out to Priya about tomorrow”.").foregroundStyle(Theme.listSecondary)
        }
    }

    private var list: some View {
        List {
            Section {
                if app.voice == nil, let problem = app.voiceProblem {
                    // Couldn't load (offline, the server): say so, and try again on a tap, never a spinner forever.
                    VStack(alignment: .leading, spacing: 10) {
                        Label(problem, systemImage: "wifi.exclamationmark")
                            .font(Theme.sans(15))
                            .foregroundStyle(Theme.secondary)
                        Button {
                            Task { await app.loadVoice() }
                        } label: {
                            Text("Try Again").font(Theme.sans(15, .semibold)).frame(minHeight: 44)
                        }
                        .buttonStyle(.glass)
                    }
                    .padding(.vertical, 4)
                    .listRowBackground(Theme.rowFill)
                } else if app.voice == nil {
                    // The shape of what's coming, not a spinner; VoiceOver hears "Loading conversations" once.
                    ForEach(0..<2, id: \.self) { i in
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Priya Sharma about tomorrow").font(Theme.sans(16, .semibold))
                            Text("Talked yesterday, a change waits").font(Theme.sans(14))
                        }
                        .padding(.vertical, 4)
                        .redacted(reason: .placeholder)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel("Loading conversations")
                        .accessibilityHidden(i > 0)
                        .listRowBackground(Theme.rowFill)
                    }
                } else if let voice = app.voice, !voice.available, conversations.isEmpty {
                    Text(voice.reason ?? "Vaani can't reach people for this account yet.")
                        .font(Theme.sans(15))
                        .foregroundStyle(Theme.secondary)
                        .listRowBackground(Theme.rowFill)
                } else if conversations.isEmpty {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("No conversations yet").font(Theme.sans(15, .semibold)).foregroundStyle(Theme.text)
                        Text("Ask her when you talk or chat: “remind Priya about tomorrow”. She reads you what she'll say first.")
                            .font(Theme.sans(14))
                            .foregroundStyle(Theme.secondary)
                    }
                    .padding(.vertical, 6)
                    .listRowBackground(Theme.rowFill)
                }
                ForEach(conversations) { call in
                    VStack(alignment: .leading, spacing: 0) {
                        Button { detail = call.id } label: { OutboundCallRow(call: call) }
                            .pressable()
                            .accessibilityHint("Shows what she said and what came of it")
                        if call.awaitsYes {
                            ChangeApproval(call: call).padding(.bottom, 10)
                        } else if let url = call.whatsappUrl, call.openedAt == nil {
                            WhatsAppButton(url: url).padding(.leading, 48).padding(.bottom, 10)
                        } else if let url = call.followUp?.whatsappUrl {
                            WhatsAppButton(url: url, label: "Send the Confirmation").padding(.leading, 48).padding(.bottom, 10)
                        }
                    }
                    .listRowBackground(Theme.rowFill)
                }
            } header: {
                Text("Conversations").foregroundStyle(Theme.listSecondary)
            } footer: {
                if let voice = app.voice, voice.available {
                    Text("\(voice.minutesLeft) of \(voice.minutesPerMonth) conversation minutes left this month. Each conversation ends after three minutes at most. What was said is kept for a month.").foregroundStyle(Theme.listSecondary)
                        .font(Theme.sans(12))
                        .monospacedDigit()
                }
            }

            Section {
                if app.contacts.isEmpty {
                    Text("No one yet. Add someone and she can reach them for you.")
                        .font(Theme.sans(14))
                        .foregroundStyle(Theme.secondary)
                        .listRowBackground(Theme.rowFill)
                } else {
                    FlowLayout(spacing: 8, centered: false) {
                        ForEach(app.contacts) { c in
                            ContactChip(contact: c, editing: editingContacts) { remove(c) }
                        }
                    }
                    .padding(.vertical, 6)
                    .listRowBackground(Theme.rowFill)
                }
                HStack(spacing: 10) {
                    Button {
                        picking = true
                    } label: {
                        Label("From Contacts", systemImage: "person.crop.circle.badge.plus")
                            .font(Theme.sans(15, .medium))
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.glass)
                    Button {
                        typing = true
                    } label: {
                        Label("Type a Number", systemImage: "keyboard")
                            .font(Theme.sans(15, .medium))
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.glass)
                }
                .disabled(saving)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 6, leading: 0, bottom: 6, trailing: 0))
                if saving {
                    HStack(spacing: 8) {
                        ProgressView().tint(Theme.secondary)
                        Text("Saving…").font(Theme.sans(13)).foregroundStyle(Theme.secondary)
                    }
                    .listRowBackground(Color.clear)
                }
                ForEach(problems, id: \.self) { p in
                    Label(p, systemImage: "exclamationmark.circle")
                        .font(Theme.sans(13))
                        .foregroundStyle(Theme.attention)
                        .listRowBackground(Color.clear)
                }
            } header: {
                HStack {
                    Text("Contacts she can reach").foregroundStyle(Theme.listSecondary)
                    Spacer()
                    if !app.contacts.isEmpty {
                        Button(editingContacts ? "Done" : "Edit") { withAnimation(.smooth) { editingContacts.toggle() } }
                            .font(Theme.sans(15, .medium))
                            .textCase(nil)
                            .frame(minHeight: 44)
                    }
                }
            } footer: {
                Text("She only reaches people on this list, and only when you ask. Tap Edit to remove someone.").foregroundStyle(Theme.listSecondary)
                    .font(Theme.sans(12))
            }
        }
        .scrollContentBackground(.hidden)
        .refreshable { await app.loadVoice() }
        .animation(.smooth, value: problems)
        .animation(.smooth, value: app.contacts)
        .animation(.smooth, value: conversations)
    }

    private func add(_ people: [(name: String, phone: String, email: String?)]) {
        guard !people.isEmpty else { return }
        Task {
            saving = true
            do {
                problems = try await app.add(contacts: people)
            } catch {
                problems = [error.localizedDescription]
            }
            saving = false
        }
    }

    private func remove(_ c: PhoneContact) {
        Task {
            do {
                try await app.remove(contact: c)
            } catch {
                problems = [error.localizedDescription]
            }
        }
    }
}
