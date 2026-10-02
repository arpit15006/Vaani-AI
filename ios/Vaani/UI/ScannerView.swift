import AVFoundation
import SwiftUI
import VisionKit

/// Scanning the pairing QR code: the camera behind a dark veil, a rounded
/// window in the middle that's the only place it looks, corner brackets and a
/// sweeping line, a torch for dark rooms.
struct ScannerView: View {
    var onCode: (String) -> Void
    var onCancel: () -> Void

    @State private var found = false
    @State private var torch = false
    @State private var sweep = false
    @State private var window: CGRect = .zero
    /// Whether the camera can be used: VisionKit says no until access is granted, so it's asked for here first.
    @State private var available = DataScannerViewController.isAvailable
    @State private var asked = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private let side: CGFloat = 260

    var body: some View {
        GeometryReader { geo in
            let rect = CGRect(x: (geo.size.width - side) / 2, y: geo.size.height * 0.42 - side / 2, width: side, height: side)
            ZStack {
                if available {
                    CameraScanner(regionOfInterest: window, active: !found) { payload in
                        guard !found else { return }
                        withAnimation(.spring(response: 0.35, dampingFraction: 0.6)) { found = true }
                        Task {
                            try? await Task.sleep(for: .milliseconds(650))
                            onCode(payload)
                        }
                    }
                } else {
                    Theme.ink
                }

                // The veil, with the scan window cut out.
                Rectangle()
                    .fill(.black.opacity(0.62))
                    .mask {
                        Rectangle()
                            .overlay(RoundedRectangle(cornerRadius: 30).frame(width: side, height: side).position(x: rect.midX, y: rect.midY).blendMode(.destinationOut))
                            .compositingGroup()
                    }
                    .allowsHitTesting(false)

                // Brackets and the sweeping line.
                ZStack {
                    Brackets()
                        .stroke(found ? Theme.answer : .white, style: StrokeStyle(lineWidth: 4, lineCap: .round, lineJoin: .round))
                        .shadow(color: (found ? Theme.answer : Theme.live).opacity(0.6), radius: 10)
                        .scaleEffect(found ? 0.94 : (sweep ? 1.0 : 1.03))
                    if !found {
                        LinearGradient(colors: [.clear, Theme.live.opacity(0.9), .clear], startPoint: .leading, endPoint: .trailing)
                            .frame(width: side - 40, height: 2)
                            .shadow(color: Theme.live, radius: 8)
                            .offset(y: sweep ? side / 2 - 30 : -side / 2 + 30)
                    } else {
                        Image(systemName: "checkmark")
                            .font(.system(size: 54, weight: .semibold))
                            .foregroundStyle(Theme.answer)
                            .transition(.scale.combined(with: .opacity))
                    }
                }
                .frame(width: side, height: side)
                .position(x: rect.midX, y: rect.midY)
                .allowsHitTesting(false)

            .onAppear {
                window = rect
                // The sweeping line is decoration: with Reduce Motion it stays still.
                if !reduceMotion { withAnimation(.easeInOut(duration: 1.6).repeatForever(autoreverses: true)) { sweep = true } }
            }
            .onChange(of: geo.size) { _, _ in window = rect }
        }
        .ignoresSafeArea()
        .overlay {
        VStack {
            HStack {
                Button(action: onCancel) {
                    Image(systemName: "xmark").scaledSystemFont(17, .semibold).frame(minWidth: 46, minHeight: 46)
                }
                .glassEffect(.regular.interactive(), in: .circle)
                .accessibilityLabel("Close")
                Spacer()
                Button {
                    torch.toggle()
                    setTorch(torch)
                } label: {
                    Image(systemName: torch ? "flashlight.on.fill" : "flashlight.off.fill")
                        .scaledSystemFont(17, .semibold)
                        .foregroundStyle(torch ? Theme.attention : Theme.text)
                        .frame(minWidth: 46, minHeight: 46)
                        .contentTransition(.symbolEffect(.replace))
                }
                .glassEffect(.regular.interactive(), in: .circle)
                .accessibilityLabel(torch ? "Torch off" : "Torch on")
            }
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 20)
            .padding(.top, 16)
            Spacer()
            VStack(spacing: 8) {
                Text(found ? "Got it" : "Scan the code")
                    .font(Theme.sans(24, .semibold))
                    .contentTransition(.opacity)
                Text(available || !asked
                    ? "Open Vaani on the web, go to Morning call, tap Connect iPhone, and point here."
                    : "The camera isn't available. Allow it in Settings, or type the six digits instead.")
                    .font(Theme.sans(15))
                    .foregroundStyle(Theme.secondary)
                    .multilineTextAlignment(.center)
                if !available, asked, AVCaptureDevice.authorizationStatus(for: .video) == .denied {
                    Button {
                        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                    } label: {
                        Text("Open Settings").font(Theme.sans(15, .semibold)).frame(minHeight: 44)
                    }
                    .buttonStyle(.glass)
                    .padding(.top, 6)
                }
            }
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 20)
            .padding(.vertical, 16)
            // A dimming layer under the words: the camera behind them can be bright (HIG 2.11). Over a
            // white scene the grey line is then 5.9:1 (it was 2.5:1 on the veil alone).
            .background(RoundedRectangle(cornerRadius: 24, style: .continuous).fill(.black.opacity(0.6)))
            .padding(.horizontal, 16)
            .padding(.bottom, 40)
        }
    }
        }
        .background(Theme.ink)
        .sensoryFeedback(.success, trigger: found)
        .onDisappear { setTorch(false) }
        .task {
            // First time: the camera prompt, then the scanner.
            if AVCaptureDevice.authorizationStatus(for: .video) == .notDetermined {
                _ = await AVCaptureDevice.requestAccess(for: .video)
            }
            asked = true
            available = DataScannerViewController.isAvailable
        }
    }

    private func setTorch(_ on: Bool) {
        guard let device = AVCaptureDevice.default(for: .video), device.hasTorch, (try? device.lockForConfiguration()) != nil else { return }
        device.torchMode = on ? .on : .off
        device.unlockForConfiguration()
    }
}

/// Four rounded corners of a square.
private nonisolated struct Brackets: Shape {
    func path(in r: CGRect) -> Path {
        let arm: CGFloat = 38
        let radius: CGFloat = 30
        var p = Path()
        // Top left
        p.move(to: CGPoint(x: r.minX, y: r.minY + arm + radius))
        p.addLine(to: CGPoint(x: r.minX, y: r.minY + radius))
        p.addQuadCurve(to: CGPoint(x: r.minX + radius, y: r.minY), control: CGPoint(x: r.minX, y: r.minY))
        p.addLine(to: CGPoint(x: r.minX + radius + arm, y: r.minY))
        // Top right
        p.move(to: CGPoint(x: r.maxX - radius - arm, y: r.minY))
        p.addLine(to: CGPoint(x: r.maxX - radius, y: r.minY))
        p.addQuadCurve(to: CGPoint(x: r.maxX, y: r.minY + radius), control: CGPoint(x: r.maxX, y: r.minY))
        p.addLine(to: CGPoint(x: r.maxX, y: r.minY + radius + arm))
        // Bottom right
        p.move(to: CGPoint(x: r.maxX, y: r.maxY - radius - arm))
        p.addLine(to: CGPoint(x: r.maxX, y: r.maxY - radius))
        p.addQuadCurve(to: CGPoint(x: r.maxX - radius, y: r.maxY), control: CGPoint(x: r.maxX, y: r.maxY))
        p.addLine(to: CGPoint(x: r.maxX - radius - arm, y: r.maxY))
        // Bottom left
        p.move(to: CGPoint(x: r.minX + radius + arm, y: r.maxY))
        p.addLine(to: CGPoint(x: r.minX + radius, y: r.maxY))
        p.addQuadCurve(to: CGPoint(x: r.minX, y: r.maxY - radius), control: CGPoint(x: r.minX, y: r.maxY))
        p.addLine(to: CGPoint(x: r.minX, y: r.maxY - radius - arm))
        return p
    }
}

/// VisionKit's scanner, looking for QR codes only inside `regionOfInterest`.
private struct CameraScanner: UIViewControllerRepresentable {
    var regionOfInterest: CGRect
    /// Scanning until a code is found.
    var active = true
    var onCode: (String) -> Void

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let vc = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])], qualityLevel: .balanced, recognizesMultipleItems: false, isHighFrameRateTrackingEnabled: true, isPinchToZoomEnabled: true, isGuidanceEnabled: false, isHighlightingEnabled: false)
        vc.delegate = context.coordinator
        return vc
    }

    func updateUIViewController(_ vc: DataScannerViewController, context: Context) {
        if regionOfInterest != .zero, vc.regionOfInterest != regionOfInterest { vc.regionOfInterest = regionOfInterest }
        // Started once it's on screen (starting it before then can fail silently).
        if active, !vc.isScanning {
            DispatchQueue.main.async { try? vc.startScanning() }
        }
    }

    static func dismantleUIViewController(_ vc: DataScannerViewController, coordinator: Coordinator) {
        vc.stopScanning()
    }

    func makeCoordinator() -> Coordinator { Coordinator(onCode: onCode) }

    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        let onCode: (String) -> Void
        private var done = false

        init(onCode: @escaping (String) -> Void) { self.onCode = onCode }

        func dataScanner(_ scanner: DataScannerViewController, didAdd items: [RecognizedItem], allItems: [RecognizedItem]) {
            guard !done else { return }
            for case .barcode(let code) in items {
                if let payload = code.payloadStringValue, payload.hasPrefix("vaani://") {
                    done = true
                    scanner.stopScanning()
                    onCode(payload)
                    return
                }
            }
        }
    }
}
