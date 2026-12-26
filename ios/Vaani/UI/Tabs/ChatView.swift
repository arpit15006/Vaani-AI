import SwiftUI

/// Chat with Vaani, as on the web: her answers as clean text beside a small
/// orb, yours in a bubble on the right, her answer appearing as it forms, and
/// changes to approve right in the conversation.
struct ChatView: View {
    let chat: ChatSession
    @Environment(AppState.self) private var app
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var draft = ""
    @State private var dictation = Listener()
    @State private var dictating = false
    @State private var dictationBase = ""
    @State private var micNote: String?
    /// Bumped on every send and stop, for the haptics.
    @State private var sent = 0
    @State private var stopped = 0
    @FocusState private var focused: Bool
    @State private var showingGallery = false

    private var lastText: String { chat.messages.last?.text ?? "" }

    /// Her reply before its first word is shown as the typing line, not an empty bubble.
    private var shown: [ChatSession.Message] {
        chat.messages.filter { !($0.role == .vaani && $0.text.isEmpty && $0.change == nil) }
    }

    private var waitingForFirstWord: Bool {
        guard chat.busy, let last = chat.messages.last else { return false }
        return last.role == .user || (last.role == .vaani && last.text.isEmpty && last.change == nil)
    }

    private var isEmpty: Bool { chat.messages.isEmpty && !chat.busy }

    var body: some View {
        Group {
            if isEmpty {
                empty
                    .transition(.opacity)
            } else {
                conversation
                    .transition(.opacity)
            }
        }
        .animation(.smooth(duration: 0.3), value: isEmpty)
        .safeAreaBar(edge: .bottom) { composer }
        .background(Backdrop())
        .navigationTitle("Chat")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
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
        .sensoryFeedback(.impact(weight: .medium), trigger: sent)
        .sensoryFeedback(.impact(weight: .light), trigger: stopped)
        .onChange(of: dictation.transcript) { _, heard in
            guard dictating else { return }
            draft = dictationBase.isEmpty ? heard : dictationBase + " " + heard
        }
        // The keyboard's Send key: a multi-line field types a new line instead of submitting, so a
        // newline typed at the end sends (a pasted message with line breaks inside stays as it is).
        .onChange(of: draft) { old, new in
            guard !dictating, new.count == old.count + 1, new.hasSuffix("\n"), new.hasPrefix(old) else { return }
            draft.removeLast()
            send()
        }
        .onDisappear { stopDictation() }
    }

    // MARK: Empty: the orb in the middle, a greeting, and a few ideas

    private var greeting: String {
        app.firstName.isEmpty ? "Hi, what can I do?" : "Hi \(app.firstName), what can I do?"
    }

    private var empty: some View {
        GeometryReader { geo in
            let compact = geo.size.height < 520
            ScrollView {
                VStack(spacing: 0) {
                    Orb(mode: .idle, size: compact ? 76 : 112)
                        .santaHat(size: compact ? 76 : 112)
                        .frame(height: compact ? 120 : 176)
                        .padding(.bottom, compact ? 8 : 16)
                    Text(greeting)
                        .font(Theme.sans(compact ? 22 : 26, .semibold))
                        .tracking(-0.6)
                        .foregroundStyle(Theme.text)
                        .multilineTextAlignment(.center)
                        .accessibilityAddTraits(.isHeader)
                    Text("Your calendar, your inbox, the web. She reads every change back before making it.")
                        .font(Theme.sans(15))
                        .foregroundStyle(Theme.secondary)
                        .multilineTextAlignment(.center)
                        .lineSpacing(2)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 8)
                        .padding(.horizontal, 12)
                    suggestions
                        .padding(.top, compact ? 18 : 28)
                    Button {
                        showingGallery = true
                    } label: {
                        Label("Things You Can Ask", systemImage: "square.grid.2x2")
                            .font(Theme.sans(15, .medium))
                            .foregroundStyle(Theme.secondary)
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .padding(.top, 10)
                    .accessibilityIdentifier("ask-gallery")
                }
                .padding(.horizontal, 24)
                .padding(.vertical, 12)
                .frame(maxWidth: .infinity, minHeight: geo.size.height)
            }
            .scrollIndicators(.hidden)
            .scrollBounceBehavior(.basedOnSize)
            .scrollDismissesKeyboard(.interactively)
        }
        .sheet(isPresented: $showingGallery) {
            AskGalleryView(google: app.mode == "google" && !app.demo) { text in
                showingGallery = false
                draft = text
                // After the sheet has gone, so the keyboard comes up on the chat.
                Task { try? await Task.sleep(for: .milliseconds(450)); focused = true }
            }
            .presentationDetents([.medium, .large])
            .presentationCornerRadius(32)
            .vaaniSheetBackground()
        }
    }

    private static let ideas: [(text: String, symbol: String)] = [
        ("What's on my calendar today?", "calendar"),
        ("Any important emails?", "envelope"),
        ("Find me a free hour tomorrow", "clock"),
    ]

    private var suggestions: some View {
        GlassEffectContainer(spacing: 10) {
            VStack(spacing: 10) {
                ForEach(Self.ideas, id: \.text) { idea in
                    Button {
                        sent += 1
                        chat.send(idea.text)
                    } label: {
                        HStack(spacing: 10) {
                            Image(systemName: idea.symbol)
                                .scaledSystemFont(14, .semibold)
                                .foregroundStyle(Theme.secondary)
                                .accessibilityHidden(true)
                            Text(idea.text)
                                .font(Theme.sans(15, .medium))
                                .foregroundStyle(Theme.text)
                        }
                        .padding(.horizontal, 18)
                        .frame(minHeight: 46)
                        .contentShape(Capsule())
                        .glassEffect(.regular.interactive(), in: .capsule)
                    }
                    .pressable()
                    .accessibilityHint("Asks Vaani")
                }
            }
        }
    }

    // MARK: The conversation

    private var conversation: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    let list = shown
                    // By message, not position: removing one (a failed note on Retry) doesn't shift the rest.
                    ForEach(Array(list.enumerated()), id: \.element.id) { i, message in
                        let previous = i > 0 ? list[i - 1] : nil
                        VStack(alignment: .leading, spacing: 0) {
                            if let stamp = Self.stamp(for: message, after: previous) {
                                Text(stamp)
                                    .font(Theme.sans(12, .medium))
                                    .foregroundStyle(Theme.tertiary)
                                    .frame(maxWidth: .infinity)
                                    .padding(.top, i == 0 ? 4 : 18)
                                    .padding(.bottom, 10)
                            }
                            row(message)
                                .padding(.top, gap(before: message, after: previous))
                        }
                        .id(message.id)
                        .transition(appear(for: message.role))
                    }
                    typing
                        .padding(.top, 16)
                    Color.clear.frame(height: 1).id("bottom")
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 16)
                .animation(.smooth(duration: 0.3), value: chat.messages.count)
                .animation(.smooth(duration: 0.25), value: chat.working)
                .animation(.smooth(duration: 0.25), value: waitingForFirstWord)
            }
            .scrollDismissesKeyboard(.interactively)
            .defaultScrollAnchor(.bottom)
            .onChange(of: chat.messages.count) { _, _ in scrollDown(proxy) }
            .onChange(of: lastText) { _, _ in scrollDown(proxy, animated: false) }
            .onChange(of: chat.working) { _, _ in scrollDown(proxy) }
            .onChange(of: focused) { _, now in if now { scrollDown(proxy) } }
        }
    }

    /// Close together within a turn, more room when the speaker changes.
    private func gap(before message: ChatSession.Message, after previous: ChatSession.Message?) -> CGFloat {
        guard let previous else { return 0 }
        if Self.stamp(for: message, after: previous) != nil { return 0 }
        return previous.role == message.role ? 10 : 22
    }

    private func appear(for role: ChatSession.Message.Role) -> AnyTransition {
        if reduceMotion { return .opacity }
        let anchor: UnitPoint = role == .user ? .bottomTrailing : .bottomLeading
        return .asymmetric(
            insertion: .opacity.combined(with: .offset(y: 14)).combined(with: .scale(scale: 0.97, anchor: anchor)),
            removal: .opacity
        )
    }

    /// The time, only above the first message and after a pause of half an hour or more.
    static func stamp(for message: ChatSession.Message, after previous: ChatSession.Message?) -> String? {
        if let previous, message.at.timeIntervalSince(previous.at) < 30 * 60 { return nil }
        let cal = Calendar.current
        let time = message.at.formatted(date: .omitted, time: .shortened)
        if cal.isDateInToday(message.at) { return "Today \(time)" }
        if cal.isDateInYesterday(message.at) { return "Yesterday \(time)" }
        if let days = cal.dateComponents([.day], from: cal.startOfDay(for: message.at), to: cal.startOfDay(for: .now)).day, days < 7 {
            return "\(message.at.formatted(.dateTime.weekday(.wide))) \(time)"
        }
        return "\(message.at.formatted(.dateTime.day().month(.abbreviated))), \(time)"
    }

    @ViewBuilder private func row(_ message: ChatSession.Message) -> some View {
        switch message.role {
        case .user:
            Text(message.text)
                .font(Theme.sans(16))
                .foregroundStyle(Theme.text)
                .lineSpacing(3)
                .textSelection(.enabled)
                .padding(.horizontal, 15)
                .padding(.vertical, 10)
                .background(
                    RoundedRectangle(cornerRadius: 22, style: .continuous)
                        .fill(LinearGradient(colors: [Theme.bubble, Theme.bubbleEdge], startPoint: .top, endPoint: .bottom))
                )
                .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(Theme.hairline, lineWidth: 0.5))
                .frame(maxWidth: .infinity, alignment: .trailing)
                .padding(.leading, 56)
                .accessibilityLabel("You: \(message.text)")
        case .vaani:
            HStack(alignment: .top, spacing: 12) {
                OrbAvatar()
                    .padding(.top, 1)
                VStack(alignment: .leading, spacing: 12) {
                    if !message.text.isEmpty {
                        RichText(text: message.text)
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel("Vaani: \(message.text)")
                    }
                    if let change = message.change {
                        ChangeCard(change: change, busy: chat.busy) { approve in chat.decide(message, approve: approve) }
                    }
                    ForEach(message.links ?? [], id: \.self) { link in
                        WhatsAppCard(url: link.url, summary: link.label)
                    }
                    ForEach(message.proposals ?? []) { proposal in
                        if let url = proposal.whatsapp { WhatsAppCard(url: url, summary: proposal.summary) }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.trailing, 8)
        case .note:
            // Side by side, or the button under the words when the text is large.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 10) {
                    noteText(message)
                    Spacer(minLength: 0)
                    retryButton(message)
                }
                VStack(alignment: .leading, spacing: 8) {
                    noteText(message)
                    retryButton(message)
                }
            }
            .padding(.leading, 14)
            .padding(.trailing, 8)
            .padding(.vertical, 6)
            .frame(minHeight: 52)
            .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(Theme.attention.opacity(0.07)))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Theme.attention.opacity(0.18), lineWidth: 0.5))
        }
    }

    private func noteText(_ message: ChatSession.Message) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: "exclamationmark.circle.fill")
                .scaledSystemFont(15)
                .foregroundStyle(Theme.attention)
                .accessibilityHidden(true)
            Text(message.text)
                .font(Theme.sans(14))
                .foregroundStyle(Theme.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    @ViewBuilder private func retryButton(_ message: ChatSession.Message) -> some View {
        if message.retry != nil {
            Button {
                sent += 1
                chat.retry(message)
            } label: {
                Label("Retry", systemImage: "arrow.clockwise")
                    .font(Theme.sans(14, .semibold))
                    .foregroundStyle(Theme.text)
                    .lineLimit(1)
                    .fixedSize()
            }
            .buttonStyle(.glass)
            .frame(minHeight: 44)
            .disabled(chat.busy)
        }
    }

    /// While she works: what she's doing, or three soft dots before her first word.
    @ViewBuilder private var typing: some View {
        if let label = chat.working {
            TypingRow { WorkingLabel(label: label) }
                .transition(.opacity)
        } else if waitingForFirstWord {
            TypingRow { TypingDots() }
                .transition(.opacity)
                .accessibilityLabel("Vaani is thinking")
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
                    .padding(.horizontal, 24)
                    .transition(.opacity)
            }
            HStack(alignment: .bottom, spacing: 2) {
                TextField(text: $draft, prompt: Text(dictating ? "Listening…" : "Message Vaani").foregroundStyle(Theme.placeholder), axis: .vertical) {
                    Text("Message Vaani")
                }
                    .font(Theme.sans(16))
                    .foregroundStyle(Theme.text)
                    .tint(Theme.live)
                    .lineLimit(1...5)
                    .focused($focused)
                    .submitLabel(.send)
                    .onSubmit(send)
                    .padding(.leading, 18)
                    .padding(.vertical, 14)
                    .accessibilityLabel("Message")
                Button(action: toggleDictation) {
                    Image(systemName: dictating ? "waveform" : "mic.fill")
                        .scaledSystemFont(17, .semibold)
                        .foregroundStyle(dictating ? Theme.answer : Theme.secondary)
                        .symbolEffect(.variableColor.iterative, isActive: dictating && !reduceMotion)
                        .contentTransition(.symbolEffect(.replace))
                        .frame(minWidth: 44, minHeight: 48)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel(dictating ? "Stop dictation" : "Dictate")
                sendButton
                    .padding(.trailing, 6)
            }
            .glassEffect(.regular, in: .rect(cornerRadius: 26, style: .continuous))
            .padding(.horizontal, 12)
        }
        .padding(.bottom, 8)
        .animation(.smooth(duration: 0.2), value: micNote)
    }

    private var sendButton: some View {
        let stop = chat.canStop
        let on = stop || canSend
        return Button {
            if stop { stopAnswer() } else { send() }
        } label: {
            Image(systemName: stop ? "stop.fill" : "arrow.up")
                .scaledSystemFont(stop ? 13 : 16, .bold)
                .foregroundStyle(on ? Theme.ink : Theme.tertiary)
                .contentTransition(.symbolEffect(.replace))
                .frame(minWidth: 36, minHeight: 36)
                .background(Circle().fill(on ? Theme.text : Theme.fill))
                .frame(minWidth: 44, minHeight: 48)
                .contentShape(Rectangle())
        }
        .pressable()
        .disabled(!on)
        .animation(.smooth(duration: 0.2), value: stop)
        .animation(.smooth(duration: 0.2), value: canSend)
        .accessibilityLabel(stop ? "Stop answer" : "Send")
    }

    private var canSend: Bool {
        !chat.busy && !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private func send() {
        guard canSend else { return }
        stopDictation()
        let text = draft
        draft = ""
        sent += 1
        chat.send(text)
    }

    private func stopAnswer() {
        guard chat.canStop else { return }
        stopped += 1
        chat.stop()
    }

    private func scrollDown(_ proxy: ScrollViewProxy, animated: Bool = true) {
        if animated, !reduceMotion {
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
        // A system call has the microphone (and the audio session) right now.
        guard CallManager.shared.activeCall == nil else {
            micNote = "Dictation is off during a call."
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

    /// One line of her text with **bold**, *italics*, `code` and links.
    static func inline(_ text: String) -> AttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace, failurePolicy: .returnPartiallyParsedIfPossible)
        return (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
    }
}

// MARK: - Her text, rendered

/// Her answer as paragraphs, headings, bulleted and numbered lists and code,
/// with inline markdown in each, at a comfortable reading measure.
private struct RichText: View {
    let text: String

    enum Block {
        case paragraph(String)
        case heading(String)
        case list([(marker: String, text: String, level: Int)])
        case code(String)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(Self.blocks(text).enumerated()), id: \.offset) { _, block in
                switch block {
                case .paragraph(let line):
                    styled(Text(ChatView.inline(line)))
                case .heading(let line):
                    Text(ChatView.inline(line))
                        .font(Theme.sans(17, .semibold))
                        .foregroundStyle(Theme.text)
                        .padding(.top, 2)
                case .list(let items):
                    VStack(alignment: .leading, spacing: 7) {
                        ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                            HStack(alignment: .firstTextBaseline, spacing: 8) {
                                Text(item.marker)
                                    .font(Theme.sans(16, .medium))
                                    .foregroundStyle(Theme.secondary)
                                    .monospacedDigit()
                                    .frame(minWidth: 14, alignment: .leading)
                                styled(Text(ChatView.inline(item.text)))
                            }
                            .padding(.leading, CGFloat(item.level) * 18)
                        }
                    }
                case .code(let code):
                    ScrollView(.horizontal) {
                        Text(code)
                            .font(Theme.mono(14))
                            .foregroundStyle(Theme.text)
                            .padding(12)
                    }
                    .scrollIndicators(.hidden)
                    .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.rowFill))
                }
            }
        }
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func styled(_ text: Text) -> some View {
        text
            .font(Theme.sans(16))
            .foregroundStyle(Theme.text)
            .tint(Theme.live)
            .lineSpacing(4)
            .fixedSize(horizontal: false, vertical: true)
    }

    static func blocks(_ text: String) -> [Block] {
        var out: [Block] = []
        var paragraph: [String] = []
        var items: [(marker: String, text: String, level: Int)] = []
        var code: [String]?

        func flush() {
            if !paragraph.isEmpty { out.append(.paragraph(paragraph.joined(separator: "\n"))); paragraph = [] }
            if !items.isEmpty { out.append(.list(items)); items = [] }
        }

        for line in text.components(separatedBy: "\n") {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("```") {
                if let open = code {
                    out.append(.code(open.joined(separator: "\n")))
                    code = nil
                } else {
                    flush()
                    code = []
                }
                continue
            }
            if code != nil { code?.append(line); continue }
            if trimmed.isEmpty { flush(); continue }
            let level = min(3, (line.count - line.drop { $0 == " " }.count) / 2)
            if let bullet = ["- ", "* ", "• "].first(where: { trimmed.hasPrefix($0) }) {
                if !paragraph.isEmpty { out.append(.paragraph(paragraph.joined(separator: "\n"))); paragraph = [] }
                items.append(("•", String(trimmed.dropFirst(bullet.count)), level))
                continue
            }
            if let number = numbered(trimmed) {
                if !paragraph.isEmpty { out.append(.paragraph(paragraph.joined(separator: "\n"))); paragraph = [] }
                items.append(("\(number.n).", number.rest, level))
                continue
            }
            if trimmed.hasPrefix("#") {
                let title = trimmed.drop { $0 == "#" }.trimmingCharacters(in: .whitespaces)
                if !title.isEmpty, trimmed.count - title.count <= 7 {
                    flush()
                    out.append(.heading(title))
                    continue
                }
            }
            if !items.isEmpty { out.append(.list(items)); items = [] }
            paragraph.append(trimmed)
        }
        if let open = code { out.append(.code(open.joined(separator: "\n"))) }
        flush()
        return out
    }

    /// "3. Call Priya" or "3) Call Priya".
    private static func numbered(_ line: String) -> (n: Int, rest: String)? {
        let digits = line.prefix { $0.isNumber }
        guard !digits.isEmpty, digits.count <= 3, let n = Int(digits) else { return nil }
        let after = line.dropFirst(digits.count)
        guard let mark = after.first, mark == "." || mark == ")", after.dropFirst().first == " " else { return nil }
        return (n, String(after.dropFirst(2)))
    }
}

// MARK: - Small parts

/// The orb, small and still, beside her messages (one moving orb per message would be busy, and costly).
private struct OrbAvatar: View {
    var size: CGFloat = 24

    var body: some View {
        Circle()
            .fill(
                RadialGradient(
                    stops: Theme.orbStops,
                    center: UnitPoint(x: 0.3, y: 0.3),
                    startRadius: 0,
                    endRadius: size * 0.78
                )
            )
            .overlay(Circle().strokeBorder(Theme.avatarRim, lineWidth: 0.5))
            .frame(width: size, height: size)
            .background(Circle().fill(Theme.avatarGlow).blur(radius: 6))
            .accessibilityHidden(true)
    }
}

/// The working orb, and what she's doing beside it.
private struct TypingRow<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            Orb(mode: .thinking, size: 22)
                .frame(width: 24, height: 24)
                .accessibilityHidden(true)
            content
        }
        .accessibilityElement(children: .combine)
    }
}

/// Three soft dots, rising and falling in turn (still with Reduce Motion).
private struct TypingDots: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation(minimumInterval: reduceMotion ? 1 : nil)) { timeline in
            let t = timeline.date.timeIntervalSinceReferenceDate
            HStack(spacing: 5) {
                ForEach(0..<3, id: \.self) { i in
                    let wave = reduceMotion ? 0.5 : (sin(t * 5 - Double(i) * 0.75) + 1) / 2
                    Circle()
                        .fill(Theme.text.opacity(0.3 + 0.55 * wave))
                        .frame(width: 7, height: 7)
                        .offset(y: reduceMotion ? 0 : -3 * wave)
                }
            }
        }
        .padding(.horizontal, 14)
        .frame(height: 34)
        .background(Capsule().fill(Theme.fill))
        .accessibilityHidden(true)
    }
}

/// "Checking your calendar…" with a light passing over it.
private struct WorkingLabel: View {
    let label: String
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var line: String { label.hasSuffix(".") ? String(label.dropLast()) + "…" : label + "…" }

    var body: some View {
        Text(line)
            .font(Theme.sans(15, .medium))
            .foregroundStyle(Theme.secondary)
            .overlay {
                if !reduceMotion {
                    TimelineView(.animation) { t in
                        let phase = t.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1.6) / 1.6
                        GeometryReader { g in
                            LinearGradient(colors: [.clear, Theme.shimmer, .clear], startPoint: .leading, endPoint: .trailing)
                                .frame(width: g.size.width * 0.45)
                                .offset(x: (g.size.width * 1.45) * phase - g.size.width * 0.45)
                        }
                    }
                    .mask { Text(line).font(Theme.sans(15, .medium)) }
                    .allowsHitTesting(false)
                }
            }
            .contentTransition(.opacity)
            .accessibilityLabel(label)
    }
}

/// A change she read back, in the chat: Approve or Cancel.
private struct ChangeCard: View {
    let change: ChatSession.Change
    let busy: Bool
    let decide: (Bool) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: "checkmark.shield.fill")
                    .scaledSystemFont(15, .semibold)
                    .foregroundStyle(Theme.live)
                    .frame(minWidth: 34, minHeight: 34)
                    .background(Circle().fill(Theme.live.opacity(0.14)))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 5) {
                    Text(change.state == .waiting || change.state == .working ? "Needs your OK" : "Change")
                        .font(Theme.sans(12, .semibold))
                        .foregroundStyle(Theme.live)
                        .textCase(.uppercase)
                        .tracking(0.8)
                    Text(change.summary)
                        .font(Theme.sans(16, .semibold))
                        .foregroundStyle(Theme.text)
                        .lineSpacing(2)
                        .fixedSize(horizontal: false, vertical: true)
                    if let warning = change.warning {
                        Label(warning, systemImage: "exclamationmark.triangle.fill")
                            .font(Theme.sans(13))
                            .foregroundStyle(Theme.attention)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            switch change.state {
            case .waiting:
                HStack(spacing: 10) {
                    Button { decide(false) } label: {
                        Text("Cancel")
                            .font(Theme.sans(15, .semibold))
                            .foregroundStyle(Theme.text)
                            .frame(maxWidth: .infinity, minHeight: 46)
                            .contentShape(Capsule())
                            .glassEffect(.regular.interactive(), in: .capsule)
                    }
                    .pressable()
                    Button { decide(true) } label: {
                        Label("Approve", systemImage: "checkmark")
                            .font(Theme.sans(15, .semibold))
                            .foregroundStyle(Theme.ink)
                            .frame(maxWidth: .infinity, minHeight: 46)
                            .background(Capsule().fill(Theme.text))
                            .contentShape(Capsule())
                    }
                    .pressable()
                }
                .disabled(busy)
                .opacity(busy ? 0.5 : 1)
            case .working:
                HStack(spacing: 10) {
                    ProgressView().controlSize(.small).tint(Theme.text)
                    Text("Making the change…").font(Theme.sans(14, .medium)).foregroundStyle(Theme.secondary)
                }
                .frame(maxWidth: .infinity, minHeight: 46)
            case .approved:
                Label("Approved", systemImage: "checkmark.circle.fill").font(Theme.sans(14, .semibold)).foregroundStyle(Theme.answer)
            case .cancelled:
                Label("Cancelled", systemImage: "xmark.circle").font(Theme.sans(14)).foregroundStyle(Theme.tertiary)
            case .withdrawn:
                Label("Withdrawn: you asked something else", systemImage: "arrow.uturn.backward.circle").font(Theme.sans(14)).foregroundStyle(Theme.tertiary)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardBackground(cornerRadius: 24, tint: Theme.live.opacity(change.state == .waiting ? 0.10 : 0.04))
        .overlay(
            RoundedRectangle(cornerRadius: 24, style: .continuous)
                .strokeBorder(change.state == .waiting ? Theme.live.opacity(0.28) : Theme.hairline, lineWidth: 0.75)
        )
        .animation(.smooth, value: change.state)
        .sensoryFeedback(trigger: change.state) { _, new in
            switch new {
            case .approved: .success
            case .cancelled: .impact(weight: .light)
            default: nil
            }
        }
    }
}

/// Her WhatsApp message, ready: opens WhatsApp with it filled in.
private struct WhatsAppCard: View {
    let url: String
    let summary: String
    private static let green = Theme.whatsApp

    var body: some View {
        if let link = URL(string: url) {
            Link(destination: link) {
                HStack(spacing: 12) {
                    Image(systemName: "paperplane.fill")
                        .scaledSystemFont(15, .semibold)
                        .foregroundStyle(Theme.onWhatsApp)
                        .frame(minWidth: 36, minHeight: 36)
                        .background(Circle().fill(Self.green))
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Send on WhatsApp")
                            .font(Theme.sans(15, .semibold))
                            .foregroundStyle(Theme.text)
                        Text(summary)
                            .font(Theme.sans(13))
                            .foregroundStyle(Theme.secondary)
                            .lineLimit(2)
                    }
                    Spacer(minLength: 0)
                    Image(systemName: "arrow.up.forward")
                        .scaledSystemFont(13, .bold)
                        .foregroundStyle(Theme.tertiary)
                        .accessibilityHidden(true)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .frame(minHeight: 56)
                .contentShape(Rectangle())
                .glassEffect(.regular.tint(Self.green.opacity(0.08)).interactive(), in: .rect(cornerRadius: 20))
                .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(Self.green.opacity(0.25), lineWidth: 0.75))
            }
            .pressable()
            .accessibilityElement(children: .combine)
            .accessibilityHint("Opens WhatsApp with the message ready to send")
        }
    }
}

/// "Things you can ask", by area (the web's list too). A pick goes into the message box, to change a name or send.
struct AskGalleryView: View {
    let google: Bool
    let pick: (String) -> Void

    private struct Ask: Identifiable {
        let text: String
        var google = false
        var id: String { text }
    }

    private static let groups: [(title: String, symbol: String, asks: [Ask])] = [
        ("Your Day", "sun.max", [Ask(text: "Plan my week"), Ask(text: "Find a time with Priya next week"), Ask(text: "Clear my afternoon and move everything to tomorrow"), Ask(text: "Protect two hours for deep work tomorrow")]),
        ("Email", "envelope", [Ask(text: "Summarise my unread emails"), Ask(text: "Help me reply to Priya's email"), Ask(text: "Unsubscribe me from newsletters I never open", google: true), Ask(text: "What does the contract Rahul sent say about payment terms?", google: true), Ask(text: "Find the invoice PDF from last month", google: true)]),
        ("Reminders and Lists", "checklist", [Ask(text: "Remind me to take my tablet at 9 PM every day"), Ask(text: "Add milk and eggs to my shopping list"), Ask(text: "Remind me to buy milk when I get home"), Ask(text: "What bills are due this week?", google: true)]),
        ("People", "person.2", [Ask(text: "Reach out to Priya about tomorrow's review"), Ask(text: "Keep in touch with Mom every two weeks"), Ask(text: "WhatsApp Rahul that I'm running late"), Ask(text: "Whose birthday is this week?", google: true), Ask(text: "What did I promise to do this week?")]),
        ("Money and Travel", "indianrupeesign.circle", [Ask(text: "How much did I spend this week?", google: true), Ask(text: "Split dinner \u{20B9}2,400 with Priya and Rahul"), Ask(text: "When's my next trip?", google: true), Ask(text: "What's the PNR for my next train?", google: true)]),
        ("Notes and Memory", "brain", [Ask(text: "What did we decide in the design review?"), Ask(text: "Add to my journal: finished the deck today"), Ask(text: "What do you know about me?"), Ask(text: "Remember that I prefer meetings after 11 AM")]),
    ]

    var body: some View {
        NavigationStack {
            List {
              Group {
                ForEach(Self.groups, id: \.title) { group in
                    let asks = group.asks.filter { google || !$0.google }
                    if !asks.isEmpty {
                        Section {
                            ForEach(asks) { ask in
                                Button { pick(ask.text) } label: {
                                    Text(ask.text).foregroundStyle(Theme.text).frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
                                }
                                .accessibilityHint("Puts it in the message box")
                            }
                        } header: {
                            Label(group.title, systemImage: group.symbol).foregroundStyle(Theme.listSecondary)
                        }
                    }
                }
              }
              .vaaniRows()
            }
            .font(Theme.sans(16))
            .scrollContentBackground(.hidden)
            .navigationTitle("Things You Can Ask")
            .navigationBarTitleDisplayMode(.inline)
        }
    }
}
