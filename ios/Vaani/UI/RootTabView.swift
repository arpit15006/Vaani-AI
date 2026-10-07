import SwiftUI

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
        .onAppear(perform: openFirstPage)
        // "How did it go?" tapped: Talk opens the chat with it asked.
        .onChange(of: app.pendingCheckin) { _, question in if question != nil { tab = .talk } }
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
