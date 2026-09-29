import SwiftUI
import VisionKit

/// First run: pair this iPhone with your Vaani account, by scanning the QR code
/// on the web or typing its six digits.
struct OnboardingView: View {
    @Environment(AppState.self) private var app
    @Binding var externalError: String?
    @State private var code = ""
    @State private var busy = false
    @State private var error: String?
    @State private var shake = 0
    @State private var success = 0
    @State private var scanning = false
    @State private var appeared = false
    @State private var editingServer = false
    @State private var serverText = ""
    @FocusState private var codeFocused: Bool

    var body: some View {
        ZStack {
            Backdrop(glow: 1.2)
            ScrollView {
                VStack(spacing: 28) {
                    Orb(mode: .idle, size: 132)
                        .frame(height: 200)
                        .opacity(appeared ? 1 : 0)
                        .scaleEffect(appeared ? 1 : 0.8)

                    VStack(spacing: 12) {
                        Wordmark(size: 20)
                            .onLongPressGesture(minimumDuration: 1.2) {
                                serverText = app.server.absoluteString
                                editingServer = true
                            }
                        Text("Your morning,\nbriefed.")
                            .font(Theme.sans(40, .semibold))
                            .tracking(-1.2)
                            .multilineTextAlignment(.center)
                            .foregroundStyle(Theme.text)
                        Text("Vaani calls you at the time you choose and tells you what needs your attention, your day, your inbox and the weather.")
                            .font(Theme.sans(16))
                            .foregroundStyle(Theme.secondary)
                            .multilineTextAlignment(.center)
                            .padding(.horizontal, 8)
                    }
                    .opacity(appeared ? 1 : 0)
                    .offset(y: appeared ? 0 : 16)

                    Card {
                        VStack(alignment: .leading, spacing: 16) {
                            Eyebrow(text: "Connect to your account")
                            Step(number: 1, text: "Open **Vaani** on the web and go to **Morning call**.")
                            Step(number: 2, text: "Tap **Connect iPhone** to show a code.")
                            Step(number: 3, text: "Scan it here, or type the six digits.")
                        }
                    }
                    .opacity(appeared ? 1 : 0)
                    .offset(y: appeared ? 0 : 24)

                    VStack(spacing: 14) {
                        CodeField(code: $code, focused: $codeFocused, busy: busy)
                            .modifier(Shake(trigger: shake))
                            .onChange(of: code) { _, value in
                                error = nil
                                if value.count == 6 { submit() }
                            }

                        if let message = error ?? externalError {
                            Text(message)
                                .font(Theme.sans(14))
                                .foregroundStyle(Theme.hangUp)
                                .multilineTextAlignment(.center)
                                .transition(.opacity.combined(with: .move(edge: .top)))
                        }

                        if DataScannerViewController.isSupported {
                            Button {
                                scanning = true
                            } label: {
                                Label("Scan QR code", systemImage: "qrcode.viewfinder")
                                    .font(Theme.sans(17, .semibold))
                                    .frame(maxWidth: .infinity, minHeight: 54)
                            }
                            .buttonStyle(.glassProminent)
                            .tint(Theme.text)
                            .foregroundStyle(Theme.ink)
                        }
                    }
                    .opacity(appeared ? 1 : 0)

                    Text("Your account stays on the web. This iPhone gets its own key, which you can revoke any time.")
                        .font(Theme.sans(12))
                        .foregroundStyle(Theme.tertiary)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 24)
                }
                .padding(.horizontal, 22)
                .padding(.top, 24)
                .padding(.bottom, 40)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .sensoryFeedback(.error, trigger: shake)
        .sensoryFeedback(.success, trigger: success)
        .sheet(isPresented: $scanning) {
            QRScanner { payload in
                scanning = false
                guard let url = URL(string: payload), url.scheme == "vaani" else {
                    error = "That isn't a Vaani code. Open Vaani on the web and tap Connect iPhone."
                    shake += 1
                    return
                }
                Task {
                    busy = true
                    if let message = await app.handle(url) {
                        error = message
                        shake += 1
                    } else {
                        success += 1
                    }
                    busy = false
                }
            }
            .ignoresSafeArea()
            .presentationDetents([.large])
        }
        .alert("Server", isPresented: $editingServer) {
            TextField("https://vaani-ai-pi.vercel.app", text: $serverText)
                .textInputAutocapitalization(.never)
                .keyboardType(.URL)
            Button("Save") { if let url = URL(string: serverText), url.scheme?.hasPrefix("http") == true { app.server = url } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("For development: the Vaani server this iPhone talks to.")
        }
        .onAppear {
            withAnimation(.smooth(duration: 1.1).delay(0.1)) { appeared = true }
        }
    }

    private func submit() {
        guard !busy else { return }
        busy = true
        codeFocused = false
        Task {
            do {
                try await app.pair(code: code)
                success += 1
            } catch {
                self.error = error.localizedDescription
                shake += 1
                code = ""
                codeFocused = true
            }
            busy = false
        }
    }
}

private struct Step: View {
    let number: Int
    let text: LocalizedStringKey

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 14) {
            Text("\(number)")
                .font(Theme.mono(13, .semibold))
                .foregroundStyle(Theme.ink)
                .frame(width: 24, height: 24)
                .background(Circle().fill(Theme.text))
            Text(text)
                .font(Theme.sans(15))
                .foregroundStyle(Theme.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// Six boxes over one hidden field: fills from the keyboard or a one-time-code suggestion.
struct CodeField: View {
    @Binding var code: String
    var focused: FocusState<Bool>.Binding
    var busy: Bool

    var body: some View {
        ZStack {
            TextField("", text: $code)
                .keyboardType(.numberPad)
                .textContentType(.oneTimeCode)
                .focused(focused)
                .opacity(0.02)
                .onChange(of: code) { _, value in
                    let digits = String(value.filter(\.isNumber).prefix(6))
                    if digits != value { code = digits }
                }
            HStack(spacing: 10) {
                ForEach(0..<6, id: \.self) { i in
                    let chars = Array(code)
                    let digit = i < chars.count ? String(chars[i]) : ""
                    let active = focused.wrappedValue && i == min(chars.count, 5)
                    Text(digit)
                        .font(Theme.mono(28, .medium))
                        .foregroundStyle(Theme.text)
                        .frame(maxWidth: .infinity, minHeight: 62)
                        .glassEffect(.regular.tint(Theme.surface.opacity(0.5)), in: .rect(cornerRadius: 16))
                        .overlay(
                            RoundedRectangle(cornerRadius: 16)
                                .strokeBorder(active ? Theme.live.opacity(0.9) : Theme.hairline, lineWidth: active ? 1.5 : 0.5)
                                .shadow(color: active ? Theme.live.opacity(0.6) : .clear, radius: 8)
                        )
                        .scaleEffect(digit.isEmpty ? 1 : 1.04)
                        .animation(.spring(response: 0.3, dampingFraction: 0.55), value: digit)
                        .overlay {
                            if busy {
                                RoundedRectangle(cornerRadius: 16).fill(.white.opacity(0.04))
                            }
                        }
                }
            }
            .allowsHitTesting(false)
        }
        .contentShape(Rectangle())
        .onTapGesture { focused.wrappedValue = true }
        .overlay(alignment: .trailing) {
            if busy {
                ProgressView().tint(Theme.text).offset(x: 34)
            }
        }
        .accessibilityElement()
        .accessibilityLabel("Pairing code")
        .accessibilityValue(code.isEmpty ? "Empty" : code.map(String.init).joined(separator: " "))
    }
}

/// A horizontal shake when a code is wrong.
struct Shake: ViewModifier {
    var trigger: Int

    func body(content: Content) -> some View {
        content.keyframeAnimator(initialValue: 0.0, trigger: trigger) { view, x in
            view.offset(x: x)
        } keyframes: { _ in
            KeyframeTrack {
                SpringKeyframe(-14, duration: 0.07)
                SpringKeyframe(12, duration: 0.07)
                SpringKeyframe(-8, duration: 0.07)
                SpringKeyframe(5, duration: 0.07)
                SpringKeyframe(0, duration: 0.1)
            }
        }
    }
}

/// The camera, looking for the pairing QR code (VisionKit).
struct QRScanner: UIViewControllerRepresentable {
    var onCode: (String) -> Void

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let vc = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])], qualityLevel: .balanced, isHighlightingEnabled: true)
        vc.delegate = context.coordinator
        try? vc.startScanning()
        return vc
    }

    func updateUIViewController(_ vc: DataScannerViewController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(onCode: onCode) }

    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        let onCode: (String) -> Void
        private var done = false

        init(onCode: @escaping (String) -> Void) { self.onCode = onCode }

        func dataScanner(_ scanner: DataScannerViewController, didAdd items: [RecognizedItem], allItems: [RecognizedItem]) {
            guard !done else { return }
            for case .barcode(let code) in items {
                if let payload = code.payloadStringValue {
                    done = true
                    scanner.stopScanning()
                    onCode(payload)
                    return
                }
            }
        }
    }
}
