# Vaani for iPhone

The morning call, as a native SwiftUI app. At the time you choose, Vaani rings like an alarm (on Silent and through Focus, full screen on the lock screen). Tap **Answer** and she reads your briefing: what needs attention first, your day, your inbox and the weather. The briefing is prepared by Vaani's server a few minutes before the call; the phone only rings and speaks.

- **AlarmKit** for the ring (iOS 26+): scheduled on the phone, so no push service or paid Apple account is needed.
- **AVSpeechSynthesizer** with the best English voice on the phone (Premium, then Enhanced), word-by-word captions, chapters, lock-screen controls.
- **Liquid Glass**, Geist and Orbitron, and the website's graphite orb, which pulses with each spoken word.
- Pairs with your Vaani account with a QR code or six-digit code from the web. The phone gets its own revocable key; your Google login never leaves the server.
- Siri: "Brief me with Vaani".
- **Two ring styles.** *Alarm* (AlarmKit: rings on Silent and through Focus) or *Call* (a real iOS call screen via CallKit, woken by a PushKit VoIP push from the server, with a backup alarm 3 minutes later if the call can't be heard). Call mode needs an active paid developer membership (uncomment the entitlements block in `project.yml`) and the `APNS_*` keys on the server; until then the Call option is disabled and Alarm is used.
- **A conversation, not a recording.** Before the greeting she asks "Ready, or shall I call back in ten minutes?" (a snooze rings back with a freshly prepared briefing). After it: "Quick, the usual, or all the details?" ("quick, skip the weather" works). At the end: "Anything you'd like me to do?". "Reply to Priya that I'll send it by noon" becomes a draft you approve with one tap after the call. Every question can be answered by voice (on-device speech recognition, only right after she asks) or with a button, and has a default if you say nothing.
- **A live agent on the call.** After the briefing (or by cutting in during it, just by talking) you can ask anything or have her do it, with the same tools as the chat: calendar, Gmail, contacts, web search, weather, memories. Her answer streams in sentence by sentence; a slow look-up says what it's doing. Every change is read back and made only when you say yes. The microphone stays open with echo cancellation, and her own words are filtered out, so talking over her stops her. "Repeat that", "skip", "slower" and "bye" are handled on the phone.
- **After the call:** drafts to approve, Join for the next meeting, Open or Draft reply for the emails that matter.
- **Live Activity** on the lock screen and in the Dynamic Island during the call (chapter, caption, progress, pause / next / end), and a **widget** for the home and lock screens (next call, today's top attention item, Play now).
- **Per-day times** (6:00 on weekdays, 8:30 on Saturdays) and **smart wake**: if tomorrow's first meeting leaves under an hour after the call, the app offers to call earlier that day only.
- **Offline-ready and history.** The briefing is downloaded just before the call (best effort: iOS picks the moment) and kept on the phone, so the call still plays on weak Wi-Fi. Past calls are kept with everything she said; delete one, or all of them, to free space.
- A three-page intro every launch, with the 3D robot from the website (Spline's web runtime in a transparent web view) that follows the phone's tilt.

## Run it on your iPhone (free Apple account)

1. Open `Vaani.xcodeproj` in Xcode 26 or later.
2. Select the **Vaani** target → **Signing & Capabilities** → **Team**: choose your Personal Team (add your Apple ID under Xcode → Settings → Accounts if it isn't there).
   If Xcode says the bundle identifier is taken, change `com.arpit15006.vaani` to something unique.
3. Plug in your iPhone, enable **Developer Mode** (Settings → Privacy & Security), pick it as the run destination and press **Run**.
4. First launch on the phone: Settings → General → VPN & Device Management → trust your developer certificate.
5. In Vaani on the web: **Agent** tab → **Morning call** → **Connect iPhone**, then scan the code in the app.
6. Pick a time, then **Test call**: lock the phone and it rings in 8 seconds.

For the most natural voice, download a Premium English voice (Settings → Accessibility → Spoken Content → Voices → English), then pick it in the app.

### The 7-day limit

Apps installed with a free Apple account stop opening after 7 days (a paid developer account makes it a year). To renew, plug the phone in and press **Run** in Xcode again; your pairing and settings stay.

## Development

The Xcode project is generated from `project.yml` with [XcodeGen](https://github.com/yonaskolb/XcodeGen): after adding files, run `xcodegen generate` in this folder.

```bash
# Build for the simulator
xcodebuild -project Vaani.xcodeproj -scheme Vaani -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
# Screens with sample data (no server): -screen onboarding | home | call | live | scan (add -scrollTo briefing|history)
xcrun simctl launch booted com.arpit15006.vaani -demo -screen live
# Pair a simulator build with a local server (debug builds only)
xcrun simctl launch booted com.arpit15006.vaani -pair "vaani://pair?code=123456&server=http://localhost:3000"
```

Two targets: **Vaani** (the app) and **VaaniWidgets** (the widget and the call's Live Activity), sharing `Shared/` and the App Group `group.com.arpit15006.vaani` (free accounts can use one). If you change the bundle identifier, change the group in `project.yml` to match.

Fonts: Geist and Orbitron, SIL Open Font License (licences in `Vaani/Resources/Fonts`). The ringtone is synthesised for Vaani.
