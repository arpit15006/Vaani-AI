import SwiftUI

@main
struct VaaniApp: App {
    @State private var app = AppState()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(app)
                .preferredColorScheme(.dark)
                .tint(Theme.text)
                .onReceive(NotificationCenter.default.publisher(for: .vaaniCallRequested)) { _ in app.takeCallRequest() }
                .onChange(of: phase) { _, now in
                    if now == .background { app.scheduleBriefingDownload() }
                    guard now == .active else { return }
                    app.takeCallRequest()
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
            await app.scheduleBriefingDownload()
        }
    }
}

struct RootView: View {
    @Environment(AppState.self) private var app
    @State private var pairError: String?
    /// The three-page intro, every time the app opens (never when it opens to answer a call).
    @State private var showIntro = true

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
                IntroView { withAnimation(.smooth(duration: 0.6)) { showIntro = false } }
                    .transition(.opacity.combined(with: .scale(scale: 1.03)))
            }
        }
        .animation(.smooth(duration: 0.6), value: app.isPaired)
        .onChange(of: app.call) { _, call in if call != nil { showIntro = false } }
        .fullScreenCover(item: $app.call) { request in
            CallView(request: request)
        }
        // Tapping "Vaani" in the Phone app's Recents: today's briefing.
        .onContinueUserActivity("INStartCallIntent") { _ in app.startCall(test: false) }
        .onOpenURL { url in
            Task { pairError = await app.handle(url) }
        }
        .task {
            #if DEBUG
            // Testing on the simulator: "-pair vaani://pair?code=...&server=..." pairs without the system prompt.
            if let link = UserDefaults.standard.string(forKey: "pair"), !app.isPaired, let url = URL(string: link) {
                pairError = await app.handle(url)
            }
            #endif
            app.takeCallRequest()
            // Sample mode, for screenshots: "-screen call" rings, "-screen live" is mid-call.
            let screen = app.demo ? UserDefaults.standard.string(forKey: "screen") : nil
            if app.demo, screen != "intro" { showIntro = false }
            switch screen {
            case "call": app.startCall(test: false)
            case "live": app.call = CallPresentation(test: false, answered: true)
            case "history": showIntro = false
            default: break
            }
        }
    }
}
