import AlarmKit
import AVFoundation
import CallKit
import PushKit
import SwiftUI

/// The morning call as a real phone call: a PushKit VoIP push from Vaani's
/// server wakes the app, CallKit shows the system call screen ("Vaani",
/// Answer/Decline, Recents), and on Answer the call's conversation
/// (CallSession) runs in the call's own audio. A backup alarm three minutes later covers a call that
/// couldn't be heard (calls, unlike alarms, respect Silent and Focus).
@MainActor
@Observable
final class CallManager: NSObject {
    static let shared = CallManager()

    private(set) var activeCall: UUID?
    private(set) var callID: String?
    /// The conversation on the answered call.
    private(set) var session: CallSession?
    private(set) var answered = false
    /// Apple gave this phone a VoIP push token: calls can reach it (needs a paid developer membership).
    private(set) var canRingAsCall = UserDefaults.standard.string(forKey: "vaani.voipToken") != nil

    /// Set by AppState: talking to the server with the paired token.
    var api: () -> VaaniAPI? = { nil }

    private let provider: CXProvider
    private let controller = CXCallController()
    private var registry: PKPushRegistry?
    private var audioActive = false
    private var unansweredTimer: Task<Void, Never>?

    private static let backupKey = "vaani.backupAlarmID"
    private static let tokenKey = "vaani.voipToken"

    override private init() {
        provider = CXProvider(configuration: Self.configuration())
        super.init()
        provider.setDelegate(self, queue: .main)
    }

    private static func configuration() -> CXProviderConfiguration {
        let config = CXProviderConfiguration()
        config.supportsVideo = false
        config.maximumCallGroups = 1
        config.maximumCallsPerCallGroup = 1
        config.supportedHandleTypes = [.generic]
        config.includesCallsInRecents = true
        config.ringtoneSound = RingPreferences.sound.file
        config.iconTemplateImageData = UIImage(named: "CallKitIcon")?.pngData()
        return config
    }

    /// After the sound changes in settings.
    func refreshRingtone() {
        provider.configuration = Self.configuration()
    }

    /// Registers for VoIP pushes. Called at launch, including when a push launches the app.
    func start() {
        guard registry == nil else { return }
        let r = PKPushRegistry(queue: .main)
        r.delegate = self
        r.desiredPushTypes = [.voIP]
        registry = r
    }

    /// Sends the saved token again (after pairing, or if an earlier upload failed).
    func uploadToken() async {
        guard let token = UserDefaults.standard.string(forKey: Self.tokenKey), let api = api() else { return }
        await api.registerVoip(token: token, env: Self.apnsEnvironment)
    }

    /// Xcode-installed builds use Apple's development push service; App Store and TestFlight use production.
    static var apnsEnvironment: String {
        #if DEBUG
        "development"
        #else
        "production"
        #endif
    }

    // MARK: Hanging up

    func hangUp() {
        guard let call = activeCall else { return }
        controller.request(CXTransaction(action: CXEndCallAction(call: call))) { _ in }
    }

    private func finishCall(reason: CXCallEndedReason?) {
        if let call = activeCall, let reason { provider.reportCall(with: call, endedAt: .now, reason: reason) }
        unansweredTimer?.cancel()
        session?.end()
        activeCall = nil
        audioActive = false
    }

    // MARK: Incoming

    private func reportIncoming(id: String, completion: PushCompletion) {
        let uuid = UUID()
        activeCall = uuid
        callID = id
        session = nil
        answered = false
        let update = CXCallUpdate()
        update.remoteHandle = CXHandle(type: .generic, value: "Vaani")
        update.localizedCallerName = "Vaani"
        update.hasVideo = false
        update.supportsHolding = false
        update.supportsGrouping = false
        update.supportsDTMF = false
        provider.reportNewIncomingCall(with: uuid, update: update) { [weak self] error in
            // PushKit's completion may be called from any thread.
            completion.run()
            if error != nil { Task { @MainActor in self?.activeCall = nil } }
        }
        // Backup: if this call can't be heard (Silent, Focus), an alarm rings three minutes later.
        let backup = Self.backupID
        Task { try? await AlarmBook.scheduleTest(id: backup, at: Date().addingTimeInterval(180)) }
        // Unanswered after 45 seconds: a missed call in Recents, like any other.
        unansweredTimer = Task { [weak self] in
            try? await Task.sleep(for: .seconds(45))
            guard let self, !Task.isCancelled, !self.answered, self.activeCall == uuid else { return }
            self.finishCall(reason: .unanswered)
        }
    }

    private static var backupID: UUID {
        if let s = UserDefaults.standard.string(forKey: backupKey), let id = UUID(uuidString: s) { return id }
        let id = UUID()
        UserDefaults.standard.set(id.uuidString, forKey: backupKey)
        return id
    }

    private func answer() {
        answered = true
        unansweredTimer?.cancel()
        try? AlarmManager.shared.cancel(id: Self.backupID)
        // A voice call's audio: CallKit activates it and routes it to the earpiece (Speaker is one tap away).
        try? AVAudioSession.sharedInstance().setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetoothHFP])
        CallRequest.post(test: callID == "test", callKit: true, callID: callID)
        let s = CallSession(test: callID == "test", callID: callID == "today" ? nil : callID, callKit: true, api: api())
        // She's done (or you said goodbye): hang up a moment later, like a person would.
        s.onEnd = { [weak self] in Task { try? await Task.sleep(for: .seconds(1)); self?.hangUp() } }
        self.session = s
        Task {
            await s.connect()
            if s.isReady {
                if audioActive { s.start() }
            } else {
                try? await Task.sleep(for: .seconds(2))
                hangUp()
            }
        }
    }
}

extension CallManager: PKPushRegistryDelegate {
    nonisolated func pushRegistry(_ registry: PKPushRegistry, didUpdate credentials: PKPushCredentials, for type: PKPushType) {
        let token = credentials.token.map { String(format: "%02x", $0) }.joined()
        MainActor.assumeIsolated {
            UserDefaults.standard.set(token, forKey: Self.tokenKey)
            self.canRingAsCall = true
            Task { await self.uploadToken() }
        }
    }

    nonisolated func pushRegistry(_ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload, for type: PKPushType, completion: @escaping () -> Void) {
        let id = (payload.dictionaryPayload["id"] as? String) ?? "today"
        let done = PushCompletion(run: completion)
        // iOS requires every VoIP push to show a call right away, or it stops delivering them.
        MainActor.assumeIsolated {
            self.reportIncoming(id: id, completion: done)
        }
    }
}

extension CallManager: CXProviderDelegate {
    nonisolated func providerDidReset(_ provider: CXProvider) {
        MainActor.assumeIsolated { self.finishCall(reason: nil) }
    }

    nonisolated func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
        MainActor.assumeIsolated { self.answer() }
        action.fulfill()
    }

    nonisolated func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        MainActor.assumeIsolated { self.finishCall(reason: nil) }
        action.fulfill()
    }

    nonisolated func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
        MainActor.assumeIsolated {
            self.audioActive = true
            if let s = self.session, s.isReady { s.start() }
        }
    }

    nonisolated func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
        MainActor.assumeIsolated { self.audioActive = false }
    }
}

/// PushKit's completion handler isn't marked Sendable, but Apple allows calling it from any thread.
nonisolated struct PushCompletion: @unchecked Sendable {
    let run: () -> Void
}
