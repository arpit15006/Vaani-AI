import SwiftUI

/// Chat with Vaani, as on the web: her messages on the left with the orb,
/// yours on the right, her answer appearing as it forms, and changes to
/// approve right in the conversation.
struct ChatView: View {
    let chat: ChatSession
    @State private var draft = ""
    @State private var dictation = Listener()
    @State private var dictating = false
    @State private var dictationBase = ""
    @State private var micNote: String?
    @FocusState private var focused: Bool

    private var lastText: String { chat.messages.last?.text ?? "" }

    /// Her reply before its first word is shown as the working line, not an empty bubble.
    private var shown: [ChatSession.Message] {
        chat.messages.filter { !($0.role == .vaani && $0.text.isEmpty && $0.change == nil) }
    }

    private var waitingForFirstWord: Bool {
        guard chat.busy, let last = chat.messages.last else { return false }
        return last.role == .user || (last.role == .vaani && last.text.isEmpty && last.change == nil)
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 14) {
                    if chat.messages.isEmpty, !chat.busy {
                        empty
                    }
                    ForEach(shown) { message in
                        row(message)
                            .id(message.id)
                            .transition(.opacity.combined(with: .move(edge: .bottom)))
                    }
                    if let label = chat.working {
                        WorkingLine(label: label)
                            .transition(.opacity)
                    } else if waitingForFirstWord {
                        WorkingLine(label: "Thinking")
                            .transition(.opacity)
                    }
                    Color.clear.frame(height: 1).id("bottom")
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 12)
                .animation(.smooth(duration: 0.25), value: chat.messages.count)
                .animation(.smooth(duration: 0.25), value: chat.working)
            }
            .scrollDismissesKeyboard(.interactively)
            .defaultScrollAnchor(.bottom)
            .safeAreaInset(edge: .bottom) { composer }
            .onChange(of: chat.messages.count) { _, _ in scrollDown(proxy) }
            .onChange(of: lastText) { _, _ in scrollDown(proxy, animated: false) }
            .onChange(of: chat.working) { _, _ in scrollDown(proxy) }
            .onChange(of: focused) { _, now in if now { scrollDown(proxy) } }
        }
        .background(Backdrop())
        .navigationTitle("Chat")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button {
                    stopDictation()
                    withAnimation(.smooth) { chat.reset() }
                } label: {
                    Image(systemName: "square.and.pencil")
                }
                .disabled(chat.messages.isEmpty)
                .accessibilityLabel("New chat")
            }
        }
        .onChange(of: dictation.transcript) { _, heard in
            guard dictating else { return }
            draft = dictationBase.isEmpty ? heard : dictationBase + " " + heard
        }
        .onDisappear { stopDictation() }
    }

    // MARK: Empty

    private var empty: some View {
        VStack(spacing: 16) {
            Orb(mode: .idle, size: 84)
                .frame(height: 140)
            Text("Ask Vaani anything")
                .font(Theme.sans(22, .semibold))
                .foregroundStyle(Theme.text)
            Text("Your calendar, your inbox, the web. She reads every change back before making it.")
                .font(Theme.sans(14))
                .foregroundStyle(Theme.secondary)
                .multilineTextAlignment(.center)
            VStack(spacing: 8) {
                ForEach(["What's on my calendar today?", "Any important emails?", "Find me a free hour tomorrow"], id: \.self) { suggestion in
                    Button {
                        chat.send(suggestion)
                    } label: {
                        Text(suggestion)
                            .font(Theme.sans(15, .medium))
                            .foregroundStyle(Theme.text)
                            .padding(.horizontal, 16)
                            .frame(minHeight: 44)
                            .glassEffect(.regular.interactive(), in: .capsule)
                    }
                    .pressable()
                }
            }
            .padding(.top, 4)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 40)
    }

    // MARK: Messages

    @ViewBuilder private func row(_ message: ChatSession.Message) -> some View {
        switch message.role {
        case .user:
            Text(message.text)
                .font(Theme.sans(16))
                .foregroundStyle(Theme.ink)
                .textSelection(.enabled)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(RoundedRectangle(cornerRadius: 20, style: .continuous).fill(Theme.text))
                .frame(maxWidth: .infinity, alignment: .trailing)
                .padding(.leading, 48)
                .accessibilityLabel("You: \(message.text)")
        case .vaani:
            HStack(alignment: .top, spacing: 10) {
                Orb(mode: .idle, size: 18)
                    .frame(width: 30, height: 30)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 10) {
                    if !message.text.isEmpty {
                        Text(Self.markdown(message.text))
                            .font(Theme.sans(16))
                            .foregroundStyle(Theme.text)
                            .tint(Theme.live)
                            .lineSpacing(3)
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .accessibilityLabel("Vaani: \(message.text)")
                    }
                    if let change = message.change {
                        ChangeCard(change: change, busy: chat.busy) { approve in chat.decide(message, approve: approve) }
                    }
                    ForEach(message.proposals ?? []) { proposal in
                        if let url = proposal.whatsapp { WhatsAppButton(url: url) }
                    }
                }
            }
            .padding(.trailing, 24)
        case .note:
            HStack(spacing: 10) {
                Image(systemName: "exclamationmark.circle").foregroundStyle(Theme.tertiary).accessibilityHidden(true)
                Text(message.text)
                    .font(Theme.sans(13))
                    .foregroundStyle(Theme.secondary)
                Spacer(minLength: 0)
                if message.retry != nil {
                    Button("Retry") { chat.retry(message) }
                        .font(Theme.sans(14, .semibold))
                        .buttonStyle(.glass)
                        .frame(minHeight: 44)
                        .disabled(chat.busy)
                }
            }
            .padding(.horizontal, 4)
        }
    }

    // MARK: Composer

    private var composer: some View {
        VStack(spacing: 6) {
            if let micNote {
                Text(micNote)
                    .font(Theme.sans(12))
                    .foregroundStyle(Theme.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 20)
            }
            HStack(alignment: .bottom, spacing: 8) {
                TextField(dictating ? "Listening…" : "Message Vaani", text: $draft, axis: .vertical)
                    .font(Theme.sans(16))
                    .foregroundStyle(Theme.text)
                    .lineLimit(1...5)
                    .focused($focused)
                    .submitLabel(.send)
                    .onSubmit(send)
                    .padding(.leading, 16)
                    .padding(.vertical, 12)
                    .accessibilityLabel("Message")
                Button(action: toggleDictation) {
                    Image(systemName: dictating ? "waveform" : "mic.fill")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(dictating ? Theme.answer : Theme.secondary)
                        .symbolEffect(.variableColor.iterative, isActive: dictating)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel(dictating ? "Stop dictation" : "Dictate")
                Button(action: send) {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(canSend ? Theme.ink : Theme.tertiary)
                        .frame(width: 36, height: 36)
                        .background(Circle().fill(canSend ? Theme.text : Theme.raised))
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .disabled(!canSend)
                .accessibilityLabel("Send")
                .padding(.trailing, 4)
            }
            .glassEffect(.regular, in: .rect(cornerRadius: 26))
            .padding(.horizontal, 12)
        }
        .padding(.bottom, 8)
    }

    private var canSend: Bool {
        !chat.busy && !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private func send() {
        guard canSend else { return }
        stopDictation()
        let text = draft
        draft = ""
        chat.send(text)
    }

    private func scrollDown(_ proxy: ScrollViewProxy, animated: Bool = true) {
        if animated {
            withAnimation(.smooth(duration: 0.3)) { proxy.scrollTo("bottom", anchor: .bottom) }
        } else {
            proxy.scrollTo("bottom", anchor: .bottom)
        }
    }

    // MARK: Dictation (on-device; the words go into the field to edit before sending)

    private func toggleDictation() {
        if dictating {
            stopDictation()
            return
        }
        Task {
            if !Listener.isAuthorized {
                guard !Listener.isDenied, await Listener.requestPermission() else {
                    micNote = "To dictate, allow the microphone and speech recognition for Vaani in Settings."
                    return
                }
            }
            micNote = nil
            dictationBase = draft.trimmingCharacters(in: .whitespacesAndNewlines)
            dictating = true
            AppAudio.use(.playAndRecord, mode: .default, options: [.duckOthers, .defaultToSpeaker])
            AppAudio.activateNow()
            let outcome = await dictation.listen(timeout: 8, maxLength: 40)
            if case .unavailable = outcome { micNote = "Dictation isn't available right now." }
            if dictating, case .heard(let text) = outcome {
                draft = dictationBase.isEmpty ? text : dictationBase + " " + text
            }
            dictating = false
            AppAudio.release()
        }
    }

    private func stopDictation() {
        guard dictating else { return }
        dictation.cancel()
        dictating = false
    }

    // MARK: Light markdown

    /// Her text with **bold**, *italics*, `code`, links, and "- " lists as bullets.
    static func markdown(_ text: String) -> AttributedString {
        let lines = text.components(separatedBy: "\n").map { line -> String in
            let trimmed = line.drop { $0 == " " }
            for marker in ["- ", "* ", "• "] where trimmed.hasPrefix(marker) {
                let indent = String(repeating: "  ", count: (line.count - trimmed.count) / 2)
                return indent + "•  " + trimmed.dropFirst(marker.count)
            }
            return line
        }
        let prepared = lines.joined(separator: "\n")
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace, failurePolicy: .returnPartiallyParsedIfPossible)
        return (try? AttributedString(markdown: prepared, options: options)) ?? AttributedString(text)
    }
}

/// "Checking your calendar…" with a light passing over it.
private struct WorkingLine: View {
    let label: String
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 10) {
            Orb(mode: .thinking, size: 18)
                .frame(width: 30, height: 30)
                .accessibilityHidden(true)
            Text(label.hasSuffix(".") ? String(label.dropLast()) + "…" : label + "…")
                .font(Theme.sans(15, .medium))
                .foregroundStyle(Theme.secondary)
                .overlay {
                    if !reduceMotion {
                        TimelineView(.animation) { t in
                            let phase = t.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1.6) / 1.6
                            GeometryReader { g in
                                LinearGradient(colors: [.clear, .white.opacity(0.85), .clear], startPoint: .leading, endPoint: .trailing)
                                    .frame(width: g.size.width * 0.45)
                                    .offset(x: (g.size.width * 1.45) * phase - g.size.width * 0.45)
                            }
                        }
                        .mask {
                            Text(label.hasSuffix(".") ? String(label.dropLast()) + "…" : label + "…")
                                .font(Theme.sans(15, .medium))
                        }
                        .allowsHitTesting(false)
                    }
                }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
    }
}

/// A change she read back, in the chat: Approve or Cancel.
private struct ChangeCard: View {
    let change: ChatSession.Change
    let busy: Bool
    let decide: (Bool) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: "checkmark.shield.fill")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.live)
                    .frame(width: 30, height: 30)
                    .background(Circle().fill(Theme.live.opacity(0.14)))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 4) {
                    Text(change.summary).font(Theme.sans(15, .semibold)).foregroundStyle(Theme.text)
                    if let warning = change.warning {
                        Label(warning, systemImage: "exclamationmark.triangle.fill").font(Theme.sans(13)).foregroundStyle(Theme.attention)
                    }
                }
            }
            switch change.state {
            case .waiting:
                HStack(spacing: 8) {
                    Button { decide(false) } label: {
                        Text("Cancel").font(Theme.sans(15, .semibold)).foregroundStyle(Theme.text).frame(maxWidth: .infinity, minHeight: 44).background(Capsule().fill(Theme.raised))
                    }
                    .pressable()
                    Button { decide(true) } label: {
                        Text("Approve").font(Theme.sans(15, .semibold)).foregroundStyle(Theme.ink).frame(maxWidth: .infinity, minHeight: 44).background(Capsule().fill(Theme.text))
                    }
                    .pressable()
                }
                .disabled(busy)
                .opacity(busy ? 0.5 : 1)
            case .working:
                ProgressView().tint(Theme.text).frame(maxWidth: .infinity, minHeight: 44)
            case .approved:
                Label("Approved", systemImage: "checkmark.circle.fill").font(Theme.sans(13, .semibold)).foregroundStyle(Theme.answer)
            case .cancelled:
                Label("Cancelled", systemImage: "xmark.circle").font(Theme.sans(13)).foregroundStyle(Theme.tertiary)
            case .withdrawn:
                Label("Withdrawn: you asked something else", systemImage: "arrow.uturn.backward.circle").font(Theme.sans(13)).foregroundStyle(Theme.tertiary)
            }
        }
        .padding(14)
        .glassEffect(.regular.tint(Theme.live.opacity(0.08)), in: .rect(cornerRadius: 20))
        .animation(.smooth, value: change.state)
    }
}
