import Contacts
import ContactsUI
import SwiftUI

// The pieces of the People page: a conversation's row and its page, the
// people she may reach, and the ways to add them.

/// WhatsApp can't be sent for you: this opens it with Vaani's message filled in.
struct WhatsAppButton: View {
    let url: String
    var label = "Send on WhatsApp"

    var body: some View {
        if let link = URL(string: url) {
            Link(destination: link) {
                Label(label, systemImage: "paperplane.fill")
                    .font(Theme.sans(14, .semibold))
                    // Dark on WhatsApp green: about 10:1 (white was under 2:1).
                    .foregroundStyle(Theme.onWhatsApp)
                    .padding(.horizontal, 16)
                    .frame(minHeight: 44)
                    .background(Capsule().fill(Theme.whatsApp))
            }
            .pressable()
            .accessibilityHint("Opens WhatsApp with the message ready to send")
        }
    }
}

/// The change a conversation turned up ("move it to Saturday at 12?"), waiting for your yes. Until you
/// answer, nothing moves; afterwards she lets them know (by email, or WhatsApp for you to send).
struct ChangeApproval: View {
    @Environment(AppState.self) private var app
    let call: OutboundCall
    @State private var busy = false
    @State private var problem: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Needs your OK")
                    .font(Theme.sans(12, .semibold))
                    .foregroundStyle(Theme.live)
                    .textCase(.uppercase)
                    .tracking(0.8)
                Text(call.changeQuestion)
                    .font(Theme.sans(16, .semibold))
                    .foregroundStyle(Theme.text)
                    .fixedSize(horizontal: false, vertical: true)
                if let free = call.outcome?.free {
                    Label(free ? "You're free then" : "That time clashes with something in your calendar", systemImage: free ? "checkmark.circle" : "exclamationmark.triangle.fill")
                        .font(Theme.sans(13))
                        .foregroundStyle(free ? Theme.answer : Theme.attention)
                }
                Text(call.schedule == nil ? "Nothing changes until you say so. Then she lets \(call.contact.firstName) know." : "Nothing is booked until you say so. Then \(call.contact.firstName) gets the invite.")
                    .font(Theme.sans(13))
                    .foregroundStyle(Theme.secondary)
            }
            HStack(spacing: 10) {
                Button { decide(false) } label: {
                    Text(call.schedule == nil ? "Keep It" : "Not Now")
                        .font(Theme.sans(15, .semibold))
                        .foregroundStyle(Theme.text)
                        .frame(maxWidth: .infinity, minHeight: 46)
                        .contentShape(Capsule())
                        .glassEffect(.regular.interactive(), in: .capsule)
                }
                .pressable()
                .accessibilityHint(call.schedule == nil ? "Leaves the meeting where it is" : "Doesn't book it")
                Button { decide(true) } label: {
                    Group {
                        if busy { ProgressView().controlSize(.small).tint(Theme.ink) } else { Label(call.schedule == nil ? "Move It" : "Book It", systemImage: "checkmark") }
                    }
                    .font(Theme.sans(15, .semibold))
                    .foregroundStyle(Theme.ink)
                    .frame(maxWidth: .infinity, minHeight: 46)
                    .background(Capsule().fill(Theme.text))
                    .contentShape(Capsule())
                }
                .pressable()
                .accessibilityHint(call.schedule == nil ? "Moves the meeting and lets them know" : "Books it and sends them the invite")
            }
            .disabled(busy)
            .opacity(busy ? 0.6 : 1)
            if let problem {
                Label(problem, systemImage: "exclamationmark.triangle.fill")
                    .font(Theme.sans(13))
                    .foregroundStyle(Theme.attention)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(16)
        .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(Theme.live.opacity(0.08)))
        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(Theme.live.opacity(0.25)))
    }

    private func decide(_ yes: Bool) {
        guard let id = call.followUp?.proposalId, !busy else { return }
        busy = true
        problem = nil
        Task {
            defer { busy = false }
            do {
                let decided = try await app.api.decide(proposalID: id, approve: yes)
                await app.loadVoice()
                // No email for them: the confirmation is a WhatsApp message for you to send.
                if yes, let link = decided.whatsapp.flatMap(URL.init(string:)) { await UIApplication.shared.open(link) }
            } catch {
                problem = error.localizedDescription
                await app.loadVoice()
            }
        }
    }
}

/// The check-back you asked for: when she'll reach them again (and a way to call it off), or what became of it.
struct CheckBackCard: View {
    @Environment(AppState.self) private var app
    let call: OutboundCall
    let checkBack: OutboundCall.CheckBack
    @State private var busy = false
    @State private var problem: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            switch checkBack.status {
            case "scheduled":
                Label("Checks back \(OutboundCall.spoken(local: checkBack.at))", systemImage: "arrow.uturn.backward.circle")
                    .font(Theme.sans(15, .semibold))
                    .foregroundStyle(Theme.text)
                Text("Unless \(call.contact.firstName) gets back first. She'll ask: \u{201C}\(checkBack.ask)\u{201D}")
                    .font(Theme.sans(13))
                    .foregroundStyle(Theme.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                Button(role: .destructive) { cancel() } label: {
                    Group {
                        if busy { ProgressView().controlSize(.small) } else { Text("Don't Check Back") }
                    }
                    .font(Theme.sans(14, .semibold))
                    .frame(minHeight: 44)
                    .padding(.horizontal, 14)
                    .contentShape(Capsule())
                    .glassEffect(.regular.interactive(), in: .capsule)
                }
                .pressable()
                .disabled(busy)
                .accessibilityHint("Calls off reaching \(call.contact.firstName) again")
            case "sent":
                Label("Checked back \(OutboundCall.spoken(local: checkBack.at))", systemImage: "arrow.uturn.backward.circle")
                    .font(Theme.sans(13))
                    .foregroundStyle(Theme.secondary)
            default:
                if let note = OutboundCall.plainSentence(checkBack.note) {
                    Label(note, systemImage: "arrow.uturn.backward.circle").font(Theme.sans(13)).foregroundStyle(Theme.secondary)
                }
            }
            if let problem {
                Label(problem, systemImage: "exclamationmark.triangle.fill").font(Theme.sans(13)).foregroundStyle(Theme.attention)
            }
        }
        .padding(checkBack.status == "scheduled" ? 14 : 0)
        .background {
            if checkBack.status == "scheduled" { RoundedRectangle(cornerRadius: 18, style: .continuous).fill(Theme.raised) }
        }
    }

    private func cancel() {
        guard !busy else { return }
        busy = true
        problem = nil
        Task {
            defer { busy = false }
            do {
                _ = try await app.api.cancelCheckBack(call.id)
                await app.loadVoice()
            } catch {
                problem = error.localizedDescription
            }
        }
    }
}

/// One conversation: who, how it's going, and what came of it.
struct OutboundCallRow: View {
    let call: OutboundCall

    var body: some View {
        HStack(spacing: 14) {
            Image(systemName: call.symbol)
                .scaledSystemFont(15)
                .foregroundStyle(call.tint)
                .symbolEffect(.pulse, options: .repeating, isActive: call.status == "calling")
                .frame(minWidth: 34, minHeight: 34)
                .background(Circle().fill(Theme.raised))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(call.contact.name).font(Theme.sans(15, .semibold)).foregroundStyle(Theme.text).rowLineLimit()
                    Text("·").foregroundStyle(Theme.tertiary)
                    Text(call.statusLabel).font(Theme.sans(13, .medium)).foregroundStyle(call.isLive ? Theme.live : Theme.secondary)
                }
                Text(call.outcomeLine).font(Theme.sans(13)).foregroundStyle(Theme.secondary).rowLineLimit()
                if let cb = call.checkBack, cb.status == "scheduled" {
                    Label("Checks back \(OutboundCall.spoken(local: cb.at))", systemImage: "arrow.uturn.backward")
                        .font(Theme.sans(12, .medium))
                        .foregroundStyle(Theme.live)
                        .rowLineLimit()
                }
            }
            Spacer()
            if let when = call.created {
                Text(when.formatted(.relative(presentation: .named, unitsStyle: .abbreviated)))
                    .font(Theme.sans(12))
                    .foregroundStyle(Theme.tertiary)
                    .lineLimit(1)
            }
            Image(systemName: "chevron.forward").foregroundStyle(Theme.tertiary).accessibilityHidden(true)
        }
        .padding(.vertical, 10)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(call.contact.name), \(call.isLink ? "by link" : "by phone"), \(call.statusLabel). \(call.outcomeLine)\(call.checkBack?.status == "scheduled" ? ". Checks back \(OutboundCall.spoken(local: call.checkBack!.at))" : "")")
    }
}

extension OutboundCall {
    /// A link (sent, being talked through) or a phone call, and how it went.
    var symbol: String {
        if isLink {
            return switch status {
            case "queued": "link"
            case "calling": openedAt == nil ? "link" : "waveform"
            case "done": "waveform"
            case "failed": "exclamationmark.circle"
            default: "link.badge.plus"
            }
        }
        return switch status {
        case "queued", "calling": "phone.fill"
        case "no_answer": "phone.down.fill"
        case "voicemail": "recordingtape"
        case "failed": "exclamationmark.circle"
        default: "checkmark"
        }
    }

    var tint: Color {
        switch status {
        case "queued", "calling": Theme.live
        case "failed": Theme.hangUp
        case "done": Theme.answer
        default: Theme.text
        }
    }
}

/// A person she may reach: first name and number, touch and hold to remove.
struct ContactChip: View {
    let contact: PhoneContact
    /// Editing: a visible remove button (touch and hold works any time).
    var editing = false
    var remove: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            Text(String(contact.firstName.prefix(1)).uppercased())
                .font(Theme.sans(12, .semibold))
                .foregroundStyle(Theme.ink)
                .frame(width: 26, height: 26)
                .background(Circle().fill(Theme.text))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 0) {
                Text(contact.firstName).font(Theme.sans(14, .medium)).foregroundStyle(Theme.text).rowLineLimit()
                Text(contact.shown).font(Theme.sans(12)).foregroundStyle(Theme.secondary).rowLineLimit()
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(contact.name), \(contact.shown)")
            if editing {
                Button(role: .destructive, action: remove) {
                    Image(systemName: "minus.circle.fill")
                        .symbolRenderingMode(.multicolor)
                        .scaledSystemFont(18)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .accessibilityLabel("Remove \(contact.firstName)")
                .padding(.vertical, -6)
                .transition(.scale.combined(with: .opacity))
            }
        }
        .padding(.leading, 6)
        .padding(.trailing, editing ? 0 : 12)
        .frame(minHeight: 44)
        .background(Capsule().fill(Theme.raised))
        .contextMenu {
            Button(role: .destructive, action: remove) { Label("Remove \(contact.firstName)", systemImage: "trash") }
        }
        .accessibilityElement(children: .contain)
        .accessibilityAction(named: "Remove", remove)
    }
}

/// A conversation read back: what she said she'd say, what came of it, and what was said.
struct OutboundCallDetail: View {
    @Environment(AppState.self) private var app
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
                        Image(systemName: call.symbol)
                            .foregroundStyle(call.isLive ? Theme.live : call.tint)
                            .symbolEffect(.pulse, options: .repeating, isActive: call.status == "calling")
                            .accessibilityHidden(true)
                        Text(call.statusLabel).font(Theme.sans(15, .semibold)).foregroundStyle(Theme.text)
                    }
                    Text(call.outcomeLine).font(Theme.sans(16)).foregroundStyle(Theme.text).lineSpacing(3)
                    if let summary = call.summary, !call.isLive, summary != call.outcomeLine {
                        Text(summary).font(Theme.sans(14)).foregroundStyle(Theme.secondary).lineSpacing(2)
                    }
                    if let notes = call.outcome?.notes, !notes.isEmpty {
                        Text(notes).font(Theme.sans(14)).foregroundStyle(Theme.secondary).lineSpacing(2)
                    }
                    if let note = OutboundCall.plainSentence(call.note) {
                        Label(note, systemImage: "info.circle").font(Theme.sans(13)).foregroundStyle(Theme.attention)
                    }
                    if call.emailed == true, call.isLive {
                        Label("Link emailed from your Gmail", systemImage: "envelope.fill").font(Theme.sans(13)).foregroundStyle(Theme.secondary)
                    }
                    if let url = call.whatsappUrl, call.openedAt == nil {
                        WhatsAppButton(url: url)
                    } else if let url = call.followUp?.whatsappUrl {
                        WhatsAppButton(url: url, label: "Send the Confirmation")
                    }
                    if let free = call.outcome?.free, call.outcome?.kind == "reschedule", !call.awaitsYes {
                        Label(free ? "That time is free in your calendar" : "That time clashes with something", systemImage: free ? "checkmark.circle" : "exclamationmark.triangle")
                            .font(Theme.sans(13))
                            .foregroundStyle(free ? Theme.answer : Theme.attention)
                    }
                    if let reply = call.emailReply {
                        Label {
                            Text("Wrote back by email, \(OutboundCall.spoken(local: reply.receivedAt)): \(reply.summary)")
                        } icon: {
                            Image(systemName: "arrowshape.turn.up.left.fill")
                        }
                        .font(Theme.sans(14))
                        .foregroundStyle(Theme.text)
                        .fixedSize(horizontal: false, vertical: true)
                    }
                    if let cb = call.checkBack {
                        CheckBackCard(call: call, checkBack: cb)
                    }
                    if call.awaitsYes {
                        ChangeApproval(call: call)
                    } else if let note = call.followUp?.note {
                        Label(note, systemImage: "calendar.badge.exclamationmark").font(Theme.sans(13)).foregroundStyle(Theme.attention)
                    }
                    if call.status == "failed", call.problem != call.outcomeLine {
                        Text(call.problem).font(Theme.sans(13)).foregroundStyle(Theme.hangUp)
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
                    Eyebrow(text: "What she'll say")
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
        .background(Backdrop())
        .navigationTitle(call.contact.firstName)
        .navigationBarTitleDisplayMode(.inline)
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
        parts.append(call.isLink ? "By link" : call.contact.shown)
        if let secs = call.durationSecs, secs > 0 { parts.append(Duration.seconds(secs).formatted(.time(pattern: .minuteSecond))) }
        if call.checksBackOn != nil { parts.append("Checking back") }
        if call.grouped == true { parts.append("Group message") }
        return parts.joined(separator: " · ")
    }
}

/// One turn of the conversation as a bubble: Vaani on the left, the person she reached on the right.
private struct Bubble: View {
    let line: OutboundCall.Line
    let who: String

    private var vaani: Bool { line.role == "agent" }

    var body: some View {
        VStack(alignment: vaani ? .leading : .trailing, spacing: 3) {
            Text(who).font(Theme.sans(11, .semibold)).foregroundStyle(Theme.tertiary)
            Text(line.text)
                .textSelection(.enabled)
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
struct ContactPicker: UIViewControllerRepresentable {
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
struct NewContactSheet: View {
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
                Text("Include the country code. She only reaches people on this list, and only when you ask.")
                    .font(Theme.sans(12))
                    .foregroundStyle(Theme.tertiary)
                Spacer(minLength: 0)
            }
            .padding(20)
            .navigationTitle("Someone she can reach")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Add", action: done).disabled(!ready) }
            }
            .onAppear { focus = .name }
        }
    }

    private func field(_ title: String, _ placeholder: String, text: Binding<String>, field: Field) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(Theme.sans(13)).foregroundStyle(Theme.tertiary)
            TextField(text: text, prompt: Text(placeholder).foregroundStyle(Theme.placeholder)) {
                Text(title)
            }
                .font(Theme.sans(17, .medium))
                .foregroundStyle(Theme.text)
                .focused($focus, equals: field)
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                .frame(minHeight: 48)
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
