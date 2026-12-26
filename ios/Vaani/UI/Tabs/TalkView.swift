import AVFoundation
import SwiftUI

/// Talk: Vaani's orb, breathing. Tap it (or "Tap to talk") for a live voice
/// conversation in the app: ask anything, or have her do it; she reads every
/// change back and makes it on your yes. Or "Tap to chat" to type instead.
struct TalkView: View {
    @Environment(AppState.self) private var app
    @Environment(\.colorScheme) private var scheme
    @State private var session: CallSession?
    @State private var chat: ChatSession?
    @State private var chatting = false
    @State private var recordingMeeting = false
    @State private var busy: Set<String> = []
    @State private var problem: String?
    /// How tall the buttons (or the call controls) at the bottom are, to keep the orb clear of them.
    @State private var bottomHeight: CGFloat = 0

    private static let statusHeight: CGFloat = 32

    private var stage: CallSession.Stage? { session?.stage }
    private var player: BriefingPlayer? { session?.player }

    /// A conversation is on (connecting, or talking).
    private var isLive: Bool {
        switch stage {
        case .connecting?, .talking?, .listening?, .thinking?: true
        default: false
        }
    }

    var body: some View {
        NavigationStack {
            GeometryReader { geo in
                let h = geo.size.height
                let orb = orbSize(width: geo.size.width, height: h)
                let box = stage == .ended ? orb * 1.6 : orb * 1.2
                // The orb sits in the middle of the page; it only moves up when what's below needs the room.
                let centred = h / 2 - box / 2 - Self.statusHeight
                let fits = h - Self.statusHeight - box - (bottomHeight + 12) - middleRoom(height: h)
                let lead = max(0, min(centred, fits))
                VStack(spacing: 0) {
                    statusLine
                        .frame(height: Self.statusHeight)
                    Color.clear.frame(height: lead)
                    // Its glow reaches past the edges; the layout only counts the page's width.
                    orbButton(size: orb)
                        .frame(width: max(0, geo.size.width - 40), height: box)
                    middle
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                    bottom
                        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in
                            if bottomHeight == 0 {
                                bottomHeight = height
                            } else {
                                withAnimation(.spring(response: 0.45, dampingFraction: 0.85)) { bottomHeight = height }
                            }
                        }
                        .padding(.bottom, 12)
                }
                .padding(.horizontal, 20)
                .animation(.spring(response: 0.5, dampingFraction: 0.85), value: stage)
                .animation(.spring(response: 0.45, dampingFraction: 0.85), value: session?.pendingConfirm)
                // One screen around the orb; at the accessibility text sizes it scrolls, so no text is capped.
                .scrollsAtAccessibilitySizes()
            }
            .background(Backdrop(glow: isLive ? 1.4 : 1))
            // Immersive: no title, the orb is the page. The tab bar stays.
            .navigationTitle("Talk")
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(isPresented: $chatting) {
                if let chat { ChatView(chat: chat) }
            }
            .navigationDestination(isPresented: $recordingMeeting) { MeetingRecorderView() }
        }
        .task(id: app.pendingCheckin) { askCheckin() }
        #if DEBUG
        // Screenshots: "-demo -tab talk -screen chat" (or "chat-sample", or "talk" to start talking).
        .task {
            guard app.demo else { return }
            let screen = UserDefaults.standard.string(forKey: "screen") ?? ""
            if screen.hasPrefix("chat") { openChat() } else if screen == "talk" { begin() }
        }
        #endif
        .sensoryFeedback(.impact(weight: .light), trigger: stage)
        .onChange(of: isLive) { _, live in
            UIApplication.shared.isIdleTimerDisabled = live
            // Over: a WhatsApp message she prepared opens now, ready to send (not mid-conversation).
            if !live, let link = session?.drafts.first(where: { $0.status == "approved" && $0.whatsapp != nil })?.whatsapp.flatMap(URL.init(string:)) {
                UIApplication.shared.open(link)
            }
        }
        // The morning call (or a replay) takes over the audio: this conversation ends.
        .onChange(of: app.call) { _, call in if call != nil { session?.end() } }
        // A system call ringing in (Call mode) takes the audio too.
        .onChange(of: CallManager.shared.activeCall) { _, call in if call != nil { session?.end() } }
        // Another tab: the microphone doesn't stay open behind a page that doesn't show it.
        .onDisappear { if isLive { session?.end() } }
        .onChange(of: app.isPaired) { _, paired in
            if !paired {
                session?.end()
                session = nil
                chat = nil
            }
        }
    }

    // MARK: Layout

    /// Large and breathing when idle, a little smaller while she talks (room for the captions), small once it's over.
    private func orbSize(width: CGFloat, height: CGFloat) -> CGFloat {
        switch stage {
        case nil, .failed?: min(width * 0.46, height * 0.25)
        case .ended?: height * 0.1
        default: min(width * 0.46, height * 0.22)
        }
    }

    /// The least room the words under the orb need, so they never run into the buttons.
    private func middleRoom(height: CGFloat) -> CGFloat {
        switch stage {
        case nil: 112
        case .connecting?: 32
        case .failed?: Listener.isDenied ? 140 : 72
        case .ended?: height
        default: min(170, height * 0.24)
        }
    }

    // MARK: Top

    private var statusLine: some View {
        Text(statusText)
            .font(Theme.sans(14, .medium))
            .foregroundStyle(statusColor)
            .contentTransition(.opacity)
            .frame(minHeight: 20)
            .accessibilityAddTraits(.updatesFrequently)
    }

    private var statusText: String {
        switch stage {
        case nil: return "Vaani is here"
        case .connecting?: return "Connecting…"
        case .listening?: return session?.muted == true ? "Muted" : "Listening…"
        case .thinking?:
            return session?.workingLabel.map { $0.hasSuffix(".") ? String($0.dropLast()) + "…" : $0 + "…" } ?? "Working on it…"
        case .talking?: return "Vaani"
        case .ended?: return "Conversation ended"
        case .failed?: return "Couldn't start"
        }
    }

    private var statusColor: Color {
        switch stage {
        case .listening?: session?.muted == true ? Theme.hangUp : Theme.answer
        case .talking?, .thinking?: Theme.live
        default: Theme.secondary
        }
    }

    private var orbMode: Orb.Mode {
        switch stage {
        case nil, .ended?, .failed?: return .idle
        case .connecting?: return .connecting
        case .listening?: return session?.muted == true ? .paused : .listening
        case .thinking?: return .thinking
        case .talking?: return player?.state == .paused ? .paused : .speaking
        }
    }

    private func orbButton(size: CGFloat) -> some View {
        Button(action: begin) {
            Orb(mode: orbMode, lastWord: player?.lastWord, level: session?.micLevel ?? 0, size: size)
                .santaHat(size: size)
        }
        .buttonStyle(PressStyle())
        .disabled(isLive)
        .accessibilityLabel("Talk to Vaani")
        .accessibilityHint(isLive ? "" : "Starts a voice conversation")
        .accessibilityHidden(isLive)
    }

    // MARK: Middle: what's said, live

    @ViewBuilder private var middle: some View {
        switch stage {
        case nil:
            idleIntro
        case .connecting?:
            Text("Getting Vaani ready…")
                .font(Theme.sans(16))
                .foregroundStyle(Theme.tertiary)
        case .talking?, .thinking?, .listening?:
            liveCaptions
        case .ended?:
            if let session { recap(session) }
        case .failed(let message)?:
            VStack(spacing: 12) {
                Text(message)
                    .font(Theme.sans(16))
                    .foregroundStyle(Theme.secondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
                if Listener.isDenied {
                    // The permission was turned down: only Settings can turn it back on.
                    Button {
                        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                    } label: {
                        Text("Open Settings").font(Theme.sans(15, .semibold)).frame(minHeight: 44)
                    }
                    .buttonStyle(.glass)
                }
            }
            .padding(.top, 8)
        }
    }

    private var idleIntro: some View {
        VStack(spacing: 8) {
            Text("Talk to Vaani")
                .font(Theme.sans(26, .semibold))
                .tracking(-0.6)
                .foregroundStyle(Theme.text)
                .accessibilityAddTraits(.isHeader)
            Text("Ask anything, or have her do it: “move my 4 PM to 5”. She reads every change back first.")
                .font(Theme.sans(15))
                .foregroundStyle(Theme.secondary)
                .multilineTextAlignment(.center)
                .lineSpacing(2)
                .minimumScaleFactor(0.85)
                .padding(.horizontal, 8)
        }
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder private var liveCaptions: some View {
        let heard = session?.heardNow ?? ""
        VStack(spacing: 14) {
            if let player, player.aside != nil {
                // Her reply, word by word.
                Caption(line: player.caption, spoken: player.spokenRange)
                    .id(player.caption)
                    .transition(.opacity.animation(.easeInOut(duration: 0.25)))
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                    .clipped()
            } else if case .listening? = stage {
                VStack(spacing: 8) {
                    Text(heard.isEmpty ? (session?.muted == true ? "You're muted" : "I'm listening") : "“\(heard)”")
                        .font(Theme.sans(heard.isEmpty ? 24 : 20, .medium))
                        .tracking(-0.4)
                        .foregroundStyle(Theme.text)
                        .multilineTextAlignment(.center)
                        .minimumScaleFactor(0.6)
                        .contentTransition(.opacity)
                    if heard.isEmpty {
                        Text(session?.muted == true ? "Tap the microphone to talk again" : "Ask anything, have her do it, or say “bye”")
                            .font(Theme.sans(15))
                            .foregroundStyle(Theme.tertiary)
                            .multilineTextAlignment(.center)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                .animation(.smooth(duration: 0.2), value: heard)
            } else {
                Spacer(minLength: 0)
            }
            if !heard.isEmpty, player?.aside != nil {
                // You're talking over her.
                Text("“\(heard)”")
                    .font(Theme.sans(15))
                    .foregroundStyle(Theme.answer)
                    .lineLimit(2)
            } else if let said = session?.said, stage != .listening(.anything) {
                SaidBubble(text: said, working: stage == .thinking)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
    }

    private func recap(_ session: CallSession) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text(Duration.seconds(session.endedAfter).formatted(.time(pattern: .minuteSecond)))
                    .font(Theme.sans(14))
                    .foregroundStyle(Theme.secondary)
                    .monospacedDigit()
                    .frame(maxWidth: .infinity)
                    .accessibilityLabel("Lasted \(Duration.seconds(session.endedAfter).formatted(.units(allowed: [.minutes, .seconds], width: .wide)))")
                if !session.drafts.isEmpty {
                    Eyebrow(text: "Changes")
                    ForEach(session.drafts) { draft in
                        DraftCard(draft: draft, busy: busy.contains(draft.id)) { approve in decide(draft, approve, in: session) }
                    }
                    if let problem {
                        Text(problem).font(Theme.sans(13)).foregroundStyle(Theme.hangUp)
                    }
                } else {
                    Text("Tap the orb to talk again.")
                        .font(Theme.sans(15))
                        .foregroundStyle(Theme.tertiary)
                        .frame(maxWidth: .infinity)
                }
            }
            .padding(.vertical, 8)
        }
        .scrollIndicators(.hidden)
    }

    // MARK: Bottom: start, or the controls

    @ViewBuilder private var bottom: some View {
        if isLive {
            VStack(spacing: 16) {
                if let change = session?.pendingConfirm {
                    ConfirmCard(change: change) { yes in session?.answerConfirm(yes) }
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
                controls
            }
        } else {
            VStack(spacing: 12) {
                Button(action: begin) {
                    Label(stage == nil ? "Tap to Talk" : "Talk Again", systemImage: "mic.fill")
                        .font(Theme.sans(17, .semibold))
                        .foregroundStyle(Theme.ink)
                        .frame(maxWidth: .infinity, minHeight: 56)
                }
                .buttonStyle(.glassProminent)
                .tint(Theme.text)
                .accessibilityHint("Starts a voice conversation with Vaani")
                chatRow
                recordRow
            }
        }
    }

    private var recordRow: some View {
        Button {
            if isLive { session?.end() }
            recordingMeeting = true
        } label: {
            HStack(spacing: 12) {
                Image(systemName: "record.circle")
                    .scaledSystemFont(16, .semibold)
                    .foregroundStyle(Theme.hangUp)
                    .frame(minWidth: 34, minHeight: 34)
                    .background(Circle().fill(Theme.raised))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 1) {
                    Text("Record a Meeting").font(Theme.sans(16, .semibold)).foregroundStyle(Theme.text)
                    Text("Notes, decisions and who does what").font(Theme.sans(13)).foregroundStyle(Theme.secondary)
                }
                Spacer()
                Image(systemName: "chevron.forward").foregroundStyle(Theme.tertiary).accessibilityHidden(true)
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 56)
            .contentShape(Rectangle())
            .glassEffect(.regular.interactive(), in: .rect(cornerRadius: 20))
        }
        .pressable()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Record a Meeting")
        .accessibilityHint("Vaani writes the notes when you stop")
        .accessibilityAddTraits(.isButton)
    }

    private var chatRow: some View {
        Button {
            openChat()
        } label: {
            HStack(spacing: 12) {
                Image(systemName: "text.bubble.fill")
                    .scaledSystemFont(16, .semibold)
                    .foregroundStyle(Theme.text)
                    .frame(minWidth: 34, minHeight: 34)
                    .background(Circle().fill(Theme.raised))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 1) {
                    Text("Tap to Chat").font(Theme.sans(16, .semibold)).foregroundStyle(Theme.text)
                    Text("Type to Vaani instead").font(Theme.sans(13)).foregroundStyle(Theme.secondary)
                }
                Spacer()
                Image(systemName: "chevron.forward").foregroundStyle(Theme.tertiary).accessibilityHidden(true)
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 56)
            .contentShape(Rectangle())
            .glassEffect(.regular.interactive(), in: .rect(cornerRadius: 20))
        }
        .pressable()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Tap to Chat")
        .accessibilityHint("Opens a chat with Vaani")
        .accessibilityAddTraits(.isButton)
    }

    private var controls: some View {
        let muted = session?.muted == true
        let on = session?.onSpeaker == true
        let headset = session?.onHeadset == true
        return HStack(alignment: .top, spacing: 36) {
            control(headset ? "Headphones" : "Speaker") {
                RoundControl(symbol: headset ? "headphones" : on ? "speaker.wave.3.fill" : "speaker.fill", active: on && !headset) { session?.toggleSpeaker() }
                    .disabled(headset)
                    .accessibilityLabel(headset ? "Playing on headphones" : on ? "Speaker on" : "Speaker off")
            }
            control("End") {
                Button {
                    session?.end()
                } label: {
                    Image(systemName: "xmark")
                        // A call control: fixed size, like the Phone app's.
                        .font(.system(size: 22, weight: .bold))
                        .foregroundStyle(Theme.onAccent)
                        .frame(width: 64, height: 64)
                        .background(Circle().fill(Theme.hangUp))
                        // A glow on black; fainter on white, where it would read as a stain.
                        .shadow(color: Theme.hangUp.opacity(scheme == .dark ? 0.4 : 0.2), radius: scheme == .dark ? 14 : 8, y: scheme == .dark ? 6 : 4)
                }
                .pressable()
                .accessibilityLabel("End conversation")
            }
            control(muted ? "Unmute" : "Mute") {
                RoundControl(symbol: muted ? "mic.slash.fill" : "mic.fill", tint: muted ? Theme.hangUp : Theme.answer, active: muted) { session?.toggleMute() }
                    .disabled(session?.live == nil)
                    .accessibilityLabel(muted ? "Unmute" : "Mute")
            }
        }
        .sensoryFeedback(.selection, trigger: muted)
        .sensoryFeedback(.selection, trigger: on)
    }

    private func control(_ label: String, @ViewBuilder _ content: () -> some View) -> some View {
        VStack(spacing: 6) {
            content()
                .frame(height: 64)
            Text(label)
                .font(Theme.sans(11, .medium))
                .foregroundStyle(Theme.tertiary)
                .accessibilityHidden(true)
        }
    }

    // MARK: Flow

    private func begin() {
        guard !isLive, app.call == nil, CallManager.shared.activeCall == nil else { return }
        problem = nil
        busy = []
        let s = CallSession.talk(api: app.isPaired && !app.demo ? app.api : nil, demo: app.demo, ownerName: app.ownerName)
        session = s
        Task {
            await s.connect()
            s.start()
        }
    }

    private func openChat() {
        // One conversation at a time: the voice one ends when you switch to typing.
        if isLive { session?.end() }
        if chat == nil { chat = ChatSession(api: app.isPaired && !app.demo ? app.api : nil, demo: app.demo) }
        chatting = true
    }

    /// A tapped "How did it go?": the chat opens with her question asked, for you to answer.
    private func askCheckin() {
        guard let question = app.pendingCheckin else { return }
        app.pendingCheckin = nil
        openChat()
        chat?.ask(question)
    }

    private func decide(_ draft: Proposal, _ approve: Bool, in session: CallSession) {
        busy.insert(draft.id)
        Task {
            do { try await session.decide(draft, approve: approve) } catch { problem = error.localizedDescription }
            busy.remove(draft.id)
        }
    }
}

/// Records a meeting in the room in two-minute pieces (each a complete m4a file), sending each to be
/// transcribed as it's done; at the end Vaani writes the notes. Keeps recording with the screen locked.
@MainActor
@Observable
final class MeetingRecorder {
    enum Phase: Equatable { case idle, recording, writing, done, failed(String) }

    private(set) var phase: Phase = .idle
    private(set) var started: Date?
    private(set) var sent = 0
    private(set) var result: MeetingRecording?
    private(set) var problem: String?

    private var recorder: AVAudioRecorder?
    private var recordingID: String?
    private var n = 0
    private var cut: Task<Void, Never>?
    private var uploads: [Task<Void, Never>] = []
    private let api: VaaniAPI
    private static let pieceSeconds: TimeInterval = 120
    private static let maxPieces = 45

    init(api: VaaniAPI) { self.api = api }

    func start(title: String) async {
        problem = nil
        guard await AVAudioApplication.requestRecordPermission() else {
            phase = .failed("Vaani needs the microphone to record. Allow it in Settings › Vaani.")
            return
        }
        do {
            let s = AVAudioSession.sharedInstance()
            try s.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothHFP])
            try s.setActive(true)
            let rec = try await api.startRecording(title: title)
            recordingID = rec.id
            n = 0
            sent = 0
            started = .now
            phase = .recording
            try beginPiece()
        } catch {
            phase = .failed(error.localizedDescription)
        }
    }

    private func pieceURL(_ n: Int) -> URL { URL.temporaryDirectory.appending(path: "vaani-piece-\(n).m4a") }

    private func beginPiece() throws {
        let settings: [String: Any] = [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 16_000, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 32_000]
        let r = try AVAudioRecorder(url: pieceURL(n), settings: settings)
        r.record()
        recorder = r
        cut?.cancel()
        cut = Task { [weak self] in
            try? await Task.sleep(for: .seconds(Self.pieceSeconds))
            guard !Task.isCancelled else { return }
            self?.nextPiece()
        }
    }

    /// The piece so far goes off to be transcribed; the next one starts at once.
    private func nextPiece() {
        guard phase == .recording else { return }
        sendCurrent()
        if n >= Self.maxPieces {
            Task { await stop() }
            return
        }
        do { try beginPiece() } catch { problem = "Recording stopped: \(error.localizedDescription)" }
    }

    private func sendCurrent() {
        guard let r = recorder, let id = recordingID else { return }
        r.stop()
        recorder = nil
        let piece = n
        n += 1
        let url = pieceURL(piece)
        let api = self.api
        uploads.append(Task { [weak self] in
            guard let data = try? Data(contentsOf: url) else { return }
            for attempt in 0..<3 {
                do {
                    try await api.uploadPiece(recording: id, n: piece, audio: data)
                    self?.sent += 1
                    try? FileManager.default.removeItem(at: url)
                    return
                } catch {
                    try? await Task.sleep(for: .seconds(Double(2 * (attempt + 1))))
                }
            }
            self?.problem = "A piece couldn't be sent; the notes may miss a bit."
        })
    }

    func stop() async {
        guard phase == .recording, let id = recordingID else { return }
        cut?.cancel()
        sendCurrent()
        phase = .writing
        for u in uploads { await u.value }
        uploads = []
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        do {
            _ = try await api.finishRecording(id)
            for _ in 0..<40 {
                try await Task.sleep(for: .seconds(3))
                let r = try await api.recording(id)
                if r.status == "done" {
                    result = r
                    phase = .done
                    return
                }
                if r.status == "failed" {
                    phase = .failed(r.error ?? "The notes couldn't be written.")
                    return
                }
            }
            phase = .failed("The notes are taking long; they'll be in your notes when ready.")
        } catch {
            phase = .failed(error.localizedDescription)
        }
    }
}

/// The screen: name it, record, stop, and read the notes.
struct MeetingRecorderView: View {
    @Environment(AppState.self) private var app
    @State private var recorder: MeetingRecorder?
    @State private var title = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                switch recorder?.phase ?? .idle {
                case .idle, .failed:
                    TextField("Meeting name (optional)", text: $title)
                        .font(Theme.sans(17))
                        .padding(14)
                        .background(RoundedRectangle(cornerRadius: 16).fill(Theme.raised))
                    Button {
                        let r = MeetingRecorder(api: app.api)
                        recorder = r
                        Task { await r.start(title: title) }
                    } label: {
                        Label("Start Recording", systemImage: "record.circle")
                            .font(Theme.sans(17, .semibold))
                            .foregroundStyle(Theme.onAccent)
                            .frame(maxWidth: .infinity, minHeight: 54)
                            .background(Capsule().fill(Theme.hangUp))
                    }
                    .pressable()
                    if case .failed(let why) = recorder?.phase { Label(why, systemImage: "exclamationmark.triangle.fill").font(Theme.sans(14)).foregroundStyle(Theme.attention) }
                    Text("Vaani records in the room (keep the phone near), then writes a summary, the decisions, and who does what. Action items go into your promises; ask \u{201C}what did we decide?\u{201D} later.")
                        .font(Theme.sans(14))
                        .foregroundStyle(Theme.secondary)
                case .recording:
                    TimelineView(.periodic(from: .now, by: 1)) { ctx in
                        let secs = Int(ctx.date.timeIntervalSince(recorder?.started ?? ctx.date))
                        Text(String(format: "%d:%02d", secs / 60, secs % 60))
                            .font(.system(size: 56, weight: .light, design: .rounded))
                            .monospacedDigit()
                            .foregroundStyle(Theme.text)
                            .frame(maxWidth: .infinity)
                            .accessibilityLabel("Recording, \(secs / 60) minutes \(secs % 60) seconds")
                    }
                    Text("\(recorder?.sent ?? 0) piece\(recorder?.sent == 1 ? "" : "s") sent").font(Theme.sans(14)).foregroundStyle(Theme.secondary).frame(maxWidth: .infinity)
                    Button {
                        Task { await recorder?.stop() }
                    } label: {
                        Label("Stop and Write Notes", systemImage: "stop.fill")
                            .font(Theme.sans(17, .semibold))
                            .foregroundStyle(Theme.ink)
                            .frame(maxWidth: .infinity, minHeight: 54)
                            .background(Capsule().fill(Theme.text))
                    }
                    .pressable()
                case .writing:
                    HStack(spacing: 10) {
                        ProgressView()
                        Text("Writing the notes…").font(Theme.sans(16)).foregroundStyle(Theme.secondary)
                    }
                case .done:
                    if let r = recorder?.result {
                        Text(r.title).font(Theme.sans(22, .semibold)).foregroundStyle(Theme.text)
                        if let summary = r.summary { Text(summary).font(Theme.sans(16)).foregroundStyle(Theme.text) }
                        if !r.decisions.isEmpty {
                            Eyebrow(text: "Decided")
                            ForEach(r.decisions, id: \.self) { Text("• \($0)").font(Theme.sans(15)).foregroundStyle(Theme.text) }
                        }
                        if !r.actions.isEmpty {
                            Eyebrow(text: "Who does what")
                            ForEach(Array(r.actions.enumerated()), id: \.offset) { _, a in
                                Text("• \(a.who == "me" ? "You" : (a.person ?? "Someone")): \(a.what)\(a.when.map { " (\($0))" } ?? "")").font(Theme.sans(15)).foregroundStyle(Theme.text)
                            }
                            Text("Added to your promises.").font(Theme.sans(13)).foregroundStyle(Theme.secondary)
                        }
                    }
                }
                if let problem = recorder?.problem { Label(problem, systemImage: "exclamationmark.triangle").font(Theme.sans(13)).foregroundStyle(Theme.attention) }
            }
            .padding(20)
        }
        .background(Backdrop())
        .navigationTitle("Record a Meeting")
        .navigationBarTitleDisplayMode(.inline)
        // Leaving mid-recording keeps nothing half-done: it stops and writes the notes.
        .onDisappear { if recorder?.phase == .recording { Task { await recorder?.stop() } } }
    }
}
