import AVFoundation
import SwiftUI

/// The call: rings (when opened in the app), connects, then it's a
/// conversation (see CallSession): she asks, you answer by voice or a tap, she
/// reads the briefing with live captions and chapters, takes requests, and
/// leaves a recap with drafts to approve and things to do next.
struct CallView: View {
    let request: CallPresentation

    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var textSize
    @State private var own: CallSession?
    @State private var ringing = false
    @State private var ring: AVAudioPlayer?
    @State private var answeredTick = 0
    @State private var endTick = 0

    /// A live system call (CallKit) has its conversation already; everything else gets its own.
    private var session: CallSession? { request.callKit ? CallManager.shared.session : own }
    private var player: BriefingPlayer? { session?.player }
    private var stage: CallSession.Stage { session?.stage ?? .connecting }
    private var briefing: Briefing? { session?.briefing }

    var body: some View {
        GeometryReader { geo in
            let h = geo.size.height
            let live = !ringing && stage != .connecting
            let orb = stage == .ended ? h * 0.1 : live ? (showingAttention || isAsking ? h * 0.13 : h * 0.18) : h * 0.24
            ZStack {
                Backdrop(glow: live ? 1.4 : 1)
                VStack(spacing: 0) {
                    top
                    Orb(mode: orbMode, lastWord: player?.lastWord, level: session?.micLevel ?? 0, size: orb)
                        .frame(height: orb * 1.55)
                        .padding(.top, h * 0.015)
                    middle
                        .frame(maxHeight: .infinity, alignment: .top)
                        .padding(.top, 6)
                    bottom
                }
                .padding(.horizontal, 22)
                .padding(.bottom, 8)
                .animation(.spring(response: 0.6, dampingFraction: 0.85), value: showingAttention)
                .animation(.spring(response: 0.5, dampingFraction: 0.85), value: stage)
                // One screen like the Phone app's; at the accessibility text sizes it scrolls instead of capping text.
                .scrollsAtAccessibilitySizes()
            }
        }
        .sensoryFeedback(.success, trigger: answeredTick)
        .sensoryFeedback(.impact(weight: .medium), trigger: endTick)
        .sensoryFeedback(.selection, trigger: player?.currentSection)
        .sensoryFeedback(.impact(weight: .light), trigger: isAsking)
        .task {
            UIApplication.shared.isIdleTimerDisabled = true
            guard !request.callKit else { return }
            let s = CallSession(test: request.test, callID: request.callID, callKit: false, api: app.isPaired && !app.demo ? app.api : nil, demo: app.demo, replay: request.replay)
            own = s
            if request.answered { await connect() } else { startRinging() }
        }
        .onDisappear {
            UIApplication.shared.isIdleTimerDisabled = false
            ring?.stop()
            if !request.callKit { own?.end() }
        }
        .onChange(of: stage) { _, now in if now == .ended { endTick += 1 } }
    }

    private var isAsking: Bool {
        if case .listening = stage { return true }
        return false
    }

    /// While Vaani is on "needs attention", its cards take the space under the orb.
    private var showingAttention: Bool {
        guard stage == .talking, player?.aside == nil, let player, let items = briefing?.attention, !items.isEmpty else { return false }
        return player.sections[safe: player.currentSection]?.id == "attention"
    }

    private var orbMode: Orb.Mode {
        if ringing { return .ringing }
        switch stage {
        case .connecting: return .connecting
        case .listening: return .listening
        case .thinking: return .thinking
        case .talking: return player?.state == .paused ? .paused : .speaking
        case .ended, .failed: return .idle
        }
    }

    // MARK: Top: who's calling

    private var top: some View {
        VStack(spacing: 8) {
            Text(statusLine)
                .font(Theme.sans(14, .medium))
                .foregroundStyle(isAsking ? Theme.answer : stage == .talking || stage == .thinking ? Theme.live : Theme.secondary)
                .contentTransition(.opacity)
            Text("Vaani")
                .font(Theme.display(stage == .ended ? 26 : 34))
                .foregroundStyle(Theme.text)
            AdaptiveStack(spacing: 8) {
                Text(session?.label ?? (request.test ? "Test call · \(RingPreferences.message)" : RingPreferences.message))
                    .rowLineLimit()
                if !ringing, stage != .connecting, stage != .ended, let started = session?.startedAt {
                    if !textSize.isAccessibilitySize { Text("·").accessibilityHidden(true) }
                    TimelineView(.periodic(from: started, by: 1)) { t in
                        Text(Duration.seconds(t.date.timeIntervalSince(started)).formatted(.time(pattern: .minuteSecond)))
                            .monospacedDigit()
                    }
                }
            }
            .font(Theme.sans(15))
            .foregroundStyle(Theme.secondary)
            if session?.offline == true, stage != .ended {
                // Secondary, not tertiary: the backdrop's glow is brightest up here (tertiary would be 4.3:1).
                Label("Saved on your iPhone", systemImage: "arrow.down.circle.fill")
                    .font(Theme.sans(11, .semibold))
                    .foregroundStyle(Theme.secondary)
            } else if stage == .talking, let voice = voiceLabel {
                Text(voice)
                    .font(Theme.sans(11, .semibold))
                    .foregroundStyle(Theme.secondary)
                    .padding(.top, 2)
            }
        }
        .padding(.top, 12)
        .animation(.smooth, value: stage)
    }

    /// "Sarah · Voice by ElevenLabs" in the realistic voice (the credit its free plan asks for), else the device voice.
    private var voiceLabel: String? {
        if player?.realistic == true, let name = VoiceCatalog.realisticName { return "\(name) · Voice by ElevenLabs" }
        return VoiceCatalog.current.map { "\($0.name) · \($0.qualityLabel)" }
    }

        private var statusLine: String {
        if ringing { return "Incoming call" }
        switch stage {
        case .connecting: return "Connecting…"
        case .listening: return session?.canListen == true ? "Listening…" : "Your turn"
        case .thinking: return session?.workingLabel.map { $0.hasSuffix(".") ? String($0.dropLast()) + "…" : $0 + "…" } ?? "Working on it…"
        case .talking:
            guard let player else { return "" }
            if player.state == .paused { return "Paused" }
            return player.aside == nil ? (player.sections[safe: player.currentSection]?.title ?? "") : "Vaani"
        case .ended: return session?.snoozedTo.map { "Calling back at \($0)" } ?? "Call ended"
        case .failed: return "Couldn't connect"
        }
    }

    // MARK: Middle: captions, questions, the recap

    @ViewBuilder private var middle: some View {
        if ringing {
            EmptyView()
        } else {
            switch stage {
            case .talking, .thinking:
                VStack(spacing: 14) {
                    if showingAttention, let items = briefing?.attention {
                        AttentionStack(items: Array(items.prefix(3)))
                            .transition(.opacity.combined(with: .scale(scale: 0.96, anchor: .top)))
                    }
                    Caption(line: player?.caption ?? "", spoken: player?.spokenRange)
                        .id(player?.aside ?? "\(player?.lineIndex ?? 0)")
                        .transition(.opacity.animation(.easeInOut(duration: 0.3)))
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                        .clipped()
                    if let said = session?.said {
                        SaidBubble(text: said, working: stage == .thinking)
                            .transition(.move(edge: .bottom).combined(with: .opacity))
                    }
                }
            case .listening(let question):
                QuestionView(question: question, heard: session?.heardNow ?? "", live: session?.live != nil, canListen: session?.canListen ?? false, ends: session?.questionEnds, snoozeMinutes: CallPreferences.snoozeMinutes, names: briefing?.followUps?.emails.first?.from) { reply in
                    session?.choose(reply)
                }
                .transition(.opacity.combined(with: .scale(scale: 0.98)))
            case .ended:
                if let session { Recap(session: session) }
            case .failed(let message):
                VStack(spacing: 14) {
                    Text(message)
                        .font(Theme.sans(16))
                        .foregroundStyle(Theme.secondary)
                        .multilineTextAlignment(.center)
                    if !request.callKit {
                        Button("Try Again") { Task { await connect() } }
                            .buttonStyle(.glass)
                    }
                }
            case .connecting:
                Text(request.test ? "Preparing a fresh briefing…" : "Getting your briefing…")
                    .font(Theme.sans(16))
                    .foregroundStyle(Theme.tertiary)
            }
        }
    }

    // MARK: Bottom: chapters and controls

    @ViewBuilder private var bottom: some View {
        if ringing {
            HStack {
                CallButton(symbol: "phone.down.fill", label: "Decline", color: Theme.hangUp) {
                    ring?.stop()
                    AppAudio.release()
                    declined()
                    dismiss()
                }
                Spacer()
                CallButton(symbol: "phone.fill", label: "Answer", color: Theme.answer, pulsing: true) {
                    ring?.stop()
                    answeredTick += 1
                    Task { await connect() }
                }
            }
            .padding(.horizontal, 28)
            .padding(.bottom, 30)
        } else {
            switch stage {
            case .talking, .listening, .thinking:
                VStack(spacing: 18) {
                    if let change = session?.pendingConfirm {
                        ConfirmCard(change: change) { yes in session?.answerConfirm(yes) }
                            .transition(.move(edge: .bottom).combined(with: .opacity))
                    }
                    // Chapters only while the briefing is read: not over a question or her own lines.
                    let canSkip = session?.canSkip == true
                    if let player, !player.sections.isEmpty {
                        chapterBar(player)
                            .disabled(!canSkip)
                            .opacity(canSkip ? 1 : 0.4)
                    }
                    HStack(spacing: 18) {
                        RoundControl(symbol: nil, text: speedLabel) { cycleSpeed() }
                            .accessibilityLabel("Speed, \(speedLabel)")
                            .accessibilityHint("Changes how fast she talks")
                        RoundControl(symbol: player?.state == .paused ? "play.fill" : "pause.fill", large: true) { player?.togglePause() }
                            .accessibilityLabel(player?.state == .paused ? "Carry on" : "Pause")
                        RoundControl(symbol: "forward.end.fill") { player?.nextSection() }
                            .disabled(!canSkip)
                            .opacity(canSkip ? 1 : 0.4)
                            .accessibilityLabel("Next chapter")
                        if session?.live != nil {
                            // Live conversation: the mic is always on; this mutes it.
                            let muted = session?.muted == true
                            RoundControl(symbol: muted ? "mic.slash.fill" : "mic.fill", tint: muted ? Theme.hangUp : Theme.answer, active: muted) { session?.toggleMute() }
                                .accessibilityLabel(muted ? "Unmute" : "Mute")
                        } else if session?.canListen == true, CallPreferences.talkBack {
                            let canAsk = session?.canInterrupt == true
                            RoundControl(symbol: "mic.fill", tint: Theme.answer) { session?.interrupt() }
                                .disabled(!canAsk)
                                .opacity(canAsk ? 1 : 0.4)
                                .accessibilityLabel("Ask Vaani something")
                        }
                    }
                    HStack(alignment: .top, spacing: 36) {
                        speakerButton
                        CallButton(symbol: "phone.down.fill", label: "End", color: Theme.hangUp, compact: true) { session?.end() }
                        // Balances the speaker button, so End stays in the middle.
                        Color.clear.frame(width: 56, height: 56)
                    }
                }
                .padding(.bottom, 8)
            case .ended, .failed:
                Button {
                    dismiss()
                } label: {
                    Text("Done").font(Theme.sans(17, .semibold)).foregroundStyle(Theme.ink).frame(maxWidth: .infinity, minHeight: 56)
                }
                .buttonStyle(.glassProminent)
                .tint(Theme.text)
                .padding(.bottom, 12)
            case .connecting:
                CallButton(symbol: "phone.down.fill", label: "Cancel", color: Theme.hangUp, compact: true) {
                    session?.end()
                    dismiss()
                }
                .padding(.bottom, 8)
            }
        }
    }

    private func chapterBar(_ player: BriefingPlayer) -> some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(Array(player.sections.enumerated()), id: \.offset) { index, section in
                        let current = index == player.currentSection && player.aside == nil
                        Button {
                            player.jump(toSection: index)
                        } label: {
                            Text(section.title)
                                .font(Theme.sans(13, current ? .semibold : .regular))
                                .foregroundStyle(current ? Theme.ink : (index < player.currentSection ? Theme.tertiary : Theme.secondary))
                                .padding(.horizontal, 14)
                                .frame(height: 34)
                                .background(Capsule().fill(current ? Theme.text : Theme.fill))
                                .overlay(Capsule().strokeBorder(Theme.hairline, lineWidth: current ? 0 : 0.5))
                        }
                        .id(index)
                    }
                    if let length = session?.length {
                        Text(length.name)
                            .font(Theme.sans(11, .semibold))
                            .foregroundStyle(Theme.tertiary)
                            .padding(.leading, 6)
                    }
                }
                .padding(.horizontal, 2)
            }
            .onChange(of: player.currentSection) { _, index in
                withAnimation(.smooth) { proxy.scrollTo(index, anchor: .center) }
            }
        }
        .animation(.spring(response: 0.4, dampingFraction: 0.8), value: player.currentSection)
    }

    /// Earpiece (like a phone call) or speaker; on headphones it just says so.
    private var speakerButton: some View {
        let on = session?.onSpeaker == true
        let headset = session?.onHeadset == true
        return VStack(spacing: 6) {
            RoundControl(symbol: headset ? "headphones" : on ? "speaker.wave.3.fill" : "speaker.fill", active: on && !headset) { session?.toggleSpeaker() }
                .disabled(headset)
                .accessibilityLabel(headset ? "Playing on headphones" : on ? "Speaker on" : "Speaker off")
            Text(headset ? "Headphones" : "Speaker")
                .font(Theme.sans(11, .medium))
                .foregroundStyle(Theme.tertiary)
        }
        .sensoryFeedback(.selection, trigger: on)
    }

    private var speedLabel: String {
        let r = player?.rate ?? 1
        return r == 1 ? "1×" : String(format: "%g×", r)
    }

    private func cycleSpeed() {
        guard let player else { return }
        let options = [0.9, 1.0, 1.15, 1.3]
        let next = options.first { $0 > player.rate + 0.01 } ?? options[0]
        player.setRate(next)
    }

    // MARK: Flow

    private func startRinging() {
        ringing = true
        let file = RingPreferences.sound.file ?? "vaani-ring.caf"
        if let url = Bundle.main.url(forResource: (file as NSString).deletingPathExtension, withExtension: "caf") {
            AppAudio.activateSoon(.playback)
            ring = try? AVAudioPlayer(contentsOf: url)
            ring?.numberOfLoops = 1
            ring?.play()
        }
    }

    /// Turned down on the ringing screen: a known call isn't nudged about as missed.
    private func declined() {
        guard app.isPaired, !app.demo, request.replay == nil, let id = request.callID ?? (request.test ? "test" : nil) else { return }
        let api = app.api
        Task { await api.markAnswered(id, declined: true) }
    }

    private func connect() async {
        withAnimation(.smooth) { ringing = false }
        guard let own else { return }
        await own.connect()
        if case .failed(let message) = own.stage, message == VaaniAPI.Failure.notPaired.localizedDescription {
            app.unpair()
            dismiss()
            return
        }
        own.start()
    }
}

/// The sentence being spoken: words already said in white, the rest dimmed.
struct Caption: View {
    let line: String
    let spoken: NSRange?

    var body: some View {
        Text(attributed)
            .font(Theme.sans(24, .medium))
            .tracking(-0.4)
            .lineSpacing(4)
            .multilineTextAlignment(.center)
            // Long sentences shrink rather than get cut off.
            .minimumScaleFactor(0.55)
            .frame(maxWidth: .infinity)
            .animation(.easeOut(duration: 0.12), value: spoken?.location)
            .accessibilityLabel(line)
    }

    private var attributed: AttributedString {
        var text = AttributedString(line)
        text.foregroundColor = Theme.text.opacity(0.3)
        guard let spoken, let range = Range(NSRange(location: 0, length: min(line.utf16.count, spoken.location + spoken.length)), in: line), let attrRange = Range(range, in: text) else { return text }
        text[attrRange].foregroundColor = Theme.text
        return text
    }
}

/// What you said, as a bubble under her caption.
struct SaidBubble: View {
    let text: String
    var working = false

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "person.wave.2.fill")
                .scaledSystemFont(13, .semibold)
                .foregroundStyle(Theme.answer)
            Text("“\(text)”")
                .font(Theme.sans(15))
                .foregroundStyle(Theme.text)
                .lineLimit(3)
            Spacer(minLength: 0)
            if working { ProgressView().controlSize(.small).tint(Theme.live) }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .cardBackground(cornerRadius: 18, tint: Theme.answer.opacity(0.08))
    }
}

/// She asked something: the question, what she's hearing, and the answers as buttons.
private struct QuestionView: View {
    let question: CallSession.Question
    let heard: String
    /// The live conversation: always listening, ask anything.
    var live = false
    let canListen: Bool
    let ends: Date?
    let snoozeMinutes: Int
    let names: String?
    let choose: (String) -> Void
    @State private var picking = false
    @State private var pickedTime = Date.now.addingTimeInterval(3600)

    var body: some View {
        VStack(spacing: 18) {
            Text(title)
                .font(Theme.sans(24, .medium))
                .tracking(-0.4)
                .multilineTextAlignment(.center)
                .foregroundStyle(Theme.text)
                .minimumScaleFactor(0.7)

            if canListen {
                HStack(spacing: 8) {
                    Image(systemName: "waveform")
                        .symbolEffect(.variableColor.iterative, isActive: true)
                        .foregroundStyle(Theme.answer)
                    Text(heard.isEmpty ? hint : "“\(heard)”")
                        .font(Theme.sans(15))
                        .foregroundStyle(heard.isEmpty ? Theme.tertiary : Theme.text)
                        .lineLimit(3)
                        .contentTransition(.opacity)
                }
                .animation(.smooth(duration: 0.2), value: heard)
            }

            if picking {
                // "Pick a time": a wheel, then one tap to confirm.
                VStack(spacing: 12) {
                    DatePicker("Call me at", selection: $pickedTime, in: Date.now.addingTimeInterval(120)...Date.now.addingTimeInterval(16 * 3600), displayedComponents: .hourAndMinute)
                        .datePickerStyle(.wheel)
                        .labelsHidden()
                        .frame(height: 130)
                        .clipped()
                    Button {
                        choose("time " + TimeSheet.hhmm(pickedTime))
                    } label: {
                        Text("Call Me at \(pickedTime.formatted(date: .omitted, time: .shortened))")
                            .font(Theme.sans(16, .semibold))
                            .foregroundStyle(Theme.ink)
                            .frame(maxWidth: 260, minHeight: 48)
                    }
                    .buttonStyle(.glassProminent)
                    .tint(Theme.text)
                }
                .transition(.opacity.combined(with: .scale(scale: 0.96)))
            } else {
                FlowChips(options: options) { reply in
                    if reply == "pick" { withAnimation(.spring(response: 0.4, dampingFraction: 0.85)) { picking = true } } else { choose(reply) }
                }
            }

            if let ends {
                // No microphone: the question gives way to the default when this runs out.
                TimelineView(.animation) { t in
                    let left = max(0, ends.timeIntervalSince(t.date))
                    Capsule().fill(Theme.raised)
                        .frame(height: 3)
                        .overlay(alignment: .leading) {
                            GeometryReader { g in Capsule().fill(Theme.text.opacity(0.6)).frame(width: g.size.width * min(1, left / 7)) }
                        }
                }
                .frame(width: 120, height: 3)
            }
        }
        .frame(maxWidth: .infinity)
    }

    private var title: String {
        switch question {
        case .goodTime: "Is this a good time for your briefing?"
        case .when: "When should I call you back?"
        case .length: "Quick, the usual, or all the details?"
        case .anything: live ? "I'm listening" : "Anything you'd like me to do?"
        }
    }

    private var hint: String {
        switch question {
        case .goodTime: "Say “yes”, or “not now”"
        case .when: "Say “in 20 minutes” or “at 7:30”"
        case .length: "Say “quick”, or “quick, skip the weather”"
        case .anything:
            live
                ? "Ask anything, have me do it, or say “bye”"
                : names.map { "Try “Reply to \($0.split(separator: " ").first ?? "") that I'll send it by noon”" } ?? "Try “Move my 10 AM to 11”"
        }
    }

    private var options: [(label: String, reply: String, primary: Bool)] {
        switch question {
        case .goodTime:
            return [("Yes, go ahead", "yes", true), ("Not now", "not now", false)]
        case .when:
            var out: [(String, String, Bool)] = Array(Set([snoozeMinutes, 30])).sorted().map { ("In \($0) min", "in \($0) minutes", $0 == snoozeMinutes) }
            out.append(("In 1 hour", "in 1 hour", false))
            out.append(("Pick a time", "pick", false))
            return out
        case .length:
            return BriefingLength.allCases.map { ($0.name, $0.rawValue, $0 == CallPreferences.length) }
        case .anything:
            return [("That's all", "that's all", true)]
        }
    }
}

/// A change she read back: say yes or no, or tap.
struct ConfirmCard: View {
    let change: PendingConfirm
    let answer: (Bool) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: "checkmark.shield.fill")
                    .scaledSystemFont(14, .semibold)
                    .foregroundStyle(Theme.live)
                    .frame(minWidth: 30, minHeight: 30)
                    .background(Circle().fill(Theme.live.opacity(0.14)))
                VStack(alignment: .leading, spacing: 4) {
                    Text(change.summary).font(Theme.sans(15, .semibold)).foregroundStyle(Theme.text).lineLimit(3)
                    if let warning = change.warning {
                        Label(warning, systemImage: "exclamationmark.triangle.fill").font(Theme.sans(12)).foregroundStyle(Theme.attention).lineLimit(2)
                    }
                    Text("Say “yes” or “no”").font(Theme.sans(12)).foregroundStyle(Theme.tertiary)
                }
            }
            HStack(spacing: 8) {
                Button { answer(false) } label: {
                    Text("No").font(Theme.sans(15, .semibold)).foregroundStyle(Theme.text).frame(maxWidth: .infinity, minHeight: 44).background(Capsule().fill(Theme.raised))
                }
                .pressable()
                Button { answer(true) } label: {
                    Text("Yes, do it").font(Theme.sans(15, .semibold)).foregroundStyle(Theme.ink).frame(maxWidth: .infinity, minHeight: 44).background(Capsule().fill(Theme.text))
                }
                .pressable()
            }
        }
        .padding(14)
        .cardBackground(cornerRadius: 22, tint: Theme.live.opacity(0.08))
        .sensoryFeedback(.warning, trigger: change)
    }
}

/// Answer buttons that wrap onto a second line when they don't fit.
private struct FlowChips: View {
    let options: [(label: String, reply: String, primary: Bool)]
    let choose: (String) -> Void

    var body: some View {
        GlassEffectContainer(spacing: 8) {
            FlowLayout(spacing: 8) {
                ForEach(options, id: \.reply) { option in
                    Button {
                        choose(option.reply)
                    } label: {
                        Text(option.label)
                            .font(Theme.sans(15, option.primary ? .semibold : .medium))
                            .foregroundStyle(option.primary ? Theme.ink : Theme.text)
                            .padding(.horizontal, 18)
                            .frame(minHeight: 44)
                            .background { if option.primary { Capsule().fill(Theme.text) } }
                            .glassEffect(option.primary ? .identity : .regular.interactive(), in: .capsule)
                    }
                    .pressable()
                }
            }
        }
    }
}

/// Lays children out in rows, centred, wrapping when a row is full.
struct FlowLayout: Layout {
    var spacing: CGFloat = 8
    var centered = true

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = rows(subviews, width: proposal.width ?? .infinity)
        let height = rows.reduce(0) { $0 + $1.height } + spacing * CGFloat(max(0, rows.count - 1))
        return CGSize(width: proposal.width ?? rows.map(\.width).max() ?? 0, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in rows(subviews, width: bounds.width) {
            var x = centered ? bounds.midX - row.width / 2 : bounds.minX
            for i in row.items {
                let size = subviews[i].sizeThatFits(.unspecified)
                subviews[i].place(at: CGPoint(x: x, y: y + (row.height - size.height) / 2), proposal: .unspecified)
                x += size.width + spacing
            }
            y += row.height + spacing
        }
    }

    private func rows(_ subviews: Subviews, width: CGFloat) -> [(items: [Int], width: CGFloat, height: CGFloat)] {
        var rows: [(items: [Int], width: CGFloat, height: CGFloat)] = []
        var current: (items: [Int], width: CGFloat, height: CGFloat) = ([], 0, 0)
        for (i, view) in subviews.enumerated() {
            let size = view.sizeThatFits(.unspecified)
            let next = current.items.isEmpty ? size.width : current.width + spacing + size.width
            if next > width, !current.items.isEmpty {
                rows.append(current)
                current = ([i], size.width, size.height)
            } else {
                current = (current.items + [i], next, max(current.height, size.height))
            }
        }
        if !current.items.isEmpty { rows.append(current) }
        return rows
    }
}

/// After the call: drafts to approve, things to do next, what needs attention.
private struct Recap: View {
    let session: CallSession
    @Environment(\.openURL) private var openURL
    @State private var busy: Set<String> = []
    @State private var problem: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text(headline)
                    .font(Theme.sans(14))
                    .foregroundStyle(Theme.secondary)
                    .frame(maxWidth: .infinity)

                if let snoozed = session.snoozedTo {
                    HStack(spacing: 12) {
                        Image(systemName: "alarm.fill").foregroundStyle(Theme.live)
                        Text("I'll call you back at \(snoozed), with a fresh briefing.")
                            .font(Theme.sans(15, .medium))
                    }
                    .padding(16)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .cardBackground(cornerRadius: 20, tint: Theme.live.opacity(0.08))
                }

                if session.callBackFailed {
                    HStack(spacing: 12) {
                        Image(systemName: "alarm.waves.left.and.right").foregroundStyle(Theme.attention)
                        Text("I couldn't set the call-back: alarms are off for Vaani.")
                            .font(Theme.sans(15, .medium))
                        Spacer(minLength: 0)
                        RowButton(label: "Settings", primary: true) {
                            if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                        }
                    }
                    .padding(16)
                    .cardBackground(cornerRadius: 20, tint: Theme.attention.opacity(0.08))
                }

                if !session.drafts.isEmpty {
                    section("Drafted for your OK") {
                        ForEach(session.drafts) { draft in DraftCard(draft: draft, busy: busy.contains(draft.id)) { approve in decide(draft, approve) } }
                    }
                }

                if let follow = session.briefing?.followUps, session.snoozedTo == nil, !session.callBackFailed, !(follow.emails.isEmpty && follow.events.isEmpty) {
                    section("Next") {
                        ForEach(follow.events) { event in
                            FollowRow(symbol: event.joinUrl == nil ? "calendar" : "video.fill", title: event.title, detail: event.at) {
                                if let join = event.joinUrl.flatMap(URL.init(string:)) {
                                    RowButton(label: "Join", primary: true) { openURL(join) }
                                } else if let open = event.url.flatMap(URL.init(string:)) {
                                    RowButton(label: "Open") { openURL(open) }
                                }
                            }
                        }
                        ForEach(follow.emails) { email in
                            FollowRow(symbol: email.category == "urgent" ? "bolt.fill" : "envelope.fill", title: email.from, detail: email.subject) {
                                if let open = email.url.flatMap(URL.init(string:)) { RowButton(label: "Open") { openURL(open) } }
                                RowButton(label: busy.contains(email.id) ? "…" : "Draft Reply", primary: true) { draft(email) }
                                    .disabled(busy.contains(email.id))
                            }
                        }
                    }
                }

                if let problem {
                    Text(problem).font(Theme.sans(13)).foregroundStyle(Theme.hangUp)
                }

                if let items = session.briefing?.attention, !items.isEmpty, session.snoozedTo == nil, !session.callBackFailed {
                    section("Keep in mind") { AttentionStack(items: items) }
                } else if session.snoozedTo == nil, !session.callBackFailed, session.drafts.isEmpty, session.briefing?.callback == nil {
                    Text("Nothing urgent today. Enjoy your morning.")
                        .font(Theme.sans(17, .medium))
                        .frame(maxWidth: .infinity)
                }
            }
            .padding(.bottom, 12)
        }
        .scrollIndicators(.hidden)
        .transition(.opacity)
    }

    private var headline: String {
        let time = Duration.seconds(session.endedAfter).formatted(.time(pattern: .minuteSecond))
        if session.snoozedTo != nil || session.callBackFailed { return "Call-back requested after \(time)" }
        if session.briefing?.callback != nil { return "\(time) · \(session.label)" }
        return "\(time) · \(session.length.name) briefing"
    }

    private func section(_ title: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Eyebrow(text: title)
            content()
        }
    }

    private func decide(_ draft: Proposal, _ approve: Bool) {
        busy.insert(draft.id)
        Task {
            do { try await session.decide(draft, approve: approve) } catch { problem = error.localizedDescription }
            busy.remove(draft.id)
        }
    }

    private func draft(_ email: Briefing.FollowUps.Email) {
        busy.insert(email.id)
        Task {
            do { try await session.draftReply(to: email) } catch { problem = error.localizedDescription }
            busy.remove(email.id)
        }
    }
}

struct DraftCard: View {
    let draft: Proposal
    let busy: Bool
    let decide: (Bool) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: draft.symbol)
                    .scaledSystemFont(14, .semibold)
                    .foregroundStyle(Theme.live)
                    .frame(minWidth: 30, minHeight: 30)
                    .background(Circle().fill(Theme.live.opacity(0.14)))
                VStack(alignment: .leading, spacing: 4) {
                    Text(draft.summary).font(Theme.sans(15, .semibold)).foregroundStyle(Theme.text)
                    if let body = draft.draft?.body, !body.isEmpty {
                        Text(body).font(Theme.sans(13)).foregroundStyle(Theme.secondary).lineLimit(4)
                    }
                    if let warning = draft.warning {
                        Label(warning, systemImage: "exclamationmark.triangle.fill").font(Theme.sans(12)).foregroundStyle(Theme.attention)
                    }
                }
            }
            HStack(spacing: 8) {
                switch draft.status {
                case "pending":
                    if busy {
                        ProgressView().tint(Theme.text).frame(maxWidth: .infinity, minHeight: 40)
                    } else {
                        RowButton(label: "Discard") { decide(false) }
                        RowButton(label: draft.tool == "send_email" ? "Send" : "Approve", primary: true) { decide(true) }
                    }
                case "running":
                    HStack(spacing: 8) {
                        ProgressView().controlSize(.small).tint(Theme.text)
                        Text("Working on it…").font(Theme.sans(13, .semibold)).foregroundStyle(Theme.secondary)
                    }
                case "approved":
                    if let url = draft.whatsapp {
                        WhatsAppButton(url: url)
                    } else {
                        Label(draft.tool == "send_email" ? "Sending, with a short undo window in Vaani" : "Done", systemImage: "checkmark.circle.fill")
                            .font(Theme.sans(13, .semibold)).foregroundStyle(Theme.answer)
                    }
                case "rejected":
                    Label("Discarded", systemImage: "xmark.circle").font(Theme.sans(13)).foregroundStyle(Theme.tertiary)
                default:
                    Label("Didn't go through. Try it in Vaani.", systemImage: "exclamationmark.circle").font(Theme.sans(13)).foregroundStyle(Theme.hangUp)
                }
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
        }
        .padding(14)
        .cardBackground(cornerRadius: 20)
        .animation(.smooth, value: draft.status)
    }
}

private struct FollowRow<Actions: View>: View {
    let symbol: String
    let title: String
    let detail: String
    @ViewBuilder var actions: Actions

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: symbol)
                .scaledSystemFont(13, .semibold)
                .foregroundStyle(Theme.text)
                .frame(minWidth: 30, minHeight: 30)
                .background(Circle().fill(Theme.raised))
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(Theme.sans(14, .semibold)).foregroundStyle(Theme.text).rowLineLimit()
                Text(detail).font(Theme.sans(13)).foregroundStyle(Theme.secondary).rowLineLimit()
            }
            Spacer(minLength: 4)
            actions
        }
        .padding(12)
        .cardBackground(cornerRadius: 18)
    }
}

struct RowButton: View {
    let label: String
    var primary = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(label)
                .font(Theme.sans(13, .semibold))
                .foregroundStyle(primary ? Theme.ink : Theme.text)
                .padding(.horizontal, 14)
                .frame(minHeight: 36)
                .background(Capsule().fill(primary ? Theme.text : Theme.raised))
                // A 44 pt tap target around the 36 pt capsule.
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .pressable()
    }
}

/// What needs attention, as glass cards with an amber marker.
struct AttentionStack: View {
    let items: [Briefing.Attention]
    @State private var shown = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(spacing: 8) {
            ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                HStack(alignment: .top, spacing: 12) {
                    Image(systemName: item.symbol)
                        .scaledSystemFont(14, .semibold)
                        .foregroundStyle(Theme.attention)
                        .accessibilityHidden(true)
                        .frame(minWidth: 30, minHeight: 30)
                        .background(Circle().fill(Theme.attention.opacity(0.14)))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.title).font(Theme.sans(14, .semibold)).foregroundStyle(Theme.text).rowLineLimit()
                        Text(item.detail).font(Theme.sans(13)).foregroundStyle(Theme.secondary).rowLineLimit(2)
                    }
                    Spacer(minLength: 0)
                }
                .padding(12)
                .cardBackground(cornerRadius: 18)
                .opacity(shown ? 1 : 0)
                // Rising into place, or with Reduce Motion simply fading in.
                .offset(y: shown || reduceMotion ? 0 : 12)
                .animation(.spring(response: 0.5, dampingFraction: 0.8).delay(Double(index) * 0.08), value: shown)
            }
        }
        .onAppear { shown = true }
    }
}

private struct CallButton: View {
    let symbol: String
    let label: String
    let color: Color
    var pulsing = false
    var compact = false
    let action: () -> Void
    @State private var pulse = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @Environment(\.colorScheme) private var scheme

    /// Light that glows on black reads as a stain on white: in Light, option A keeps a faint glow
    /// of the button's colour, option B a plain shadow.
    private var glow: Color { scheme == .dark ? color.opacity(0.45) : LightArt.current == .a ? color.opacity(0.22) : .black.opacity(0.16) }

    var body: some View {
        Button(action: action) {
            VStack(spacing: 10) {
                Image(systemName: symbol)
                    // Call controls keep their size, like the Phone app's (the labels beside them scale).
                    .font(.system(size: compact ? 22 : 28, weight: .semibold))
                    .foregroundStyle(.white)
                    .frame(width: compact ? 64 : 78, height: compact ? 64 : 78)
                    .background(Circle().fill(color))
                    .background(
                        Circle()
                            .fill(color.opacity(0.35))
                            .scaleEffect(pulse ? 1.45 : 1)
                            .opacity(pulse ? 0 : 1)
                    )
                    .shadow(color: glow, radius: scheme == .dark ? 16 : LightArt.current == .a ? 10 : 8, y: scheme == .dark ? 6 : 4)
                if !compact {
                    Text(label).font(Theme.sans(14, .medium)).foregroundStyle(Theme.secondary)
                }
            }
        }
        .pressable()
        .accessibilityLabel(label)
        .onAppear {
            guard pulsing, !reduceMotion else { return }
            withAnimation(.easeOut(duration: 1.3).repeatForever(autoreverses: false)) { pulse = true }
        }
    }
}

struct RoundControl: View {
    var symbol: String?
    var text: String? = nil
    var large = false
    var tint: Color = Theme.text
    /// Lit up (white), like the Phone app's speaker button when it's on.
    var active = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Group {
                if let symbol {
                    // A call control: fixed size, like the Phone app's.
                    Image(systemName: symbol).font(.system(size: large ? 26 : 18, weight: .semibold)).contentTransition(.symbolEffect(.replace))
                } else {
                    Text(text ?? "").font(Theme.sans(15, .semibold)).monospacedDigit()
                }
            }
            .foregroundStyle(active ? Theme.ink : tint)
            .frame(width: large ? 76 : 56, height: large ? 76 : 56)
            .background { if active { Circle().fill(Theme.text) } }
            .glassEffect(active ? .identity : .regular.interactive(), in: .circle)
        }
        .pressable()
    }
}
