import CoreMotion
import SwiftUI
import WebKit

/// The 3D robot from Vaani's website, drawn by Spline's web runtime in a
/// transparent web view. It follows the phone's tilt (and looks around a little
/// on its own), so swiping between pages is never fighting the robot for touches.
struct SplineRobot: UIViewRepresentable {
    var zoom = 0.65
    /// Whether it's on screen: motion stops when it isn't, to save battery.
    var active = true
    var onReady: () -> Void = {}

    func makeCoordinator() -> Coordinator { Coordinator(onReady: onReady) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.userContentController.add(WeakHandler(context.coordinator), name: "spline")
        config.allowsInlineMediaPlayback = true
        let web = WKWebView(frame: .zero, configuration: config)
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        web.scrollView.isScrollEnabled = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.isUserInteractionEnabled = false
        context.coordinator.web = web
        if let file = Bundle.main.url(forResource: "robot", withExtension: "html"), let html = try? String(contentsOf: file, encoding: .utf8) {
            // Loaded with the website's origin, so the runtime and scene come from the same CDNs as on the web.
            web.loadHTMLString(html, baseURL: URL(string: "https://vaani-ai-pi.vercel.app/robot?zoom=\(zoom)"))
        }
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {
        context.coordinator.setActive(active)
    }

    static func dismantleUIView(_ web: WKWebView, coordinator: Coordinator) {
        coordinator.setActive(false)
        web.configuration.userContentController.removeScriptMessageHandler(forName: "spline")
    }

    final class Coordinator: NSObject, WKScriptMessageHandler {
        weak var web: WKWebView?
        let onReady: () -> Void
        private var ready = false
        private let motion = CMMotionManager()
        private var reference: (roll: Double, pitch: Double)?
        private var gaze = (x: 0.0, y: 0.0)
        private var started = Date()
        /// The no-motion-sensor loop is running (only one, and only while on screen).
        private var idling = false

        init(onReady: @escaping () -> Void) { self.onReady = onReady }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let text = message.body as? String else { return }
            if text == "ready" {
                ready = true
                onReady()
                setActive(true)
            }
        }

        func setActive(_ on: Bool) {
            guard ready else { return }
            if on, !motion.isDeviceMotionActive {
                started = Date()
                reference = nil
                motion.deviceMotionUpdateInterval = 1 / 30
                motion.startDeviceMotionUpdates(to: .main) { [weak self] data, _ in self?.tick(data) }
                // No motion sensor (the simulator): still look around gently.
                if !motion.isDeviceMotionAvailable, !idling { idleLoop() }
            } else if !on {
                motion.stopDeviceMotionUpdates()
                idling = false
            }
        }

        private func idleLoop() {
            idling = true
            Task { @MainActor [weak self] in
                while let self, self.ready, self.idling {
                    self.tick(nil)
                    try? await Task.sleep(for: .milliseconds(33))
                }
            }
        }

        private func tick(_ data: CMDeviceMotion?) {
            let t = Date().timeIntervalSince(started)
            // A slow glance around, so she's alive even when the phone is still.
            var target = (x: 0.22 * sin(t * 0.55), y: 0.08 * sin(t * 0.37))
            if let a = data?.attitude {
                if reference == nil { reference = (a.roll, a.pitch) }
                let r = reference!
                target.x += max(-1, min(1, (a.roll - r.roll) / 0.45))
                target.y += max(-1, min(1, -(a.pitch - r.pitch) / 0.45))
            }
            // Ease towards the target: smooth, never twitchy.
            gaze.x += (max(-1, min(1, target.x)) - gaze.x) * 0.12
            gaze.y += (max(-1, min(1, target.y)) - gaze.y) * 0.12
            web?.evaluateJavaScript(String(format: "window.vaaniLook && vaaniLook(%.3f, %.3f)", gaze.x, gaze.y))
        }
    }

    /// WKUserContentController retains its handlers; this keeps the coordinator from leaking.
    final class WeakHandler: NSObject, WKScriptMessageHandler {
        weak var target: WKScriptMessageHandler?
        init(_ target: WKScriptMessageHandler) { self.target = target }
        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            target?.userContentController(controller, didReceive: message)
        }
    }
}
