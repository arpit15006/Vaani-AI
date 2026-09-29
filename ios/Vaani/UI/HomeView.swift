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
    @Namespace private var glass

    private var settings: CallSettings { app.settings }

    var body: some View {
        ZStack {
            Backdrop()
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    header
                    greeting
                        .padding(.bottom, 4)
                    nextCall
                    days
                    if settings.enabled && app.scheduler.authorization != .authorized { permission }
                    whatSheSays
                    voice
                    tryIt
                    if let expiry = app.signatureExpiry { renewal(expiry) }
                    if let message = app.syncMessage { banner(message) }
                    footer
                }
                .padding(.horizontal, 20)
                .padding(.top, 8)
                .padding(.bottom, 48)
                .opacity(appeared ? 1 : 0)
                .offset(y: appeared ? 0 : 20)
            }
            .refreshable { await app.refresh() }
        }
        .sensoryFeedback(.selection, trigger: tick)
        .sheet(isPresented: $editingTime) {
            TimeSheet(initial: settings) { new in
                Task { await app.update(new) }
            }
            .presentationDetents([.height(460)])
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

    private var displayTime: String {
        let h = settings.hour % 12 == 0 ? 12 : settings.hour % 12
        return String(format: "%d:%02d", h, settings.minute)
    }

    private var ampm: String { settings.hour < 12 ? "AM" : "PM" }

    private var statusText: String {
        guard settings.enabled else { return "Off. Turn it on to be called." }
        let days = Self.describe(settings.days)
        guard let next = nextDate else { return days }
        let when = Calendar.current.isDateInTomorrow(next) ? "Tomorrow" : Calendar.current.isDateInToday(next) ? "Today" : next.formatted(.dateTime.weekday(.wide))
        return "\(when) · \(days) · rings on Silent"
    }

    private var nextDate: Date? {
        let cal = Calendar.current
        for offset in 0...7 {
            guard let day = cal.date(byAdding: .day, value: offset, to: .now),
                  let at = cal.date(bySettingHour: settings.hour, minute: settings.minute, second: 0, of: day) else { continue }
            if settings.days.contains(cal.component(.weekday, from: at) - 1), at > .now { return at }
        }
        return nil
    }

    static func describe(_ days: [Int]) -> String {
        let set = Set(days)
        if set.count == 7 { return "Every day" }
        if set == [1, 2, 3, 4, 5] { return "Weekdays" }
        if set == [0, 6] { return "Weekends" }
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

    // MARK: What the call covers

    private var whatSheSays: some View {
        Card {
            VStack(alignment: .leading, spacing: 16) {
                Eyebrow(text: "On the call")
                Feature(symbol: "exclamationmark.circle.fill", tint: Theme.attention, title: "What needs attention", detail: "Urgent mail, emails tied to today's meetings, clashes. Always first.")
                Feature(symbol: "calendar", tint: Theme.text, title: "Your day", detail: "Meetings, a free block, when it ends.")
                Feature(symbol: "tray.full.fill", tint: Theme.text, title: "Your inbox", detail: "Sorted before she calls. Replies drafted for your OK.")
                Feature(symbol: "cloud.sun.fill", tint: Theme.live, title: "The weather", detail: "And whether to take an umbrella.")
            }
        }
    }

    // MARK: Voice

    private var voice: some View {
        let current = VoiceCatalog.current
        return Card {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Eyebrow(text: "Voice")
                    Spacer()
                    if let current {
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
                            Text(current?.name ?? "System voice")
                                .font(Theme.sans(20, .semibold))
                                .foregroundStyle(Theme.text)
                            Text(current.map { "English · \($0.region)" } ?? "English")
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
                if !VoiceCatalog.hasPremium {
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
                        try await app.scheduler.testCall()
                        testMessage = "Calling in 8 seconds. Lock your iPhone to see it ring."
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

    private func renewal(_ expiry: Date) -> some View {
        let days = Calendar.current.dateComponents([.day], from: .now, to: expiry).day ?? 0
        let soon = days <= 1
        return Card {
            HStack(spacing: 14) {
                Image(systemName: soon ? "exclamationmark.triangle.fill" : "hammer.fill")
                    .foregroundStyle(soon ? Theme.attention : Theme.secondary)
                VStack(alignment: .leading, spacing: 3) {
                    Text(soon ? "Re-install Vaani tonight" : "Re-install by \(expiry.formatted(.dateTime.weekday(.wide).day().month()))")
                        .font(Theme.sans(15, .semibold))
                    Text("Apps from a free Apple account run for 7 days. Run Vaani from Xcode again before then; your settings stay.")
                        .font(Theme.sans(13))
                        .foregroundStyle(Theme.secondary)
                }
            }
        }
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
        Text("Rings like an alarm, on Silent and through Focus. Tap Answer and Vaani starts talking.")
            .font(Theme.sans(12))
            .foregroundStyle(Theme.tertiary)
            .frame(maxWidth: .infinity)
            .multilineTextAlignment(.center)
            .padding(.top, 8)
    }
}

private struct Feature: View {
    let symbol: String
    let tint: Color
    let title: String
    let detail: String

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            Image(systemName: symbol)
                .font(.system(size: 16))
                .foregroundStyle(tint)
                .frame(width: 34, height: 34)
                .background(Circle().fill(Theme.raised))
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(Theme.sans(15, .semibold)).foregroundStyle(Theme.text)
                Text(detail).font(Theme.sans(14)).foregroundStyle(Theme.secondary)
            }
        }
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

/// Pick the time and the days.
struct TimeSheet: View {
    let initial: CallSettings
    var onSave: (CallSettings) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var date: Date = .now
    @State private var days: [Int] = []

    var body: some View {
        VStack(spacing: 18) {
            Capsule().fill(.white.opacity(0.25)).frame(width: 40, height: 5).padding(.top, 10)
            Text("Call me at")
                .font(Theme.sans(22, .semibold))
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
            Button {
                let c = Calendar.current.dateComponents([.hour, .minute], from: date)
                var s = initial
                s.time = String(format: "%02d:%02d", c.hour ?? 6, c.minute ?? 0)
                s.days = days.isEmpty ? initial.days : days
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
        .sensoryFeedback(.selection, trigger: date)
        .onAppear {
            date = Calendar.current.date(bySettingHour: initial.hour, minute: initial.minute, second: 0, of: .now) ?? .now
            days = initial.days
        }
    }
}
