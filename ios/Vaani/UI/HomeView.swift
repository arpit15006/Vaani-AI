import AlarmKit
import SwiftUI

struct HomeView: View {
    @Environment(AppState.self) private var app
    @State private var editingTime = false
    @State private var choosingVoice = false
    @State private var testing = false
    @State private var testMessage: String?
    @State private var appeared = false
    @State private var tick = 0
    /// Moves on every half minute, so the smart-wake card goes once its time is too close.
    @State private var clock = Date.now
    /// The chosen voice, observed so the card updates the moment it changes.
    @AppStorage("vaani.voice") private var voiceID: String?
    /// Bumped when the app comes back, so newly downloaded voices appear.
    @State private var voicesSeen = 0
    @Environment(\.scenePhase) private var phase
    @Namespace private var glass

    private var settings: CallSettings { app.settings }

    var body: some View {
        ZStack {
            Backdrop()
            ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    header
                    greeting
                        .padding(.bottom, 4)
                    if app.usesSampleData { sampleData }
                    if let plan = app.suggestion(at: clock), settings.enabled {
                        SmartWakeCard(plan: plan)
                            .transition(.opacity.combined(with: .scale(scale: 0.97)))
                    }
                    nextCall
                    days
                    if settings.enabled && app.scheduler.authorization != .authorized { permission } // the alarm, or the call's backup alarm
                    BriefingCard().id("briefing")
                    RingCard()
                    voice
                    HistoryCard().id("history")
                    if !app.demo { CallsCard().id("calls") }
                    tryIt
                    if let message = app.syncMessage { banner(message) }
                    footer
                }
                .padding(.horizontal, 20)
                .padding(.top, 8)
                .padding(.bottom, 48)
                .opacity(appeared ? 1 : 0)
                .offset(y: appeared ? 0 : 20)
                .animation(.spring(response: 0.5, dampingFraction: 0.85), value: app.suggestion(at: clock))
            }
            .refreshable { await app.refresh() }
            #if DEBUG
            // Screenshots: "-scrollTo briefing".
            .task {
                if app.demo, let id = UserDefaults.standard.string(forKey: "scrollTo") {
                    try? await Task.sleep(for: .milliseconds(900))
                    proxy.scrollTo(id, anchor: .top)
                }
            }
            #endif
            }
        }
        .sensoryFeedback(.selection, trigger: tick)
        .sheet(isPresented: $editingTime) {
            TimeSheet(initial: settings) { new in
                Task { await app.update(new) }
            }
            .presentationDetents([.height(520), .large])
            .presentationBackground(.ultraThinMaterial)
            .presentationCornerRadius(32)
        }
        .sheet(isPresented: $choosingVoice) {
            VoicePickerView()
                .presentationDetents([.medium, .large])
                .presentationBackground(.ultraThinMaterial)
                .presentationCornerRadius(32)
        }
        .onAppear { withAnimation(.smooth(duration: 0.8)) { appeared = true } }
        .task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(30))
                clock = .now
            }
        }
        .onChange(of: phase) { _, now in if now == .active { voicesSeen += 1 } }
    }

    // MARK: Header

    private var header: some View {
        HStack {
            Wordmark(size: 18)
            Spacer()
            Menu {
                Section(app.ownerName.isEmpty ? "Paired" : app.ownerName) {
                    Label(app.mode == "google" ? "Google account" : "Demo workspace", systemImage: app.mode == "google" ? "person.crop.circle.badge.checkmark" : "sparkles")
                }
                Button(role: .destructive) {
                    app.unpair()
                } label: {
                    Label("Unpair this iPhone", systemImage: "iphone.slash")
                }
            } label: {
                Image(systemName: "person.crop.circle")
                    .font(.system(size: 20, weight: .regular))
                    .foregroundStyle(Theme.text)
                    .frame(width: 44, height: 44)
                    .glassEffect(.regular.interactive(), in: .circle)
            }
            .accessibilityLabel("Account")
        }
    }

    private var greeting: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(greetingText)
                .font(Theme.sans(30, .semibold))
                .tracking(-0.8)
                .foregroundStyle(Theme.text)
            Text(Date.now.formatted(.dateTime.weekday(.wide).day().month(.wide)))
                .font(Theme.sans(15))
                .foregroundStyle(Theme.secondary)
        }
    }

    private var greetingText: String {
        let h = Calendar.current.component(.hour, from: .now)
        let part = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"
        return app.firstName.isEmpty ? part : "\(part), \(app.firstName)"
    }

    // MARK: Real or sample data

    /// Paired with a session that has no Google account: say so, and how to hear your real day.
    private var sampleData: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Theme.attention)
                Text("SAMPLE DATA").font(Theme.sans(11, .semibold)).tracking(1.4).foregroundStyle(Theme.attention)
            }
            Text("Your calls are reading Vaani's demo calendar and inbox")
                .font(Theme.sans(17, .semibold))
                .foregroundStyle(Theme.text)
            Text("This iPhone is paired with a Vaani session that isn't connected to Google. Open Vaani on the web in the same browser, tap Connect Google, then pull down here. From then on every call uses your real calendar and Gmail.")
                .font(Theme.sans(14))
                .foregroundStyle(Theme.secondary)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 8) {
                Button {
                    UIApplication.shared.open(app.server)
                } label: {
                    Text("Open Vaani on the web").font(Theme.sans(15, .semibold)).foregroundStyle(Theme.ink).frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.glassProminent)
                .tint(Theme.text)
                Button("Check again") { Task { await app.refresh() } }
                    .font(Theme.sans(15, .medium))
                    .frame(minHeight: 44)
                    .buttonStyle(.glass)
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .glassEffect(.regular.tint(Theme.attention.opacity(0.07)), in: .rect(cornerRadius: 28))
        .overlay(RoundedRectangle(cornerRadius: 28).strokeBorder(Theme.attention.opacity(0.25), lineWidth: 0.6))
    }

    // MARK: The next call

    private var nextCall: some View {
        Card(padding: 24) {
            VStack(alignment: .leading, spacing: 18) {
                HStack {
                    Eyebrow(text: "Morning call")
                    Spacer()
                    Toggle("Morning call", isOn: Binding(get: { settings.enabled }, set: { on in
                        tick += 1
                        var s = settings
                        s.enabled = on
                        Task { await app.update(s) }
                    }))
                    .labelsHidden()
                    .tint(Theme.answer)
                }
                Button {
                    editingTime = true
                } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(displayTime)
                            .font(.custom("Geist", size: 84).weight(.thin))
                            .tracking(-4)
                            .monospacedDigit()
                            .contentTransition(.numericText())
                        Text(ampm)
                            .font(Theme.sans(22, .medium))
                            .foregroundStyle(Theme.secondary)
                        Spacer()
                        Image(systemName: "chevron.right")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(Theme.tertiary)
                    }
                    .foregroundStyle(settings.enabled ? Theme.text : Theme.tertiary)
                    .animation(.smooth, value: settings.time)
                }
                .pressable()
                .accessibilityLabel("Call time \(displayTime) \(ampm). Change")

                if !scheduleNotes.isEmpty { scheduleChips }

                ringStyle

                HStack(spacing: 8) {
                    Circle()
                        .fill(settings.enabled ? Theme.answer : Theme.tertiary)
                        .frame(width: 7, height: 7)
                        .shadow(color: settings.enabled ? Theme.answer : .clear, radius: 4)
                    Text(statusText)
                        .font(Theme.sans(14))
                        .foregroundStyle(Theme.secondary)
                        .contentTransition(.opacity)
                }
            }
        }
    }

    /// Call: the real call screen (Apple push). Alarm: rings on Silent and through Focus.
    private var ringStyle: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                ForEach([("call", "Call", "phone.fill"), ("alarm", "Alarm", "alarm.fill")], id: \.0) { value, label, symbol in
                    let on = settings.ringStyle == value
                    let unavailable = value == "call" && !CallManager.shared.canRingAsCall && !app.demo
                    Button {
                        guard !on else { return }
                        var s = settings
                        s.ring = value
                        tick += 1
                        Task { await app.update(s) }
                    } label: {
                        Label(label, systemImage: symbol)
                            .font(Theme.sans(14, on ? .semibold : .regular))
                            .foregroundStyle(on ? Theme.ink : Theme.secondary)
                            .frame(maxWidth: .infinity, minHeight: 38)
                            .background(Capsule().fill(on ? Theme.text : Theme.raised))
                    }
                    .pressable()
                    .disabled(unavailable)
                    .opacity(unavailable ? 0.45 : 1)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            Text(!CallManager.shared.canRingAsCall && !app.demo
                ? "Call mode rings like a WhatsApp call. It needs an active Apple Developer membership, so Vaani rings as an alarm for now."
                : settings.ringStyle == "call"
                ? "Rings like a WhatsApp call. If Silent or Focus hides it, a backup alarm rings 3 minutes later."
                : "Rings like an alarm, even on Silent and through Focus.")
                .font(Theme.sans(13))
                .foregroundStyle(Theme.tertiary)
                .contentTransition(.opacity)
                .animation(.smooth, value: settings.ringStyle)
        }
    }

    /// The next call's time (it may be a per-day or one-off time), or the usual one.
    private var shownTime: (hour: Int, minute: Int) {
        if settings.enabled, let next = nextDate {
            let c = Calendar.current.dateComponents([.hour, .minute], from: next)
            return (c.hour ?? settings.hour, c.minute ?? settings.minute)
        }
        return (settings.hour, settings.minute)
    }

    private var displayTime: String {
        let h = shownTime.hour % 12 == 0 ? 12 : shownTime.hour % 12
        return String(format: "%d:%02d", h, shownTime.minute)
    }

    private var ampm: String { shownTime.hour < 12 ? "AM" : "PM" }

    /// Per-day times and one-off dates, as small chips under the time.
    private var scheduleNotes: [(id: String, text: String, date: String?)] {
        var out: [(String, String, String?)] = []
        let names = Calendar.current.shortWeekdaySymbols
        if settings.hasPerDay {
            let usual = Self.spoken(settings.time)
            out.append(("usual", "Usually \(usual)", nil))
            for (day, time) in (settings.perDay ?? [:]).sorted(by: { $0.key < $1.key }) {
                if let d = Int(day), settings.days.contains(d) { out.append(("d\(day)", "\(names[d]) \(Self.spoken(time))", nil)) }
            }
        }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        for (date, time) in (settings.overrides ?? [:]).sorted(by: { $0.key < $1.key }) {
            guard let day = f.date(from: date) else { continue }
            let when = Calendar.current.isDateInToday(day) ? "Today" : Calendar.current.isDateInTomorrow(day) ? "Tomorrow" : day.formatted(.dateTime.weekday(.abbreviated).day())
            out.append(("o\(date)", "\(when) only \(Self.spoken(time))", date))
        }
        return out
    }

    private var scheduleChips: some View {
        FlowLayout(spacing: 6, centered: false) {
            ForEach(scheduleNotes, id: \.id) { note in
                HStack(spacing: 6) {
                    if note.date != nil { Image(systemName: "sparkles").font(.system(size: 10, weight: .semibold)).foregroundStyle(Theme.live) }
                    Text(note.text).font(Theme.sans(13, .medium)).foregroundStyle(Theme.secondary)
                    if let date = note.date {
                        Button {
                            tick += 1
                            Task { await app.removeOverride(date) }
                        } label: {
                            Image(systemName: "xmark").font(.system(size: 10, weight: .bold)).foregroundStyle(Theme.tertiary)
                        }
                        .accessibilityLabel("Remove \(note.text)")
                    }
                }
                .padding(.horizontal, 10)
                .frame(height: 28)
                .background(Capsule().fill(Theme.raised))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// "06:00" -> "6 AM", "08:30" -> "8:30 AM".
    static func spoken(_ hhmm: String) -> String {
        let h = Int(hhmm.prefix(2)) ?? 0, m = Int(hhmm.suffix(2)) ?? 0
        let h12 = h % 12 == 0 ? 12 : h % 12
        return m == 0 ? "\(h12) \(h < 12 ? "AM" : "PM")" : String(format: "%d:%02d %@", h12, m, h < 12 ? "AM" : "PM")
    }

    private var statusText: String {
        guard settings.enabled else { return "Off. Turn it on to be called." }
        let days = Self.describe(settings.days)
        guard let next = nextDate else { return days }
        let when = Calendar.current.isDateInTomorrow(next) ? "Tomorrow" : Calendar.current.isDateInToday(next) ? "Today" : next.formatted(.dateTime.weekday(.wide))
        return "\(when) · \(days) · \(settings.ringStyle == "call" ? "as a call" : "rings on Silent")"
    }

    private var nextDate: Date? { settings.nextRing() }

    static func describe(_ days: [Int]) -> String {
        let set = Set(days)
        if set.count == 7 { return "Every day" }
        if set == [1, 2, 3, 4, 5] { return "Weekdays" }
        if set == [0, 6] { return "Weekends" }
        if set == [1, 2, 3, 4, 5, 6] { return "Mon to Sat" }
        let names = Calendar.current.shortWeekdaySymbols
        return days.sorted().map { names[$0] }.joined(separator: ", ")
    }

    // MARK: Days

    private var days: some View {
        let letters = Calendar.current.veryShortWeekdaySymbols
        return GlassEffectContainer(spacing: 8) {
            HStack(spacing: 8) {
                ForEach(0..<7, id: \.self) { d in
                    let on = settings.days.contains(d)
                    Button {
                        var s = settings
                        if on { if s.days.count > 1 { s.days.removeAll { $0 == d } } } else { s.days = (s.days + [d]).sorted() }
                        tick += 1
                        Task { await app.update(s) }
                    } label: {
                        Text(letters[d])
                            .font(Theme.sans(15, on ? .semibold : .regular))
                            .foregroundStyle(on ? Theme.ink : Theme.secondary)
                            .frame(maxWidth: .infinity, minHeight: 46)
                            .background { if on { Capsule().fill(Theme.text).matchedGeometryEffect(id: "day\(d)", in: glass) } }
                            .glassEffect(on ? .identity : .regular.interactive(), in: .capsule)
                    }
                    .pressable()
                    .accessibilityLabel(Calendar.current.weekdaySymbols[d])
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
        }
        .animation(.spring(response: 0.35, dampingFraction: 0.75), value: settings.days)
    }

    private var permission: some View {
        Card {
            HStack(spacing: 14) {
                Image(systemName: "alarm.waves.left.and.right")
                    .font(.system(size: 22))
                    .foregroundStyle(Theme.attention)
                let denied = app.scheduler.authorization == .denied
                VStack(alignment: .leading, spacing: 4) {
                    Text("Let Vaani ring")
                        .font(Theme.sans(16, .semibold))
                    Text(denied ? "Alarms are off for Vaani. Turn them on in Settings so the call rings on Silent." : "Allow alarms so the morning call rings on Silent and through Focus.")
                        .font(Theme.sans(14))
                        .foregroundStyle(Theme.secondary)
                }
                Spacer()
                Button(denied ? "Settings" : "Allow") {
                    if denied {
                        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                    } else {
                        Task { await app.allowRinging() }
                    }
                }
                .buttonStyle(.glass)
            }
        }
    }

    // MARK: Voice

    private var voice: some View {
        let _ = (voiceID, voicesSeen) // re-read when either changes
        let current = VoiceCatalog.current
        let realistic = VoiceCatalog.realisticName
        return Card {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Eyebrow(text: "Voice")
                    Spacer()
                    if realistic != nil {
                        Label("Realistic", systemImage: "waveform")
                            .font(Theme.sans(11, .semibold))
                            .foregroundStyle(Theme.ink)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(Capsule().fill(Theme.live))
                    } else if let current {
                        Text(current.qualityLabel)
                            .font(Theme.sans(11, .semibold))
                            .foregroundStyle(current.quality == 3 ? Theme.ink : Theme.text)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(Capsule().fill(current.quality == 3 ? Theme.text : Theme.raised))
                    }
                }
                Button {
                    choosingVoice = true
                } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(realistic ?? current?.name ?? "System voice")
                                .font(Theme.sans(20, .semibold))
                                .foregroundStyle(Theme.text)
                            Text(realistic != nil ? "Voice by ElevenLabs · falls back to \(current?.name ?? "the iPhone voice")" : current.map { "English · \($0.region)" } ?? "English")
                                .font(Theme.sans(14))
                                .foregroundStyle(Theme.secondary)
                        }
                        Spacer()
                        Image(systemName: "chevron.right")
                            .foregroundStyle(Theme.tertiary)
                    }
                }
                .pressable()
                SpeedPicker()
                if !VoiceCatalog.hasPremium && realistic == nil {
                    Text("For the most natural voice, download a Premium one: Settings › Accessibility › Spoken Content › Voices › English.")
                        .font(Theme.sans(13))
                        .foregroundStyle(Theme.tertiary)
                }
            }
        }
    }

    // MARK: Try it

    private var tryIt: some View {
        VStack(spacing: 12) {
            Button {
                Task {
                    testing = true
                    do {
                        testMessage = try await app.testCall()
                    } catch {
                        testMessage = error.localizedDescription
                    }
                    testing = false
                }
            } label: {
                HStack(spacing: 10) {
                    if testing { ProgressView().tint(Theme.ink) } else { Image(systemName: "phone.arrow.down.left.fill") }
                    Text("Test call").font(Theme.sans(17, .semibold))
                }
                .foregroundStyle(Theme.ink)
                .frame(maxWidth: .infinity, minHeight: 56)
            }
            .buttonStyle(.glassProminent)
            .tint(Theme.text)

            Button {
                app.startCall(test: false)
            } label: {
                Label("Hear today's briefing now", systemImage: "play.fill")
                    .font(Theme.sans(16, .medium))
                    .frame(maxWidth: .infinity, minHeight: 52)
            }
            .buttonStyle(.glass)

            if let testMessage {
                Text(testMessage)
                    .font(Theme.sans(14))
                    .foregroundStyle(Theme.secondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
                    .transition(.opacity)
            }
        }
        .animation(.smooth, value: testMessage)
    }

    private func banner(_ message: String) -> some View {
        Text(message)
            .font(Theme.sans(14))
            .foregroundStyle(Theme.secondary)
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .glassEffect(.regular, in: .rect(cornerRadius: 18))
    }

    private var footer: some View {
        Text(settings.ringStyle == "call" ? "Vaani calls you like any caller. Answer and she starts talking." : "Rings like an alarm, on Silent and through Focus. Tap Answer and Vaani starts talking.")
            .font(Theme.sans(12))
            .foregroundStyle(Theme.tertiary)
            .frame(maxWidth: .infinity)
            .multilineTextAlignment(.center)
            .padding(.top, 8)
    }
}

/// How fast Vaani talks.
struct SpeedPicker: View {
    @AppStorage("vaani.rate") private var rate = 1.0
    private let options: [(Double, String)] = [(0.9, "0.9×"), (1.0, "1×"), (1.15, "1.15×"), (1.3, "1.3×")]

    var body: some View {
        HStack(spacing: 6) {
            ForEach(options, id: \.0) { value, label in
                let on = abs(rate - value) < 0.01
                Button {
                    withAnimation(.snappy) { rate = value }
                } label: {
                    Text(label)
                        .font(Theme.sans(14, on ? .semibold : .regular))
                        .foregroundStyle(on ? Theme.ink : Theme.secondary)
                        .frame(maxWidth: .infinity, minHeight: 38)
                        .background(Capsule().fill(on ? Theme.text : Theme.raised))
                }
                .pressable()
            }
        }
        .sensoryFeedback(.selection, trigger: rate)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Speaking speed")
    }
}

/// Pick the time and the days, and optionally a different time on some days.
struct TimeSheet: View {
    let initial: CallSettings
    var onSave: (CallSettings) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var date: Date = .now
    @State private var days: [Int] = []
    @State private var perDayOn = false
    @State private var perDay: [Int: Date] = [:]

    var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                Capsule().fill(.white.opacity(0.25)).frame(width: 40, height: 5).padding(.top, 10)
                Text(perDayOn ? "Usually call me at" : "Call me at")
                    .font(Theme.sans(22, .semibold))
                    .contentTransition(.opacity)
                DatePicker("Time", selection: $date, displayedComponents: .hourAndMinute)
                    .datePickerStyle(.wheel)
                    .labelsHidden()
                    .frame(height: 180)
                HStack(spacing: 8) {
                    ForEach(["Weekdays": [1, 2, 3, 4, 5], "Every day": Array(0...6), "Weekends": [0, 6]].sorted { $0.value.count > $1.value.count }, id: \.key) { name, preset in
                        Button(name) { withAnimation(.snappy) { days = preset } }
                            .font(Theme.sans(14, days == preset ? .semibold : .regular))
                            .foregroundStyle(days == preset ? Theme.ink : Theme.text)
                            .padding(.horizontal, 14)
                            .frame(height: 36)
                            .background(Capsule().fill(days == preset ? Theme.text : Theme.raised))
                    }
                }

                VStack(spacing: 0) {
                    Toggle(isOn: $perDayOn.animation(.smooth)) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Different time on some days").font(Theme.sans(16, .semibold))
                            Text("Like 6 AM on weekdays and 8:30 on weekends.").font(Theme.sans(13)).foregroundStyle(Theme.secondary)
                        }
                    }
                    .tint(Theme.answer)
                    .padding(.vertical, 6)
                    if perDayOn {
                        ForEach(Array(0...6), id: \.self) { d in
                            let on = days.contains(d)
                            Divider().overlay(Theme.hairline)
                            HStack {
                                Button {
                                    withAnimation(.snappy) {
                                        if on { if days.count > 1 { days.removeAll { $0 == d } } } else { days = (days + [d]).sorted() }
                                    }
                                } label: {
                                    HStack(spacing: 10) {
                                        Image(systemName: on ? "checkmark.circle.fill" : "circle")
                                            .foregroundStyle(on ? Theme.answer : Theme.tertiary)
                                        Text(Calendar.current.weekdaySymbols[d])
                                            .font(Theme.sans(16, on ? .medium : .regular))
                                            .foregroundStyle(on ? Theme.text : Theme.tertiary)
                                    }
                                }
                                Spacer()
                                if on {
                                    DatePicker(Calendar.current.weekdaySymbols[d], selection: Binding(get: { perDay[d] ?? date }, set: { perDay[d] = $0 }), displayedComponents: .hourAndMinute)
                                        .labelsHidden()
                                        .tint(perDay[d] != nil && Self.hhmm(perDay[d]!) != Self.hhmm(date) ? Theme.live : Theme.text)
                                } else {
                                    Text("Off").font(Theme.sans(15)).foregroundStyle(Theme.tertiary)
                                }
                            }
                            .frame(minHeight: 48)
                        }
                        .transition(.opacity.combined(with: .move(edge: .top)))
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 6)
                .background(RoundedRectangle(cornerRadius: 22).fill(Theme.raised.opacity(0.6)))
                .padding(.horizontal, 20)

                Button {
                    var s = initial
                    s.time = Self.hhmm(date)
                    s.days = days.isEmpty ? initial.days : days
                    var special: [String: String] = [:]
                    if perDayOn {
                        for (d, t) in perDay where s.days.contains(d) && Self.hhmm(t) != s.time { special[String(d)] = Self.hhmm(t) }
                    }
                    s.perDay = special
                    s.enabled = true
                    onSave(s)
                    dismiss()
                } label: {
                    Text("Save").font(Theme.sans(17, .semibold)).foregroundStyle(Theme.ink).frame(maxWidth: .infinity, minHeight: 54)
                }
                .buttonStyle(.glassProminent)
                .tint(Theme.text)
                .padding(.horizontal, 20)
            }
            .padding(.bottom, 20)
        }
        .scrollIndicators(.hidden)
        .sensoryFeedback(.selection, trigger: date)
        .onAppear {
            date = Self.date(initial.time)
            days = initial.days
            perDay = Dictionary(uniqueKeysWithValues: (initial.perDay ?? [:]).compactMap { k, v in Int(k).map { ($0, Self.date(v)) } })
            perDayOn = initial.hasPerDay
        }
    }

    static func hhmm(_ date: Date) -> String {
        let c = Calendar.current.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", c.hour ?? 6, c.minute ?? 0)
    }

    static func date(_ hhmm: String) -> Date {
        Calendar.current.date(bySettingHour: Int(hhmm.prefix(2)) ?? 6, minute: Int(hhmm.suffix(2)) ?? 0, second: 0, of: .now) ?? .now
    }
}
