# Vaani iPhone app inventory

Phase 1 of the HIG pass. This describes the app as it is; no code was changed.

## Platform and stack

| | |
|---|---|
| Targets | **Vaani** (iOS app) and **VaaniWidgets** (WidgetKit extension: a widget and a Live Activity) |
| Devices | **iPhone only** (`TARGETED_DEVICE_FAMILY = 1`), **portrait only** (`UISupportedInterfaceOrientations`) |
| Minimum deployment | **iOS 26.0** (`ios/project.yml`) |
| UI framework | **SwiftUI** throughout; UIKit only through representables (`CNContactPickerViewController`, `DataScannerViewController`, `WKWebView`) |
| Project | XcodeGen (`ios/project.yml` generates `Vaani.xcodeproj`) |
| Appearance | **Dark only**: `UIUserInterfaceStyle = Dark` (`Vaani/Info.plist:79`) plus `.preferredColorScheme(.dark)` (`Vaani/App/VaaniApp.swift:12`) |
| Localisation | English only; no String Catalog (`.xcstrings`) or `.strings` files |

## Screens and views

| Screen | File | How it's reached |
|---|---|---|
| App root (intro overlay, onboarding or tabs, call cover) | `Vaani/App/VaaniApp.swift` (`RootView`) | Launch |
| Intro (three pages, shown on **every** launch) | `Vaani/UI/IntroView.swift` (+ `SplineRobot.swift`, a WKWebView 3D robot) | Overlay on launch |
| Onboarding / pairing | `Vaani/UI/OnboardingView.swift` | When not paired |
| QR scanner | `Vaani/UI/ScannerView.swift` | Full-screen cover from Onboarding |
| Tab bar (Today, Briefings, Talk, People, Settings) | `Vaani/UI/RootTabView.swift` | When paired |
| Today | `Vaani/UI/Tabs/TodayView.swift` | Tab 1 |
| Smart wake card | `Vaani/UI/SmartWakeCard.swift` | On Today when relevant |
| Time sheet (time, days, per-day times) | `Vaani/UI/TimeSheet.swift` | Sheet from Today |
| Briefings (settings and history) | `Vaani/UI/Tabs/BriefingsView.swift` | Tab 2 |
| Briefing options card | `Vaani/UI/BriefingSettings.swift` (`BriefingCard`) | Top of Briefings |
| Briefing detail | `BriefingsView.swift` (`CallDetailView`) | Push from Briefings |
| Talk (voice orb) | `Vaani/UI/Tabs/TalkView.swift` (+ `Orb.swift`) | Tab 3 (centre) |
| Chat | `Vaani/UI/Tabs/ChatView.swift` | Push from Talk ("Tap to chat") |
| People (conversations, contacts) | `Vaani/UI/Tabs/PeopleView.swift`, `Vaani/UI/PeopleParts.swift` | Tab 4 |
| Conversation detail | `PeopleParts.swift` (`OutboundCallDetail`) | Push from People |
| Contact picker | `PeopleParts.swift` (`ContactPicker`, system `CNContactPickerViewController`) | Sheet from People |
| New contact | `PeopleParts.swift` (`NewContactSheet`) | Sheet from People |
| Settings | `Vaani/UI/Tabs/SettingsView.swift` | Tab 5 |
| Ring card and sound picker | `Vaani/UI/RingSettings.swift` (`RingCard`, `RingSoundPicker` sheet) | Settings |
| Voice picker | `Vaani/UI/VoicePickerView.swift` | Sheet from Settings |
| About | `Vaani/UI/AboutView.swift` | Push from Settings |
| Call screen (ringing, live briefing, recap) | `Vaani/UI/CallView.swift` | Full-screen cover when a call starts |
| Widget (small, medium, accessory circular, rectangular, inline) | `VaaniWidgets/NextCallWidget.swift` | Home and Lock Screen |
| Live Activity (Lock Screen, Dynamic Island) | `VaaniWidgets/CallLiveActivity.swift`, `Shared/CallActivity.swift` | During a call |

## Components in use

| Component | Where (examples) | Notes |
|---|---|---|
| Tab bar (`TabView` with the `Tab` API) | `RootTabView.swift:16-34` | 5 tabs, SF Symbols, `.tabBarMinimizeBehavior(.onScrollDown)`, badge on People |
| Navigation stacks and bars | Each tab | Large titles on Today, Briefings, People, Settings; Talk hides its bar; Chat hides the **tab bar** (`ChatView.swift:50`) |
| Lists | Briefings, People, VoicePicker, RingSoundPicker | `.scrollContentBackground(.hidden)` with custom row backgrounds |
| Custom cards (`Card`) | `Shared/Theme.swift:89-99` and most screens | `.glassEffect` (Liquid Glass) on content cards |
| Sheets | TimeSheet, NewContactSheet, VoicePicker, RingSoundPicker, ContactPicker | Custom detents, `.ultraThinMaterial` background, corner radius 32 |
| Full-screen covers | CallView, ScannerView | |
| Confirmation dialogs (action sheets) | Delete all briefings (`BriefingsView.swift:97`), Unpair (`SettingsView.swift:65`), dev-server pairing (DEBUG) | |
| Alerts | Dev server editor (DEBUG only, `OnboardingView.swift`) | |
| Buttons | System `.glass`/`.glassProminent` styles plus a custom `PressStyle` (`Theme.swift:118`) | Many custom capsule buttons |
| Custom segmented controls (rows of capsule buttons) | Briefing length (`BriefingSettings.swift:24`), snooze minutes (`:79`), Rings as (`RingSettings.swift:87`), Speed (`SettingsView.swift:295`), weekday picker (`TodayView.swift:266`) | No system `Picker(.segmented)` |
| Toggles (switch style) | Today header (`TodayView.swift:136`), Briefing ToggleRows (`BriefingSettings.swift:170`), TimeSheet (`TimeSheet.swift:36`) | Inside cards, not list rows |
| Menu with Picker | Section rules (`BriefingSettings.swift:55`) | |
| Date pickers | TimeSheet wheel and compact per-day pickers | |
| Text fields | Chat composer, NewContactSheet, Ring message, pairing code (`CodeField`) | Fixed heights in places |
| Context menu | ContactChip remove (`PeopleParts.swift:201`) | Only way to remove a contact visually |
| Swipe actions | Briefing delete (`BriefingsView.swift:50`) | Only way to delete a single briefing |
| `ContentUnavailableView` | Briefings and People empty states | |
| Progress views | Buttons and loading rows | |
| Page indicator (custom capsules) | Intro (`IntroView.swift:73`) | Not `UIPageControl` |
| Links | WhatsApp buttons, web links | |
| WKWebView | `SplineRobot.swift` (intro hero) | |
| Custom drawing (`Canvas`, `TimelineView`) | Orb, VaaniMark, typing dots, captions | |

## System features

| Feature | Where |
|---|---|
| Permissions | Microphone (`AVAudioApplication.requestRecordPermission`: `Listener.swift:40`, `AppState.swift:343` when Call mode is chosen), Speech recognition (`Listener.swift:49`), Camera (`ScannerView.swift:136`, first scan), AlarmKit (`AlarmScheduler.swift:225`, from the "Allow" button), Contacts (system picker, no permission needed) |
| Purpose strings | `Info.plist`: NSMicrophoneUsageDescription, NSSpeechRecognitionUsageDescription, NSCameraUsageDescription, NSAlarmKitUsageDescription |
| Alarms | AlarmKit (`Alarm/AlarmScheduler.swift`) |
| CallKit / VoIP push | `Alarm/CallManager.swift`, `UIBackgroundModes: voip` |
| Live Activities | ActivityKit (`CallActivityController.swift`, `CallLiveActivity.swift`) |
| Widgets | WidgetKit (`NextCallWidget.swift`), App Group snapshot (`Shared/WidgetSnapshot.swift`) |
| App Intents and App Shortcuts | `Alarm/CallIntents.swift` (`PlayBriefingIntent`, `VaaniShortcuts`, a single App Shortcut) |
| Background tasks | `.backgroundTask(.appRefresh)` (`VaaniApp.swift:29`), audio background mode |
| Audio | AVAudioSession wrapper (`Voice/AppAudio.swift`), speech synthesis (`BriefingPlayer.swift`, `CloudSynthesizer.swift`), speech recognition (`Listener.swift`, `LiveListener.swift`) |
| Haptics | `.sensoryFeedback` (success, error, selection, impact) across screens |
| Keychain | `Core/Keychain.swift` (pairing token) |
| Deep links | `vaani://` (`onOpenURL`), `INStartCallIntent` user activity |
| Onboarding | Intro (every launch) plus pairing onboarding |
| Settings | In-app Settings tab; no Settings bundle |
| Search, drag and drop, iCloud, Sign in with Apple, payments | Not used |

## Assets

| Asset | State |
|---|---|
| App icon | `AppIcon.appiconset`: `AppIcon-1024.png`, `AppIcon-Dark.png`, `AppIcon-Tinted.png` (flat PNGs; no layered Icon Composer file, no clear variants) |
| Accent colour | `AccentColor.colorset`: a single universal near-white (0.98); no dark, light or high-contrast variants |
| Launch | `LaunchBackground.colorset` via `UILaunchScreen` |
| Colours | **Hard-coded** in `Shared/Theme.swift:8-18` (`Color(red:green:blue:)`), with no asset-catalog colour sets, no light variants and no Increase Contrast variants. Extra hard-coded colours: WhatsApp green (`PeopleParts.swift:21`, `ChatView.swift:791`), `Color(white:)` gradients (`ChatView.swift`) |
| Fonts | Custom **Geist** (body, via `Font.custom(_:size:)`, which scales relative to Body) and **Orbitron** (wordmark), bundled in `Resources/Fonts`; `Theme.mono` uses `.system(size:)` (doesn't scale); **44** `.system(size:)` calls for icons and widget text (don't scale) |
| Symbols | SF Symbols throughout; custom `VaaniMark` drawn in `Canvas` |
| Images | `CallKitIcon.imageset`; Spline robot loaded from the web |
| Sounds | `vaani-ring.caf`, `vaani-glass.caf`, `vaani-pulse.caf`, `vaani-sunrise.caf` |
