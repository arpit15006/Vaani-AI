import SwiftUI
import UserNotifications

/// The app's pages, in the tab bar's order (Talk in the middle).
enum AppTab: String, Hashable {
    case today, briefings, talk, people, settings
}

/// The paired app: a Liquid Glass tab bar, each page its own navigation stack.
/// The call itself is presented above all of it (VaaniApp's full-screen cover).
struct RootTabView: View {
    @Environment(AppState.self) private var app
    /// The page you were on, kept across launches.
    @SceneStorage("vaani.tab") private var tab: AppTab = .today
    /// Once after pairing: what notifications bring, before iOS asks.
    @State private var primer = false
    /// Where the cards are, for the snow to settle on.
    @State private var snowSurfaces = SnowSurfaces()

    var body: some View {
        TabView(selection: $tab) {
            Tab("Today", systemImage: "sun.horizon", value: AppTab.today) {
                TodayView()
            }
            Tab("Briefings", systemImage: "text.bubble", value: AppTab.briefings) {
                BriefingsView()
            }
            Tab("Talk", systemImage: "waveform", value: AppTab.talk) {
                TalkView()
            }
            Tab("People", systemImage: "person.2", value: AppTab.people) {
                PeopleView()
            }
            .badge(app.voice?.calls.filter(\.awaitsYes).count ?? 0)
            Tab("Settings", systemImage: "gearshape", value: AppTab.settings) {
                SettingsView()
            }
        }
        .environment(\.showTab, ShowTab { tab = $0 })
        // December 1 to January 6: snow over every page, settling on the cards and the tab bar, and each page's
        // own visitor (not the call, which is presented above).
        .environment(\.snowSurfaces, SnowSeason.contains() ? snowSurfaces : nil)
        .overlay { Snowfall(surfaces: snowSurfaces, tab: tab) }
        .onAppear(perform: openFirstPage)
        .task { await offerNotifications() }
        .sheet(isPresented: $primer) {
            NotificationPrimer { allow in
                primer = false
                UserDefaults.standard.set(true, forKey: "vaani.primerSeen")
                guard allow else { return }
                Task {
                    await app.allowNotifications()
                    // What this iPhone schedules itself (check-ins, reminders, the wrap-up), now that it may.
                    await app.refresh()
                }
            }
            .presentationDetents([.large])
            .presentationCornerRadius(32)
            .interactiveDismissDisabled()
            .vaaniSheetBackground()
        }
        // "How did it go?" tapped: Talk opens the chat with it asked.
        .onChange(of: app.pendingCheckin) { _, question in if question != nil { tab = .talk } }
    }

    /// After pairing, once Today has settled: only if iOS hasn't asked yet, never over a call or in sample mode.
    private func offerNotifications() async {
        guard !app.demo, !UserDefaults.standard.bool(forKey: "vaani.primerSeen") else { return }
        try? await Task.sleep(for: .seconds(1.2))
        let status = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
        guard status == .notDetermined, app.call == nil, app.isPaired else { return }
        primer = true
    }

    /// Straight after pairing, Today. Screenshots (DEBUG): "-tab people", or the old "-scrollTo briefing".
    private func openFirstPage() {
        if UserDefaults.standard.bool(forKey: "vaani.openedTabs") == false {
            UserDefaults.standard.set(true, forKey: "vaani.openedTabs")
            tab = .today
        }
        #if DEBUG
        guard app.demo else { return }
        let defaults = UserDefaults.standard
        if let name = defaults.string(forKey: "tab"), let chosen = AppTab(rawValue: name) {
            tab = chosen
        } else if let target = defaults.string(forKey: "scrollTo") {
            switch target {
            case "briefing": tab = .briefings
            case "voice", "ring": tab = .settings
            case "history": tab = .briefings
            case "calls", "people": tab = .people
            default: tab = .today
            }
        } else if defaults.string(forKey: "screen") == "history" {
            tab = .briefings
        }
        #endif
    }
}

/// Switches to another page of the tab bar (e.g. Settings › Briefing options opens Briefings).
/// Equatable (always equal), so views reading it aren't redrawn whenever the tab bar is.
struct ShowTab: Equatable {
    let action: @MainActor (AppTab) -> Void

    @MainActor func callAsFunction(_ tab: AppTab) { action(tab) }

    static func == (_: ShowTab, _: ShowTab) -> Bool { true }
}

extension EnvironmentValues {
    @Entry var showTab = ShowTab { _ in }
}

extension AppState {
    /// Forgets which page was open, so the next pairing starts on Today.
    static func resetOpenedTabs() {
        UserDefaults.standard.removeObject(forKey: "vaani.openedTabs")
    }
}

/// Before iOS asks: what Vaani's notifications are for, and that location waits for a place.
struct NotificationPrimer: View {
    let done: (Bool) -> Void

    private static let rows: [(symbol: String, title: String, detail: String)] = [
        ("arrowshape.turn.up.left", "Replies and Follow-Ups", "When someone answers, or hasn\u{2019}t in a few days."),
        ("bell", "Reminders, Bills and Trips", "On time, scheduled on this iPhone."),
        ("gift", "Birthdays and Check-Ins", "A wish ready to send; how a meeting went."),
    ]

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 26) {
                    Image(systemName: "bell.badge")
                        .scaledSystemFont(40, .semibold)
                        .foregroundStyle(Theme.text)
                        .frame(maxWidth: .infinity)
                        .padding(.top, 36)
                        .accessibilityHidden(true)
                    Text("Let Vaani Tell You")
                        .font(Theme.sans(28, .bold))
                        .foregroundStyle(Theme.text)
                        .frame(maxWidth: .infinity)
                        .multilineTextAlignment(.center)
                        .accessibilityAddTraits(.isHeader)
                    VStack(alignment: .leading, spacing: 20) {
                        ForEach(Self.rows, id: \.title) { row in
                            HStack(alignment: .top, spacing: 14) {
                                Image(systemName: row.symbol)
                                    .scaledSystemFont(20)
                                    .foregroundStyle(Theme.text)
                                    .frame(width: 32)
                                    .accessibilityHidden(true)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(row.title).font(Theme.sans(16, .semibold)).foregroundStyle(Theme.text)
                                    Text(row.detail).font(Theme.sans(15)).foregroundStyle(Theme.secondary).fixedSize(horizontal: false, vertical: true)
                                }
                            }
                            .accessibilityElement(children: .combine)
                        }
                    }
                    Text("Choose which ones, and quiet hours, in Settings \u{203A} Assistant. Your location is asked for only when you save a place.")
                        .font(Theme.sans(13))
                        .foregroundStyle(Theme.tertiary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(.horizontal, 28)
            }
            .scrollBounceBehavior(.basedOnSize)
            VStack(spacing: 6) {
                Button { done(true) } label: {
                    Text("Turn On Notifications")
                        .font(Theme.sans(17, .semibold))
                        .foregroundStyle(Theme.ink)
                        .frame(maxWidth: .infinity, minHeight: 56)
                }
                .buttonStyle(.glassProminent)
                .tint(Theme.text)
                .accessibilityIdentifier("primer-allow")
                Button { done(false) } label: {
                    Text("Not Now")
                        .font(Theme.sans(17, .medium))
                        .foregroundStyle(Theme.secondary)
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                .accessibilityIdentifier("primer-later")
            }
            .padding(.horizontal, 22)
            .padding(.bottom, 12)
        }
    }
}
