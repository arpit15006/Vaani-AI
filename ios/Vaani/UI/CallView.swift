import AVFoundation
import SwiftUI

/// The call: rings (when opened in the app), connects, then Vaani speaks the
/// briefing with live captions, chapters and the orb following her voice.
struct CallView: View {
    let request: CallPresentation

    enum Phase: Equatable { case ringing, connecting, live, ended, failed(String) }

    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var phase: Phase = .connecting
    @State private var player = BriefingPlayer()
    @State private var briefing: Briefing?
    @State private var startedAt: Date?
    @State private var endedAfter: TimeInterval = 0
    @State private var ring: AVAudioPlayer?
    @State private var answeredTick = 0
    @State private var endTick = 0

    var body: some View {
        GeometryReader { geo in
            let h = geo.size.height
            let orb = phase == .live ? (showingAttention ? h * 0.13 : h * 0.19) : h * 0.24
            ZStack {
                Backdrop(glow: phase == .live ? 1.4 : 1)
                VStack(spacing: 0) {
                    top
                    Orb(mode: orbMode, lastWord: player.lastWord, size: orb)
                        .frame(height: orb * 1.55)
                        .padding(.top, h * 0.02)
                    middle
                        .frame(maxHeight: .infinity, alignment: .top)
                        .padding(.top, 8)
                    bottom
                }
                .padding(.horizontal, 22)
                .padding(.bottom, 8)
                .animation(.spring(response: 0.6, dampingFraction: 0.85), value: showingAttention)
            }
        }
        .sensoryFeedback(.success, trigger: answeredTick)
        .sensoryFeedback(.impact(weight: .medium), trigger: endTick)
        .sensoryFeedback(.selection, trigger: player.currentSection)
        .task {
            UIApplication.shared.isIdleTimerDisabled = true
            if request.answered { await connect() } else { startRinging() }
        }
        .onDisappear {
            UIApplication.shared.isIdleTimerDisabled = false
            ring?.stop()
            player.stop()
        }
        .onChange(of: player.state) { _, state in
            if state == .finished, phase == .live { finish() }
        }
    }

    /// While Vaani is on "needs attention", its cards take the space under the orb.
    private var showingAttention: Bool {
        guard phase == .live, let line = player.currentLine, let items = briefing?.attention, !items.isEmpty else { return false }
        return briefing?.spokenSections[safe: line.section]?.id == "attention"
    }

    private var orbMode: Orb.Mode {
        switch phase {
        case .ringing: .ringing
        case .connecting: .connecting
        case .live: player.state == .paused ? .paused : .speaking
        case .ended, .failed: .idle
        }
    }

    // MARK: Top: who's calling

    private var top: some View {
        VStack(spacing: 8) {
            Text(statusLine)
                .font(Theme.sans(14, .medium))
                .foregroundStyle(phase == .live ? Theme.live : Theme.secondary)
                .contentTransition(.opacity)
            Text("Vaani")
                .font(Theme.display(34))
                .foregroundStyle(Theme.text)
            HStack(spacing: 8) {
                Text(request.test ? "Test call · Morning briefing" : "Morning briefing")
                if phase == .live, let startedAt {
                    Text("·")
                    TimelineView(.periodic(from: startedAt, by: 1)) { t in
                        Text(Duration.seconds(t.date.timeIntervalSince(startedAt)).formatted(.time(pattern: .minuteSecond)))
                            .monospacedDigit()
                    }
                }
            }
            .font(Theme.sans(15))
            .foregroundStyle(Theme.secondary)
            if phase == .live, let voice = VoiceCatalog.current {
                Text("\(voice.name) · \(voice.qualityLabel)")
                    .font(Theme.sans(11, .semibold))
                    .foregroundStyle(Theme.tertiary)
                    .padding(.top, 2)
            }
        }
        .padding(.top, 12)
        .animation(.smooth, value: phase)
    }

    private var statusLine: String {
        switch phase {
        case .ringing: "Incoming call"
        case .connecting: "Connecting…"
        case .live: player.state == .paused ? "Paused" : (briefing?.sections[safe: player.currentSection]?.title ?? "")
        case .ended: "Call ended"
        case .failed: "Couldn't connect"
        }
    }

    // MARK: Middle: captions and attention cards

    @ViewBuilder private var middle: some View {
        switch phase {
        case .live:
            VStack(spacing: 16) {
                if showingAttention, let items = briefing?.attention {
                    AttentionStack(items: Array(items.prefix(3)))
                        .transition(.opacity.combined(with: .scale(scale: 0.96, anchor: .top)))
                }
                ZStack(alignment: .top) {
                    Caption(line: player.currentLine?.text ?? "", spoken: player.spokenRange)
                        .id(player.lineIndex)
                        .transition(.opacity.animation(.easeInOut(duration: 0.3)))
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                .clipped()
            }
        case .ended:
            recap
        case .failed(let message):
            VStack(spacing: 14) {
                Text(message)
                    .font(Theme.sans(16))
                    .foregroundStyle(Theme.secondary)
                    .multilineTextAlignment(.center)
                Button("Try again") { Task { await connect() } }
                    .buttonStyle(.glass)
            }
        case .connecting:
            Text(request.test ? "Preparing a fresh briefing…" : "Getting your briefing…")
                .font(Theme.sans(16))
                .foregroundStyle(Theme.tertiary)
        case .ringing:
            EmptyView()
        }
    }

    private var recap: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("\(Duration.seconds(endedAfter).formatted(.time(pattern: .minuteSecond))) · Here's what to keep in mind")
                .font(Theme.sans(14))
                .foregroundStyle(Theme.secondary)
                .frame(maxWidth: .infinity)
            if let items = briefing?.attention, !items.isEmpty {
                AttentionStack(items: items)
            } else {
                Text("Nothing urgent today. Enjoy your morning.")
                    .font(Theme.sans(17, .medium))
                    .frame(maxWidth: .infinity)
            }
        }
        .transition(.opacity)
    }

    // MARK: Bottom: chapters and controls

    @ViewBuilder private var bottom: some View {
        switch phase {
        case .ringing:
            HStack {
                CallButton(symbol: "phone.down.fill", label: "Decline", color: Theme.hangUp) {
                    ring?.stop()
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
        case .live:
            VStack(spacing: 18) {
                chapterBar
                HStack(spacing: 22) {
                    RoundControl(symbol: nil, text: speedLabel) { cycleSpeed() }
                    RoundControl(symbol: player.state == .paused ? "play.fill" : "pause.fill", large: true) { player.togglePause() }
                    RoundControl(symbol: "forward.end.fill") { player.nextSection() }
                }
                CallButton(symbol: "phone.down.fill", label: "End", color: Theme.hangUp, compact: true) { finish() }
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
            CallButton(symbol: "phone.down.fill", label: "Cancel", color: Theme.hangUp, compact: true) { dismiss() }
                .padding(.bottom, 8)
        }
    }

    private var chapterBar: some View {
        let sections = briefing?.spokenSections ?? []
        return ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                Group {
                    HStack(spacing: 6) {
                        ForEach(Array(sections.enumerated()), id: \.offset) { index, section in
                            let current = index == player.currentSection
                            Button {
                                player.jump(toSection: index)
                            } label: {
                                Text(section.title)
                                    .font(Theme.sans(13, current ? .semibold : .regular))
                                    .foregroundStyle(current ? Theme.ink : (index < player.currentSection ? Theme.tertiary : Theme.secondary))
                                    .padding(.horizontal, 14)
                                    .frame(height: 34)
                                    .background(Capsule().fill(current ? Theme.text : Color.white.opacity(0.06)))
                                    .overlay(Capsule().strokeBorder(Theme.hairline, lineWidth: current ? 0 : 0.5))
                            }
                            .id(index)
                        }
                    }
                    .padding(.horizontal, 2)
                }
            }
            .onChange(of: player.currentSection) { _, index in
                withAnimation(.smooth) { proxy.scrollTo(index, anchor: .center) }
            }
        }
        .animation(.spring(response: 0.4, dampingFraction: 0.8), value: player.currentSection)
    }

    private var speedLabel: String {
        let r = player.rate
        return r == 1 ? "1×" : String(format: "%g×", r)
    }

    private func cycleSpeed() {
        let options = [0.9, 1.0, 1.15, 1.3]
        let next = options.first { $0 > player.rate + 0.01 } ?? options[0]
        player.setRate(next)
    }

    // MARK: Flow

    private func startRinging() {
        phase = .ringing
        if let url = Bundle.main.url(forResource: "vaani-ring", withExtension: "caf") {
            try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
            try? AVAudioSession.sharedInstance().setActive(true)
            ring = try? AVAudioPlayer(contentsOf: url)
            ring?.numberOfLoops = 1
            ring?.play()
        }
    }

    private func connect() async {
        withAnimation(.smooth) { phase = .connecting }
        do {
            let b = app.demo ? Briefing.sample : try await app.api.briefing(test: request.test)
            briefing = b
            player.load(b)
            startedAt = .now
            withAnimation(.smooth(duration: 0.6)) { phase = .live }
            player.start()
            if !app.demo { Task { await app.api.markAnswered(b.id) } }
        } catch VaaniAPI.Failure.notPaired {
            app.unpair()
            dismiss()
        } catch {
            withAnimation(.smooth) { phase = .failed(error.localizedDescription) }
        }
    }

    private func finish() {
        endedAfter = startedAt.map { Date().timeIntervalSince($0) } ?? 0
        player.stop()
        endTick += 1
        withAnimation(.smooth(duration: 0.5)) { phase = .ended }
    }
}

/// The sentence being spoken: words already said in white, the rest dimmed.
private struct Caption: View {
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

/// What needs attention, as glass cards with an amber marker.
struct AttentionStack: View {
    let items: [Briefing.Attention]
    @State private var shown = false

    var body: some View {
        VStack(spacing: 8) {
            ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                HStack(alignment: .top, spacing: 12) {
                    Image(systemName: item.symbol)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.attention)
                        .frame(width: 30, height: 30)
                        .background(Circle().fill(Theme.attention.opacity(0.14)))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.title).font(Theme.sans(14, .semibold)).foregroundStyle(Theme.text).lineLimit(1)
                        Text(item.detail).font(Theme.sans(13)).foregroundStyle(Theme.secondary).lineLimit(2)
                    }
                    Spacer(minLength: 0)
                }
                .padding(12)
                .glassEffect(.regular.tint(Theme.surface.opacity(0.5)), in: .rect(cornerRadius: 18))
                .opacity(shown ? 1 : 0)
                .offset(y: shown ? 0 : 12)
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

    var body: some View {
        Button(action: action) {
            VStack(spacing: 10) {
                Image(systemName: symbol)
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
                    .shadow(color: color.opacity(0.45), radius: 16, y: 6)
                if !compact {
                    Text(label).font(Theme.sans(14, .medium)).foregroundStyle(Theme.secondary)
                }
            }
        }
        .pressable()
        .accessibilityLabel(label)
        .onAppear {
            guard pulsing else { return }
            withAnimation(.easeOut(duration: 1.3).repeatForever(autoreverses: false)) { pulse = true }
        }
    }
}

private struct RoundControl: View {
    var symbol: String?
    var text: String? = nil
    var large = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Group {
                if let symbol {
                    Image(systemName: symbol).font(.system(size: large ? 26 : 18, weight: .semibold)).contentTransition(.symbolEffect(.replace))
                } else {
                    Text(text ?? "").font(Theme.sans(15, .semibold)).monospacedDigit()
                }
            }
            .foregroundStyle(Theme.text)
            .frame(width: large ? 76 : 56, height: large ? 76 : 56)
            .glassEffect(.regular.interactive(), in: .circle)
        }
        .pressable()
    }
}
