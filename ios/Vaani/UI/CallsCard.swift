import Contacts
import ContactsUI
import SwiftUI

/// On the home screen: the calls she makes for you (minutes left, the latest few),
/// and the people she's allowed to phone.
struct CallsCard: View {
    @Environment(AppState.self) private var app
    @State private var showingAll = false
    @State private var picking = false
    @State private var typing = false
    @State private var problems: [String] = []
    @State private var saving = false
    @State private var detail: OutboundCall?

    private var recent: [OutboundCall] { Array((app.voice?.calls ?? []).prefix(3)) }

    var body: some View {
        Card {
            VStack(alignment: .leading, spacing: 18) {
                HStack {
                    Eyebrow(text: "Calls she makes")
                    Spacer()
                    if !(app.voice?.calls ?? []).isEmpty {
                        Button("See all") { showingAll = true }
                            .font(Theme.sans(13, .medium))
                            .foregroundStyle(Theme.secondary)
                            .frame(minHeight: 44)
                    }
                }

                if let voice = app.voice {
                    if voice.available {
                        Text("\(voice.minutesLeft) of \(voice.minutesPerMonth) minutes left this month")
                            .font(Theme.sans(15))
                            .foregroundStyle(Theme.secondary)
                            .monospacedDigit()
                    } else {
                        Text(voice.reason ?? "Calls aren't available for this account yet.")
                            .font(Theme.sans(15))
                            .foregroundStyle(Theme.tertiary)
                    }
                } else {
                    Text("Checking…")
                        .font(Theme.sans(15))
                        .foregroundStyle(Theme.tertiary)
                }

                if !recent.isEmpty {
                    VStack(spacing: 0) {
                        ForEach(recent) { call in
                            Button { detail = call } label: { OutboundCallRow(call: call) }
                                .pressable()
                            if let url = call.whatsappUrl, call.openedAt == nil {
                                WhatsAppButton(url: url).padding(.leading, 48).padding(.bottom, 10)
                            } else if let url = call.followUp?.whatsappUrl {
                                WhatsAppButton(url: url, label: "Send the confirmation").padding(.leading, 48).padding(.bottom, 10)
                            }
                            if call.id != recent.last?.id { Divider().overlay(Theme.hairline).padding(.leading, 48) }
                        }
                    }
                }

                // Who she may call
                VStack(alignment: .leading, spacing: 12) {
                    Text("People she can call").font(Theme.sans(13)).foregroundStyle(Theme.tertiary)
                    if app.contacts.isEmpty {
                        Text("No one yet. Add someone and she can ring them for you.")
                            .font(Theme.sans(14))
                            .foregroundStyle(Theme.secondary)
                    } else {
                        ScrollView(.horizontal) {
                            HStack(spacing: 8) {
                                ForEach(app.contacts) { c in
                                    ContactChip(contact: c) { remove(c) }
                                }
                            }
                        }
                        .scrollIndicators(.hidden)
                        .scrollClipDisabled()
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
                            Label("Type a number", systemImage: "keyboard")
                                .font(Theme.sans(15, .medium))
                                .frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .buttonStyle(.glass)
                    }
                    .disabled(saving)
                    if saving {
                        HStack(spacing: 8) {
                            ProgressView().tint(Theme.secondary)
                            Text("Saving…").font(Theme.sans(13)).foregroundStyle(Theme.secondary)
                        }
                    }
                    ForEach(problems, id: \.self) { p in
                        Label(p, systemImage: "exclamationmark.circle")
                            .font(Theme.sans(13))
                            .foregroundStyle(Theme.attention)
                    }
                    Text("Say “call Priya and remind her about tomorrow” on a call or in chat. She reads you the script first and never agrees to anything without you.")
                        .font(Theme.sans(12))
                        .foregroundStyle(Theme.tertiary)
                }
            }
        }
        .animation(.smooth, value: problems)
        .animation(.smooth, value: app.contacts)
        .sheet(isPresented: $showingAll) {
            CallsView()
                .presentationDetents([.large])
                .presentationBackground(.ultraThinMaterial)
                .presentationCornerRadius(32)
        }
        .sheet(item: $detail) { call in
            NavigationStack { OutboundCallDetail(call: call) }
                .presentationDetents([.large])
                .presentationBackground(.ultraThinMaterial)
                .presentationCornerRadius(32)
        }
        .sheet(isPresented: $picking) {
            ContactPicker(onPick: add) { picking = false }
                .ignoresSafeArea()
        }
        .sheet(isPresented: $typing) {
            NewContactSheet { name, phone, email in add([(name, phone, email)]) }
                .presentationDetents([.height(380), .large])
                .presentationBackground(.ultraThinMaterial)
                .presentationCornerRadius(32)
        }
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

/// WhatsApp can't be sent for you: this opens it with Vaani's message filled in.
struct WhatsAppButton: View {
    let url: String
    var label = "Send on WhatsApp"

    var body: some View {
        if let link = URL(string: url) {
            Link(destination: link) {
                Label(label, systemImage: "paperplane.fill")
                    .font(Theme.sans(14, .semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 16)
                    .frame(minHeight: 44)
                    .background(Capsule().fill(Color(red: 0.145, green: 0.827, blue: 0.4)))
            }
            .pressable()
            .accessibilityHint("Opens WhatsApp with the message ready to send")
        }
    }
}

/// One call: who, how it's going, and what came of it.
private struct OutboundCallRow: View {
    let call: OutboundCall

    var body: some View {
        HStack(spacing: 14) {
            Image(systemName: symbol)
                .font(.system(size: 15))
                .foregroundStyle(tint)
                .symbolEffect(.pulse, options: .repeating, isActive: call.status == "calling")
                .frame(width: 34, height: 34)
                .background(Circle().fill(Theme.raised))
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(call.contact.name).font(Theme.sans(15, .semibold)).foregroundStyle(Theme.text).lineLimit(1)
                    Text("·").foregroundStyle(Theme.tertiary)
                    Text(call.statusLabel).font(Theme.sans(13, .medium)).foregroundStyle(call.isLive ? Theme.live : Theme.secondary)
                }
                Text(call.outcomeLine).font(Theme.sans(13)).foregroundStyle(Theme.secondary).lineLimit(1)
            }
            Spacer()
            Image(systemName: "chevron.right").foregroundStyle(Theme.tertiary)
        }
        .padding(.vertical, 10)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private var symbol: String {
        if call.via == "link", call.isLive { return call.openedAt == nil ? "link" : "waveform" }
        return switch call.status {
        case "queued", "calling": "phone.fill"
        case "no_answer": "phone.down.fill"
        case "voicemail": "recordingtape"
        case "failed": "phone.badge.waveform.fill"
        default: "checkmark"
        }
    }

    private var tint: Color {
        switch call.status {
        case "queued", "calling": Theme.live
        case "failed": Theme.hangUp
        case "done": Theme.answer
        default: Theme.text
        }
    }
}

/// A person she may call: first name and number, long-press to remove.
private struct ContactChip: View {
    let contact: PhoneContact
    var remove: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            Text(String(contact.firstName.prefix(1)).uppercased())
                .font(Theme.sans(12, .semibold))
                .foregroundStyle(Theme.ink)
                .frame(width: 26, height: 26)
                .background(Circle().fill(Theme.text))
            VStack(alignment: .leading, spacing: 0) {
                Text(contact.firstName).font(Theme.sans(14, .medium)).foregroundStyle(Theme.text).lineLimit(1)
                Text(contact.shown).font(Theme.sans(12)).foregroundStyle(Theme.secondary).lineLimit(1)
            }
        }
        .padding(.leading, 6)
        .padding(.trailing, 12)
        .frame(minHeight: 44)
        .background(Capsule().fill(Theme.raised))
        .contextMenu {
            Button(role: .destructive, action: remove) { Label("Remove \(contact.firstName)", systemImage: "trash") }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(contact.name), \(contact.shown)")
        .accessibilityHint("Long press to remove")
        .accessibilityAction(named: "Remove", remove)
    }
}

/// Every call she's made, newest first. Tap one for the script, the outcome and the transcript.
struct CallsView: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var detail: OutboundCall?

    private var calls: [OutboundCall] { app.voice?.calls ?? [] }

    var body: some View {
        NavigationStack {
            List {
                if calls.isEmpty {
                    ContentUnavailableView("No calls yet", systemImage: "phone.arrow.up.right", description: Text("Ask her on a call or in chat: “call Priya and remind her about tomorrow”."))
                        .listRowBackground(Color.clear)
                } else {
                    ForEach(groups, id: \.title) { group in
                        Section(group.title) {
                            ForEach(group.calls) { call in
                                Button { detail = call } label: { OutboundCallRow(call: call) }
                                    .listRowBackground(Color.white.opacity(0.04))
                            }
                        }
                    }
                    if let voice = app.voice {
                        Section {
                            HStack {
                                Label("This month", systemImage: "clock")
                                Spacer()
                                Text("\(voice.minutesLeft) of \(voice.minutesPerMonth) min left")
                                    .foregroundStyle(Theme.secondary)
                                    .monospacedDigit()
                            }
                            .font(Theme.sans(15))
                            .listRowBackground(Color.white.opacity(0.04))
                        } footer: {
                            Text("Each call is cut off after three minutes, and she only rings people between 8 am and 9 pm their time. What was said is kept for a month.")
                                .font(Theme.sans(12))
                        }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .navigationTitle("Calls she made")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .refreshable { await app.loadVoice() }
            .sheet(item: $detail) { call in
                NavigationStack { OutboundCallDetail(call: call) }
                    .presentationDetents([.large])
                    .presentationBackground(.ultraThinMaterial)
                    .presentationCornerRadius(32)
            }
        }
        .task { await app.loadVoice() }
    }

    private var groups: [(title: String, calls: [OutboundCall])] {
        let cal = Calendar.current
        var out: [(title: String, calls: [OutboundCall])] = []
        for call in calls {
            let day = call.created ?? .now
            let title = cal.isDateInToday(day) ? "Today" : cal.isDateInYesterday(day) ? "Yesterday" : day.formatted(.dateTime.month(.wide).year())
            if out.last?.title == title { out[out.count - 1].calls.append(call) } else { out.append((title, [call])) }
        }
        return out
    }
}

/// The call read back: the script she used, what came of it, and the conversation.
struct OutboundCallDetail: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    let call: OutboundCall

    /// The latest copy, when the app has one (it keeps polling while she's on the line).
    private var current: OutboundCall { app.voice?.calls.first { $0.id == call.id } ?? call }

    var body: some View {
        let call = current
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(call.contact.name)
                        .font(Theme.sans(28, .semibold))
                        .tracking(-0.6)
                    Text(subtitle(call)).font(Theme.sans(14)).foregroundStyle(Theme.secondary)
                }

                VStack(alignment: .leading, spacing: 10) {
                    Eyebrow(text: call.isLive ? "Right now" : "Outcome")
                    HStack(spacing: 10) {
                        Image(systemName: "phone.fill")
                            .foregroundStyle(call.isLive ? Theme.live : Theme.text)
                            .symbolEffect(.pulse, options: .repeating, isActive: call.status == "calling")
                        Text(call.statusLabel).font(Theme.sans(15, .semibold)).foregroundStyle(Theme.text)
                    }
                    Text(call.outcomeLine).font(Theme.sans(16)).foregroundStyle(Theme.text).lineSpacing(3)
                    if let summary = call.summary, !call.isLive, summary != call.outcomeLine {
                        Text(summary).font(Theme.sans(14)).foregroundStyle(Theme.secondary).lineSpacing(2)
                    }
                    if let notes = call.outcome?.notes, !notes.isEmpty {
                        Text(notes).font(Theme.sans(14)).foregroundStyle(Theme.secondary).lineSpacing(2)
                    }
                    if call.emailed == true, call.isLive {
                        Label("Link emailed from your Gmail", systemImage: "envelope.fill").font(Theme.sans(13)).foregroundStyle(Theme.secondary)
                    }
                    if let url = call.whatsappUrl, call.openedAt == nil {
                        WhatsAppButton(url: url)
                    } else if let url = call.followUp?.whatsappUrl {
                        WhatsAppButton(url: url, label: "Send the confirmation")
                    }
                    if let free = call.outcome?.free, call.outcome?.kind == "reschedule" {
                        Label(free ? "That time is free in your calendar" : "That time clashes with something", systemImage: free ? "checkmark.circle" : "exclamationmark.triangle")
                            .font(Theme.sans(13))
                            .foregroundStyle(free ? Theme.answer : Theme.attention)
                    }
                    if let f = call.followUp, f.status == "waiting" {
                        Text("She'll ask you before anything changes.").font(Theme.sans(13)).foregroundStyle(Theme.tertiary)
                    }
                    if let error = call.error, call.status == "failed" {
                        Text(error).font(Theme.sans(13)).foregroundStyle(Theme.hangUp)
                    }
                }

                if let m = call.meeting {
                    VStack(alignment: .leading, spacing: 10) {
                        Eyebrow(text: "About")
                        Label("\(m.title) · \(OutboundCall.spoken(local: m.start))", systemImage: "calendar")
                            .font(Theme.sans(14))
                            .foregroundStyle(Theme.secondary)
                    }
                }

                VStack(alignment: .leading, spacing: 12) {
                    Eyebrow(text: "The script")
                    scriptLine("She opens with", call.script.opening)
                    scriptLine("Then says", call.script.says)
                    scriptLine("If asked", call.script.ifAsked)
                }

                if !call.transcript.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        Eyebrow(text: "What was said")
                        ForEach(Array(call.transcript.enumerated()), id: \.offset) { _, line in
                            Bubble(line: line, who: line.role == "agent" ? "Vaani" : call.contact.firstName)
                        }
                    }
                }
            }
            .padding(20)
        }
        .scrollIndicators(.hidden)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
    }

    private func scriptLine(_ title: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(Theme.sans(13, .semibold)).foregroundStyle(Theme.live)
            Text(text).font(Theme.sans(15)).foregroundStyle(Theme.text).lineSpacing(3)
        }
    }

    private func subtitle(_ call: OutboundCall) -> String {
        var parts: [String] = []
        if let when = call.started ?? call.created { parts.append(when.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated).hour().minute())) }
        parts.append(call.contact.shown)
        if let secs = call.durationSecs, secs > 0 { parts.append(Duration.seconds(secs).formatted(.time(pattern: .minuteSecond))) }
        return parts.joined(separator: " · ")
    }
}

/// One turn of the call as a chat bubble: Vaani on the left, the person she called on the right.
private struct Bubble: View {
    let line: OutboundCall.Line
    let who: String

    private var vaani: Bool { line.role == "agent" }

    var body: some View {
        VStack(alignment: vaani ? .leading : .trailing, spacing: 3) {
            Text(who).font(Theme.sans(11, .semibold)).foregroundStyle(Theme.tertiary)
            Text(line.text)
                .font(Theme.sans(15))
                .foregroundStyle(vaani ? Theme.text : Theme.ink)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(RoundedRectangle(cornerRadius: 18).fill(vaani ? Theme.raised : Theme.text))
        }
        .frame(maxWidth: .infinity, alignment: vaani ? .leading : .trailing)
        .padding(vaani ? .trailing : .leading, 40)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(who): \(line.text)")
    }
}

/// The system Contacts picker (no Contacts permission needed): people with a phone number.
/// One number comes straight back; with several, the person taps the one she should call.
private struct ContactPicker: UIViewControllerRepresentable {
    var onPick: ([(name: String, phone: String, email: String?)]) -> Void
    /// The picker closes itself; this closes the sheet around it too.
    var onDone: () -> Void

    func makeUIViewController(context: Context) -> CNContactPickerViewController {
        let picker = CNContactPickerViewController()
        picker.delegate = context.coordinator
        // Only numbers are shown (tapping an email here would open Mail); an email comes along when iOS has fetched it.
        picker.displayedPropertyKeys = [CNContactPhoneNumbersKey]
        picker.predicateForEnablingContact = NSPredicate(format: "phoneNumbers.@count > 0")
        picker.predicateForSelectionOfContact = NSPredicate(format: "phoneNumbers.@count == 1")
        picker.predicateForSelectionOfProperty = NSPredicate(format: "key == 'phoneNumbers'")
        return picker
    }

    func updateUIViewController(_ picker: CNContactPickerViewController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(onPick: onPick, onDone: onDone) }

    final class Coordinator: NSObject, CNContactPickerDelegate {
        let onPick: ([(name: String, phone: String, email: String?)]) -> Void
        let onDone: () -> Void

        init(onPick: @escaping ([(name: String, phone: String, email: String?)]) -> Void, onDone: @escaping () -> Void) {
            self.onPick = onPick
            self.onDone = onDone
        }

        nonisolated func contactPickerDidCancel(_ picker: CNContactPickerViewController) {
            MainActor.assumeIsolated { onDone() }
        }

        // The picker calls back on the main thread; the protocol just doesn't say so.
        nonisolated func contactPicker(_ picker: CNContactPickerViewController, didSelect contact: CNContact) {
            let (name, email) = Self.details(of: contact)
            let phone = contact.isKeyAvailable(CNContactPhoneNumbersKey) ? contact.phoneNumbers.first?.value.stringValue ?? "" : ""
            MainActor.assumeIsolated {
                onPick(Self.entries(name: name, phone: phone, email: email))
                onDone()
            }
        }

        nonisolated func contactPicker(_ picker: CNContactPickerViewController, didSelect property: CNContactProperty) {
            let (name, email) = Self.details(of: property.contact)
            let phone = (property.value as? CNPhoneNumber)?.stringValue ?? ""
            MainActor.assumeIsolated {
                onPick(Self.entries(name: name, phone: phone, email: email))
                onDone()
            }
        }

        /// The picker hands back a contact with only some fields fetched, and reading any other one
        /// throws (and crashes the app), so every field is checked before it's read.
        nonisolated static func details(of contact: CNContact) -> (name: String, email: String?) {
            func field(_ key: String, _ value: @autoclosure () -> String) -> String { contact.isKeyAvailable(key) ? value() : "" }
            var name = [field(CNContactGivenNameKey, contact.givenName), field(CNContactFamilyNameKey, contact.familyName)].filter { !$0.isEmpty }.joined(separator: " ")
            if name.isEmpty { name = field(CNContactNicknameKey, contact.nickname) }
            if name.isEmpty { name = field(CNContactOrganizationNameKey, contact.organizationName) }
            let email = contact.isKeyAvailable(CNContactEmailAddressesKey) ? contact.emailAddresses.first.map { String($0.value) } : nil
            return (name, email)
        }

        nonisolated static func entries(name: String, phone: String, email: String?) -> [(name: String, phone: String, email: String?)] {
            let name = name.trimmingCharacters(in: .whitespaces)
            guard !phone.isEmpty else { return [] }
            return [(name.isEmpty ? phone : name, phone, email)]
        }
    }
}

/// Typing someone in: a name, a number with the country code, and an email if she should know it.
private struct NewContactSheet: View {
    var save: (String, String, String?) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var phone = ""
    @State private var email = ""
    @FocusState private var focus: Field?

    private enum Field { case name, phone, email }

    private var ready: Bool { !name.trimmingCharacters(in: .whitespaces).isEmpty && phone.filter(\.isNumber).count >= 6 }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 18) {
                field("Name", "Priya Sharma", text: $name, field: .name)
                    .textContentType(.name)
                    .textInputAutocapitalization(.words)
                    .keyboardType(.namePhonePad)
                    .submitLabel(.next)
                    .onSubmit { focus = .phone }
                field("Phone", "+91 98765 43210", text: $phone, field: .phone)
                    .textContentType(.telephoneNumber)
                    .keyboardType(.phonePad)
                field("Email (optional)", "priya@example.com", text: $email, field: .email)
                    .textContentType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.emailAddress)
                    .submitLabel(.done)
                    .onSubmit { if ready { done() } }
                Text("Include the country code. She only calls people on this list, and only when you ask.")
                    .font(Theme.sans(12))
                    .foregroundStyle(Theme.tertiary)
                Spacer(minLength: 0)
                Button(action: done) {
                    Text("Add")
                        .font(Theme.sans(17, .semibold))
                        .foregroundStyle(Theme.ink)
                        .frame(maxWidth: .infinity, minHeight: 52)
                }
                .buttonStyle(.glassProminent)
                .tint(Theme.text)
                .disabled(!ready)
            }
            .padding(20)
            .navigationTitle("Someone she can call")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .onAppear { focus = .name }
        }
    }

    private func field(_ title: String, _ placeholder: String, text: Binding<String>, field: Field) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(Theme.sans(13)).foregroundStyle(Theme.tertiary)
            TextField(placeholder, text: text)
                .font(Theme.sans(17, .medium))
                .foregroundStyle(Theme.text)
                .focused($focus, equals: field)
                .padding(.horizontal, 14)
                .frame(height: 48)
                .background(RoundedRectangle(cornerRadius: 14).fill(Theme.raised))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(focus == field ? Theme.live.opacity(0.8) : .clear, lineWidth: 1))
                .animation(.smooth(duration: 0.2), value: focus)
                .accessibilityLabel(title)
        }
    }

    private func done() {
        let e = email.trimmingCharacters(in: .whitespaces)
        save(name.trimmingCharacters(in: .whitespaces), phone.trimmingCharacters(in: .whitespaces), e.isEmpty ? nil : e)
        dismiss()
    }
}
