# Vaani for iPhone

The morning call, as a native SwiftUI app. At the time you choose, Vaani rings like an alarm (on Silent and through Focus, full screen on the lock screen). Tap **Answer** and she reads your briefing: what needs attention first, your day, your inbox and the weather. The briefing is prepared by Vaani's server a few minutes before the call; the phone only rings and speaks.

- **AlarmKit** for the ring (iOS 26+): scheduled on the phone, so no push service or paid Apple account is needed.
- **AVSpeechSynthesizer** with the best English voice on the phone (Premium, then Enhanced), word-by-word captions, chapters, lock-screen controls.
- **Liquid Glass**, Geist and Orbitron, and the website's graphite orb, which pulses with each spoken word.
- Pairs with your Vaani account with a QR code or six-digit code from the web. The phone gets its own revocable key; your Google login never leaves the server.
- Siri: "Brief me with Vaani".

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

Apps installed with a free Apple account stop opening after 7 days. The app shows the date on its home screen and reminds you the evening before. To renew, plug the phone in and press **Run** in Xcode again; your pairing and settings stay.

## Development

The Xcode project is generated from `project.yml` with [XcodeGen](https://github.com/yonaskolb/XcodeGen): after adding files, run `xcodegen generate` in this folder.

```bash
# Build for the simulator
xcodebuild -project Vaani.xcodeproj -scheme Vaani -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
# Screens with sample data (no server): -screen onboarding | home | call | live
xcrun simctl launch booted com.arpit15006.vaani -demo -screen live
# Pair a simulator build with a local server (debug builds only)
xcrun simctl launch booted com.arpit15006.vaani -pair "vaani://pair?code=123456&server=http://localhost:3000"
```

Fonts: Geist and Orbitron, SIL Open Font License (licences in `Vaani/Resources/Fonts`). The ringtone is synthesised for Vaani.
