import AlarmKit
import SwiftUI

/// Today: the next morning call and what's about it. When she calls, on which
/// days, whether she's allowed to ring, an earlier time when a meeting is close,
/// and the two ways to hear her now.
struct TodayView: View {
    @Environment(AppState.self) private var app
    @State private var editingTime = false
    @State private var testing = false
    @State private var testMessage: String?
    @State private var tick = 0
    /// Moves on every half minute, so the smart-wake card goes once its time is too close.
    @State private var clock = Date.now
    @Namespace private var glass

    private var settings: CallSettings { app.settings }
    private var store: BriefingStore { .shared }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    greeting
                    // Offline: said first, so what's below is read as last seen.
                    if let note = app.syncMessage, note.hasPrefix("Offline") { banner(note) }
                    // A conversation turned up a change: it waits here for your yes, not in a list you might not open.
                    ForEach(app.voice?.calls.filter(\.awaitsYes) ?? []) { call in
                        ChangeApproval(call: call)
                            .transition(.opacity.combined(with: .scale(scale: 0.97)))
                    }
                    if !feed.isEmpty { forYou }
                    if app.lists.contains(where: { !$0.items.isEmpty }) { listsCard }
                    if app.usesSampleData { sampleData }
                    if let plan = app.suggestion(at: clock), settings.enabled {
                        SmartWakeCard(plan: plan)
                            .transition(.opacity.combined(with: .scale(scale: 0.97)))
                    }
                    nextCall
                    days
                    if settings.enabled && app.scheduler.authorization != .authorized { permission } // the alarm, or the call's backup alarm
                    actions
                    if let message = app.syncMessage, !message.hasPrefix("Offline") { banner(message) }
                }
                .padding(.horizontal, 20)
                .padding(.top, 4)
                .padding(.bottom, 32)
                .animation(.spring(response: 0.5, dampingFraction: 0.85), value: app.suggestion(at: clock))
                .animation(.spring(response: 0.5, dampingFraction: 0.85), value: app.voice?.calls.filter(\.awaitsYes).map(\.id))
                .animation(.spring(response: 0.5, dampingFraction: 0.85), value: feed.map(\.id))
            }
            .scrollIndicators(.hidden)
            .background(Backdrop())
            .navigationTitle("Today")
            .refreshable { await app.refresh() }
        }
        .sensoryFeedback(.selection, trigger: tick)
        // The test call's note ("Calling in 8 seconds") stays until the call comes or you leave, not on a timer.
        .onChange(of: app.call) { _, call in if call != nil { testMessage = nil } }
        .onDisappear { testMessage = nil }
        .sheet(isPresented: $editingTime) {
            TimeSheet(initial: settings) { new in
                Task { await app.update(new) }
            }
            .presentationDetents([.height(520), .large])
            .presentationDragIndicator(.visible)
            // The system sheet background: it keeps text legible whatever is underneath (ultra-thin let a white button show through).
            .presentationCornerRadius(32)
            .vaaniSheetBackground()
        }
        .task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(30))
                clock = .now
            }
        }
    }

    // MARK: Greeting

    private var greeting: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(greetingText)
                .font(Theme.sans(22, .semibold))
                .tracking(-0.4)
                .foregroundStyle(Theme.text)
            Text(clock.formatted(.dateTime.weekday(.wide).day().month(.wide)))
                .font(Theme.sans(15))
                .foregroundStyle(Theme.secondary)
        }
        .accessibilityElement(children: .combine)
        .padding(.bottom, 2)
    }

    private var greetingText: String {
        let h = Calendar.current.component(.hour, from: clock)
        let part = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"
        return app.firstName.isEmpty ? part : "\(part), \(app.firstName)"
    }

    // MARK: For you

    /// Trips, promises and bills, birthdays and updates, as one list: the most pressing first.
    private var feed: [FeedEntry] {
        FeedEntry.feed(trips: app.trips, promises: app.promises, birthdays: app.birthdays, notices: app.shownNotices, now: clock)
    }

    private static let feedShown = 4

    private var forYou: some View {
        Card(padding: 20) {
            VStack(alignment: .leading, spacing: 14) {
                Eyebrow(text: "For You")
                ForEach(feed.prefix(Self.feedShown)) { entry in row(entry) }
                if feed.count > Self.feedShown {
                    NavigationLink {
                        allForYou
                    } label: {
                        HStack {
                            Text("See All (\(feed.count))").font(Theme.sans(15, .semibold)).foregroundStyle(Theme.text)
                            Spacer(minLength: 0)
                            Image(systemName: "chevron.right").scaledSystemFont(13, .semibold).foregroundStyle(Theme.tertiary).accessibilityHidden(true)
                        }
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("see-all")
                }
                notificationsPrompt
            }
        }
    }

    /// Everything on one page, in the same order.
    private var allForYou: some View {
        ScrollView {
            Card(padding: 20) {
                VStack(alignment: .leading, spacing: 14) {
                    ForEach(feed) { entry in row(entry) }
                }
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 12)
            .animation(.spring(response: 0.5, dampingFraction: 0.85), value: feed.map(\.id))
        }
        .scrollIndicators(.hidden)
        .background(Backdrop())
        .navigationTitle("For You")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await app.refresh() }
    }

    @ViewBuilder private func row(_ entry: FeedEntry) -> some View {
        switch entry {
        case .trip(let t): tripRow(t)
        case .promise(let p): promiseRow(p)
        case .birthday(let b): birthdayRow(b)
        case .notice(let n): noticeRow(n)
        }
    }

    private func icon(_ symbol: String, tint: Color = Theme.live) -> some View {
        Image(systemName: symbol)
            .scaledSystemFont(14)
            .foregroundStyle(tint)
            .frame(minWidth: 30, minHeight: 30)
            .background(Circle().fill(Theme.raised))
            .accessibilityHidden(true)
    }

    /// What Vaani told you on her own: replies, check-backs, conversations that finished.
    private func noticeRow(_ notice: Notice) -> some View {
        HStack(alignment: .top, spacing: 12) {
            icon(notice.symbol)
            VStack(alignment: .leading, spacing: 2) {
                Text(notice.title).font(Theme.sans(15, .semibold)).foregroundStyle(Theme.text)
                Text(notice.body).font(Theme.sans(14)).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
                if let when = notice.date {
                    Text(when.formatted(.relative(presentation: .named))).font(Theme.sans(12)).foregroundStyle(Theme.tertiary)
                }
            }
            .accessibilityElement(children: .combine)
            .contentShape(Rectangle())
            .onTapGesture {
                // "How did it go?": answered in the chat.
                if notice.kind == "checkin" { app.pendingCheckin = "\(notice.title) \(notice.body)" }
            }
            .accessibilityAddTraits(notice.kind == "checkin" ? .isButton : [])
            Spacer(minLength: 0)
            Button {
                withAnimation { app.dismiss(notice) }
            } label: {
                Image(systemName: "xmark")
                    .scaledSystemFont(12)
                    .foregroundStyle(Theme.tertiary)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .padding(.vertical, -8)
            .accessibilityLabel("Clear \(notice.title)")
        }
    }

    /// Ask for notifications (or say they're off), under the list they'd tell you about.
    @ViewBuilder private var notificationsPrompt: some View {
        if app.notificationsAllowed == .notDetermined {
            Button {
                Task { await app.allowNotifications() }
            } label: {
                Label("Notify Me About These", systemImage: "bell.badge")
                    .font(Theme.sans(14, .semibold))
                    .frame(minHeight: 44)
            }
            .buttonStyle(.glass)
            .accessibilityHint("Vaani shows replies and updates as notifications when the app isn't open")
        } else if app.notificationsAllowed == .denied {
            Button {
                if let url = URL(string: UIApplication.openNotificationSettingsURLString) { UIApplication.shared.open(url) }
            } label: {
                Label("Notifications Are Off \u{2014} Turn On", systemImage: "bell.slash")
                    .font(Theme.sans(14, .semibold))
                    .frame(minHeight: 44)
            }
            .buttonStyle(.glass)
            .accessibilityHint("Opens Vaani\u{2019}s notification settings")
        }
    }

    /// A train, flight or show: when, from where, PNR and seat.
    private func tripRow(_ trip: Trip) -> some View {
        HStack(alignment: .top, spacing: 12) {
            icon(trip.symbol)
            VStack(alignment: .leading, spacing: 2) {
                Text(trip.title).font(Theme.sans(15, .semibold)).foregroundStyle(Theme.text)
                Text([OutboundCall.spoken(local: trip.start), trip.place].compactMap { $0 }.joined(separator: " \u{00B7} ")).font(Theme.sans(14)).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
                let ref = [trip.reference.map { "PNR \($0)" }, trip.seat].compactMap { $0 }.joined(separator: " \u{00B7} ")
                if !ref.isEmpty { Text(ref).font(Theme.sans(14, .medium)).foregroundStyle(Theme.text).textSelection(.enabled) }
            }
            .accessibilityElement(children: .combine)
            Spacer(minLength: 0)
        }
    }

    /// Who said they'd do what (a bill too), with a tick to mark it done.
    private func promiseRow(_ promise: PromiseItem) -> some View {
        HStack(alignment: .top, spacing: 12) {
            icon(promise.bill == true ? "indianrupeesign" : "hand.raised.fill", tint: promise.isLate ? Theme.attention : Theme.live)
            VStack(alignment: .leading, spacing: 2) {
                Text(promise.line).font(Theme.sans(15, .medium)).foregroundStyle(Theme.text).fixedSize(horizontal: false, vertical: true)
                if let due = promise.dueLabel {
                    Text(promise.nudgeWaiting ? "\(due) \u{00B7} a nudge waits for your OK" : due)
                        .font(Theme.sans(13, promise.isLate ? .semibold : .regular))
                        .foregroundStyle(promise.isLate ? Theme.attention : Theme.secondary)
                }
            }
            .accessibilityElement(children: .combine)
            Spacer(minLength: 0)
            Button {
                Task { await app.settle(promise, as: "done") }
            } label: {
                Image(systemName: "checkmark.circle")
                    .scaledSystemFont(20)
                    .foregroundStyle(Theme.answer)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .padding(.vertical, -8)
            .accessibilityLabel("Mark done: \(promise.what)")
        }
        .contextMenu {
            Button { Task { await app.settle(promise, as: "done") } } label: { Label("Done", systemImage: "checkmark") }
            Button(role: .destructive) { Task { await app.settle(promise, as: "dropped") } } label: { Label("Drop It", systemImage: "xmark") }
        }
    }

    /// A birthday (from Google Contacts), with the wish ready on WhatsApp.
    private func birthdayRow(_ b: BirthdayItem) -> some View {
        HStack(spacing: 12) {
            icon("gift.fill")
            VStack(alignment: .leading, spacing: 2) {
                Text(b.name).font(Theme.sans(15, .semibold)).foregroundStyle(Theme.text)
                Text("Birthday \(b.when == "today" || b.when == "tomorrow" ? b.when : "on \(b.when)")\(b.turns.map { " \u{00B7} turning \($0)" } ?? "")")
                    .font(Theme.sans(13))
                    .foregroundStyle(Theme.secondary)
            }
            .accessibilityElement(children: .combine)
            Spacer(minLength: 0)
            if let url = b.whatsappUrl, let link = URL(string: url) {
                Link(destination: link) {
                    Text("Wish")
                        .font(Theme.sans(14, .semibold))
                        .foregroundStyle(Theme.onWhatsApp)
                        .padding(.horizontal, 14)
                        .frame(minHeight: 44)
                        .background(Capsule().fill(Theme.whatsApp))
                }
                .accessibilityLabel("Wish \(b.name) on WhatsApp")
            }
        }
    }

    // MARK: Lists

    /// Your lists: tap to tick something off. Add by asking Vaani ("add milk to my shopping list").
    private var listsCard: some View {
        Card(padding: 20) {
            VStack(alignment: .leading, spacing: 14) {
                ForEach(app.lists.filter { !$0.items.isEmpty }.prefix(3)) { list in
                    VStack(alignment: .leading, spacing: 6) {
                        Eyebrow(text: list.label)
                        ForEach(list.items.prefix(6)) { item in
                            Button {
                                Task { await app.tickOff(item) }
                            } label: {
                                HStack(spacing: 10) {
                                    Image(systemName: "circle").foregroundStyle(Theme.secondary).accessibilityHidden(true)
                                    Text(item.text).font(Theme.sans(15)).foregroundStyle(Theme.text).multilineTextAlignment(.leading)
                                    Spacer(minLength: 0)
                                }
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(item.text)
                            .accessibilityHint("Ticks it off")
                        }
                        if list.items.count > 6 {
                            Text("and \(list.items.count - 6) more").font(Theme.sans(13)).foregroundStyle(Theme.secondary)
                        }
                    }
                }
            }
        }
    }

    // MARK: Real or sample data

    /// Paired with a session that has no Google account: say so, and how to hear your real day.
    private var sampleData: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Theme.attention)
                Text("SAMPLE DATA").font(Theme.sans(11, .semibold)).tracking(1.4).foregroundStyle(Theme.attention)
            }
            .accessibilityElement(children: .combine)
            Text("Your calls are reading Vaani's demo calendar and inbox")
                .font(Theme.sans(17, .semibold))
                .foregroundStyle(Theme.text)
            Text("This iPhone is paired with a Vaani session that isn't connected to Google. Open Vaani on the web in the same browser, tap Connect Google, then pull down here. From then on every call uses your real calendar and Gmail.")
                .font(Theme.sans(14))
                .foregroundStyle(Theme.secondary)
                .fixedSize(horizontal: false, vertical: true)
            AdaptiveStack(spacing: 8) {
                Button {
                    UIApplication.shared.open(app.server)
                } label: {
                    Text("Open Vaani on the Web").font(Theme.sans(15, .semibold)).foregroundStyle(Theme.ink).frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.glassProminent)
                .tint(Theme.text)
                Button("Check Again") { Task { await app.refresh() } }
                    .font(Theme.sans(15, .medium))
                    .frame(minHeight: 44)
                    .buttonStyle(.glass)
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardBackground(cornerRadius: 28, tint: Theme.attention.opacity(0.07))
        .overlay(RoundedRectangle(cornerRadius: 28).strokeBorder(Theme.attention.opacity(0.25), lineWidth: 0.6))
    }

    // MARK: The next call

    private var nextCall: some View {
        Card(padding: 24) {
            VStack(alignment: .leading, spacing: 18) {
                HStack {
                    Eyebrow(text: "Morning call")
                    Spacer()
                    // Outside a list, a button that toggles (HIG: switches belong in list rows).
                    Toggle(isOn: Binding(get: { settings.enabled }, set: { on in
                        tick += 1
                        var s = settings
                        s.enabled = on
                        Task { await app.update(s) }
                    })) {
                        Label(settings.enabled ? "On" : "Off", systemImage: settings.enabled ? "phone.fill" : "phone.down.fill")
                            .font(Theme.sans(15, .semibold))
                            .frame(minHeight: 32)
                    }
                    .toggleStyle(.button)
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.capsule)
                    .tint(settings.enabled ? Theme.answer : Theme.secondary)
                    .accessibilityLabel("Morning call")
                    .accessibilityValue(settings.enabled ? "On" : "Off")
                }
                Button {
                    editingTime = true
                } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(displayTime)
                            .font(.custom("Geist", size: 84, relativeTo: .largeTitle).weight(.regular))
                            .tracking(-4)
                            .monospacedDigit()
                            .minimumScaleFactor(0.5)
                            .lineLimit(1)
                            .contentTransition(.numericText())
                        if !ampm.isEmpty {
                            Text(ampm)
                                .font(Theme.sans(22, .medium))
                                .foregroundStyle(Theme.secondary)
                        }
                        Spacer()
                        Image(systemName: "chevron.forward")
                            .scaledSystemFont(15, .semibold)
                            .foregroundStyle(Theme.tertiary)
                    }
                    .foregroundStyle(settings.enabled ? Theme.text : Theme.tertiary)
                    .animation(.smooth, value: settings.time)
                }
                .pressable()
                .accessibilityLabel("Call time \(shownDate.formatted(date: .omitted, time: .shortened))")
                .accessibilityIdentifier("call-time")
                .accessibilityHint("Change the time and days")

                if !scheduleNotes.isEmpty { scheduleChips }

                HStack(spacing: 8) {
                    Circle()
                        .fill(settings.enabled ? Theme.answer : Theme.tertiary)
                        .frame(width: 7, height: 7)
                        .shadow(color: settings.enabled ? Theme.answer : .clear, radius: 4)
                        .accessibilityHidden(true)
                    Text(statusText)
                        .font(Theme.sans(14))
                        .foregroundStyle(Theme.secondary)
                        .contentTransition(.opacity)
                }
            }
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

    private var shownDate: Date {
        Calendar.current.date(bySettingHour: shownTime.hour, minute: shownTime.minute, second: 0, of: .now) ?? .now
    }

    /// The digits in the locale's clock ("6:30", or "06:30" where the day has 24 hours).
    private var displayTime: String {
        shownDate.formatted(.dateTime.hour(.defaultDigits(amPM: .omitted)).minute())
    }

    /// "AM"/"PM" where the locale uses them; empty on a 24-hour clock.
    private var ampm: String {
        CallTime.uses12Hour ? shownDate.formatted(.dateTime.hour(.defaultDigits(amPM: .abbreviated))).filter(\.isLetter) : ""
    }

    /// Per-day times and one-off dates, as small chips under the time.
    private var scheduleNotes: [(id: String, text: String, date: String?)] {
        var out: [(String, String, String?)] = []
        let names = Calendar.current.shortWeekdaySymbols
        if settings.hasPerDay {
            out.append(("usual", "Usually \(CallTime.spoken(settings.time))", nil))
            for (day, time) in (settings.perDay ?? [:]).sorted(by: { $0.key < $1.key }) {
                if let d = Int(day), (0..<7).contains(d), settings.days.contains(d) { out.append(("d\(day)", "\(names[d]) \(CallTime.spoken(time))", nil)) }
            }
        }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        for (date, time) in (settings.overrides ?? [:]).sorted(by: { $0.key < $1.key }) {
            guard let day = f.date(from: date) else { continue }
            let when = Calendar.current.isDateInToday(day) ? "Today" : Calendar.current.isDateInTomorrow(day) ? "Tomorrow" : day.formatted(.dateTime.weekday(.abbreviated).day())
            out.append(("o\(date)", "\(when) only \(CallTime.spoken(time))", date))
        }
        return out
    }

    private var scheduleChips: some View {
        FlowLayout(spacing: 6, centered: false) {
            ForEach(scheduleNotes, id: \.id) { note in
                HStack(spacing: 6) {
                    if note.date != nil { Image(systemName: "sparkles").scaledSystemFont(10, .semibold).foregroundStyle(Theme.live).accessibilityHidden(true) }
                    Text(note.text).font(Theme.sans(13, .medium)).foregroundStyle(Theme.secondary)
                    if let date = note.date {
                        Button {
                            tick += 1
                            Task { await app.removeOverride(date) }
                        } label: {
                            Image(systemName: "xmark").scaledSystemFont(10, .bold).foregroundStyle(Theme.tertiary)
                                // A 44 pt target; the chip itself stays 28 pt tall.
                                .frame(minWidth: 44, minHeight: 44)
                                .contentShape(Rectangle())
                                .padding(.vertical, -8)
                                .padding(.leading, -8)
                        }
                        .accessibilityLabel("Remove \(note.text)")
                    }
                }
                .padding(.leading, 10)
                .padding(.trailing, note.date == nil ? 10 : 0)
                .frame(minHeight: 28)
                .background(Capsule().fill(Theme.raised))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var statusText: String {
        guard settings.enabled else { return "Off. Turn it on to be called." }
        let days = CallTime.describe(settings.days)
        guard let next = nextDate else { return days }
        let when = Calendar.current.isDateInTomorrow(next) ? "Tomorrow" : Calendar.current.isDateInToday(next) ? "Today" : next.formatted(.dateTime.weekday(.wide))
        return "\(when) · \(days) · \(settings.ringStyle == "call" ? "as a call" : "rings on Silent")"
    }

    private var nextDate: Date? { settings.nextRing() }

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
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Days she calls")
    }

    private var permission: some View {
        Card {
            AdaptiveStack(spacing: 14) {
                Image(systemName: "alarm.waves.left.and.right")
                    .scaledSystemFont(22)
                    .foregroundStyle(Theme.attention)
                    .accessibilityHidden(true)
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
                .frame(minHeight: 44)
            }
        }
    }

    // MARK: Hear her now

    private var actions: some View {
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
                    Text("Test Call").font(Theme.sans(17, .semibold))
                }
                .foregroundStyle(Theme.ink)
                .frame(maxWidth: .infinity, minHeight: 56)
            }
            .buttonStyle(.glassProminent)
            .tint(Theme.text)
            .disabled(testing)
            .accessibilityHint("Vaani rings this iPhone in a few seconds")

            Button {
                app.startCall(test: false)
            } label: {
                Label("Hear Today's Briefing Now", systemImage: "play.fill")
                    .multilineTextAlignment(.center)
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
            } else if store.hasToday {
                Label("Today's briefing is on your iPhone", systemImage: "arrow.down.circle.fill")
                    .font(Theme.sans(13, .medium))
                    .foregroundStyle(Theme.answer)
                    .frame(maxWidth: .infinity)
            }
        }
        .padding(.top, 4)
        .animation(.smooth, value: testMessage)
    }

    private func banner(_ message: String) -> some View {
        Text(message)
            .font(Theme.sans(14))
            .foregroundStyle(Theme.secondary)
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .cardBackground(cornerRadius: 18)
    }
}

/// Call times in words.
enum CallTime {
    /// "06:00" -> "6 AM" and "08:30" -> "8:30 AM" on a 12-hour clock; "06:00" and "08:30" on a 24-hour one.
    static func spoken(_ hhmm: String) -> String {
        let h = Int(hhmm.prefix(2)) ?? 0, m = Int(hhmm.suffix(2)) ?? 0
        let date = Calendar.current.date(bySettingHour: h, minute: m, second: 0, of: .now) ?? .now
        if uses12Hour, m == 0 { return date.formatted(.dateTime.hour()) }
        return date.formatted(.dateTime.hour().minute())
    }

    /// Whether the person's locale (or their 24-Hour Time setting) uses AM and PM.
    static var uses12Hour: Bool {
        DateFormatter.dateFormat(fromTemplate: "j", options: 0, locale: .current)?.contains("a") ?? true
    }

    /// [1, 2, 3, 4, 5] -> "Weekdays".
    static func describe(_ days: [Int]) -> String {
        let set = Set(days)
        if set.count == 7 { return "Every day" }
        if set == [1, 2, 3, 4, 5] { return "Weekdays" }
        if set == [0, 6] { return "Weekends" }
        if set == [1, 2, 3, 4, 5, 6] { return "Mon to Sat" }
        let names = Calendar.current.shortWeekdaySymbols
        return days.sorted().compactMap { names[safe: $0] }.joined(separator: ", ")
    }
}
