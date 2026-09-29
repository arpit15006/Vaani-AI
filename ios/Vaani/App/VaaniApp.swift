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
                    guard now == .active else { return }
                    app.takeCallRequest()
                    Task { await app.refresh() }
                }
        }
    }
}

struct RootView: View {
    @Environment(AppState.self) private var app
    @State private var pairError: String?

    var body: some View {
        @Bindable var app = app
        ZStack {
            if app.isPaired {
                HomeView()
                    .transition(.asymmetric(insertion: .opacity.combined(with: .scale(scale: 1.04)), removal: .opacity))
            } else {
                OnboardingView(externalError: $pairError)
                    .transition(.opacity)
            }
        }
        .animation(.smooth(duration: 0.6), value: app.isPaired)
        .fullScreenCover(item: $app.call) { request in
            CallView(request: request)
        }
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
            switch app.demo ? UserDefaults.standard.string(forKey: "screen") : nil {
            case "call": app.startCall(test: false)
            case "live": app.call = CallPresentation(test: false, answered: true)
            default: break
            }
        }
    }
}
