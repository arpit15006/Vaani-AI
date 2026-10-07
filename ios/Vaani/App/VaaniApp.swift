import SwiftUI
import UserNotifications

@main
struct VaaniApp: App {
    @State private var app = AppState()
    @Environment(\.scenePhase) private var phase

    init() {
        // Taps on Vaani's own notifications ("How did it go?") come here, even from a cold start.
        UNUserNotificationCenter.current().delegate = NotificationRouter.shared
        NotificationRouter.registerCategories()
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .boldTextAware()
                #if DEBUG
                // Screenshot tests: "-boldText YES" draws as with Bold Text on.
                .environment(\.legibilityWeight, UserDefaults.standard.bool(forKey: "boldText") ? .bold : nil)
                #endif
                .environment(app)
                .tint(Theme.text)
                .onReceive(NotificationCenter.default.publisher(for: .vaaniCallRequested)) { _ in app.takeCallRequest() }
                .onReceive(NotificationCenter.default.publisher(for: .vaaniCheckin)) { _ in takeNotificationTaps() }
                .onReceive(NotificationCenter.default.publisher(for: .vaaniWrapUp)) { _ in takeNotificationTaps() }
                .onChange(of: phase) { _, now in
                    if now == .background { app.scheduleBriefingDownload() }
                    guard now == .active else { return }
                    app.takeCallRequest()
                    takeNotificationTaps()
                    BriefingStore.shared.prune()
                    Task {
                        await app.refresh()
                        await app.replanIfStale()
                        AppState.publishWidget()
                        await app.downloadBriefingIfDue()
                    }
                }
        }
        // Just before the call: download the briefing so it plays at once, even offline.
        .backgroundTask(.appRefresh(AppState.prefetchTask)) {
            await app.replanIfStale()
            await app.downloadBriefingIfDue()
            // News since the last look ("Yagnik replied"), shown as notifications.
            await app.loadNotices()
            // The drive changes with the traffic: when to leave, worked out again.
            await app.scheduleCommute()
            await app.refreshTodayWidget()
            await app.scheduleBriefingDownload()
        }
    }
}

extension VaaniApp {
    /// A tapped "How did it go?" or wrap-up: acted on once, whether the app was open or opened by it.
    func takeNotificationTaps() {
        if NotificationRouter.pendingWrapUp {
            NotificationRouter.pendingWrapUp = false
            app.playWrapUp()
        }
        if let q = NotificationRouter.pendingCheckin {
            NotificationRouter.pendingCheckin = nil
            app.pendingCheckin = q
        }
    }
}

struct RootView: View {
    @Environment(AppState.self) private var app
    @State private var pairError: String?
    /// The three-page intro: once, on the first launch (never when the app opens to answer a call).
    /// Settings › About shows it again.
    @AppStorage("vaani.introSeen") private var introSeen = false
    @State private var showIntro = !UserDefaults.standard.bool(forKey: "vaani.introSeen")

    var body: some View {
        @Bindable var app = app
        ZStack {
            if app.isPaired {
                RootTabView()
                    .transition(.asymmetric(insertion: .opacity.combined(with: .scale(scale: 1.04)), removal: .opacity))
            } else {
                OnboardingView(externalError: $pairError)
                    .transition(.opacity)
            }
        }
        .overlay {
            if showIntro && app.call == nil {
                IntroView {
                    introSeen = true
                    withAnimation(.smooth(duration: 0.6)) { showIntro = false }
                }
                    .transition(.opacity.combined(with: .scale(scale: 1.03)))
            }
        }
        .animation(.smooth(duration: 0.6), value: app.isPaired)
        .onChange(of: app.call) { _, call in if call != nil { showIntro = false } }
        .fullScreenCover(item: $app.call) { request in
            CallView(request: request)
                // The call stays dark in both appearances (HIG 2.5, "in rare cases, use only a dark appearance"):
                // it often rings in a dark room, and like the system's own call screen it's one immersive view.
                .preferredColorScheme(.dark)
        }
        // Tapping "Vaani" in the Phone app's Recents: today's briefing.
        .onContinueUserActivity("INStartCallIntent") { _ in app.startCall(test: false) }
        .onOpenURL { url in
            Task { pairError = await app.handle(url) }
        }
        #if DEBUG
        // A pairing link for a development server: paired only once you've seen which server it is.
        .confirmationDialog("Pair with a development server?", isPresented: Binding(get: { app.pendingPair != nil }, set: { if !$0 { app.pendingPair = nil } }), titleVisibility: .visible) {
            if let pending = app.pendingPair {
                Button("Pair with \(pending.server.host() ?? "this server")") {
                    app.pendingPair = nil
                    Task { pairError = await app.pairing(code: pending.code, server: pending.server) }
                }
            }
            Button("Cancel", role: .cancel) { app.pendingPair = nil }
        } message: {
            Text("This link pairs your iPhone with \(app.pendingPair?.server.absoluteString ?? "another server"). Only continue if you set it up.")
        }
        #endif
        .task {
            #if DEBUG
            // Testing on the simulator: "-pair vaani://pair?code=...&server=..." pairs without the system prompt.
            if let link = UserDefaults.standard.string(forKey: "pair"), !app.isPaired, let url = URL(string: link) {
                pairError = await app.handle(url, confirmServer: false)
            }
            #endif
            app.takeCallRequest()
            // Sample mode, for screenshots: "-screen call" rings, "-screen live" is mid-call.
            let screen = app.demo ? UserDefaults.standard.string(forKey: "screen") : nil
            if app.demo { showIntro = screen == "intro" }
            switch screen {
            case "call": app.startCall(test: false)
            case "live": app.call = CallPresentation(test: false, answered: true)
            case "history": showIntro = false
            default: break
            }
        }
    }
}
