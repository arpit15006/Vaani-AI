# Light mode inventory (H-01 option b, Phase 1)

Branch `light-mode`. The dark lock is removed and nothing else has changed. This file lists everything that depends on the appearance, and what goes wrong in Light today.

**How this was checked**
- Every main screen was captured on an iPhone 16 Pro simulator (iOS 27.0) in four configurations: `light`, `light-contrast` (Light + Increase Contrast), `dark` and `dark-contrast`. All four UI test runs passed (key controls present and reachable).
- Screenshots are in `hig-screenshots/<screen>/<config>.png`. They are not committed.
- Contrast was measured on the screenshots: the darkest text pixel against the most common background pixel in the text's box (WCAG formula). Colour tokens were also computed from the asset catalog.
- **Dark is unchanged.** The new `dark` and `dark-contrast` shots were compared pixel by pixel with the dark-locked shots from before (`default.png`, `contrast.png`). Every static screen is identical (0.00% of pixels differ). Differences appear only on animated screens (orb, live call, intro robot, the clock in the greeting).
- Bible references are to `Apple_Design_Bible.md`.

## 0. The dark lock (removed on this branch)

| ID | Where | What it did | Rule |
|---|---|---|---|
| LM-00a | `ios/Vaani/App/VaaniApp.swift:17` | `.preferredColorScheme(.dark)` on the root view | 2.5 "Avoid offering an app-specific appearance setting", "Ensure your app looks good in both modes" |
| LM-00b | `ios/Vaani/Info.plist:79` | `UIUserInterfaceStyle = Dark` | 2.5 |
| LM-00c | `ios/project.yml:37` | The same key in the XcodeGen spec (it generates the plist) | 2.5 |

No sheet, cover, widget, Live Activity or UIKit view sets its own appearance.

## 1. Launch screen

| ID | Where | Light today | Rule |
|---|---|---|---|
| LM-01 | `ios/Vaani/Resources/Assets.xcassets/LaunchBackground.colorset` (one "any" value, rgb 5,5,5), used by `UILaunchScreen` in `project.yml` | The launch screen is near-black. In Light the first screen is white, so the app flashes black on every cold launch. The simulator can't capture the launch screen; this follows from the asset. | 3.8 "Make it nearly identical to the first screen… Match the device's current orientation and appearance mode" |

## 2. Text contrast on light surfaces

Vaani's own colour tokens (Theme.*) all pass in Light and Light + Increase Contrast; see section 6. The failures below all come from **system** text styles (`.secondary`, the text-field placeholder) or from **glass sheets over busy content**.

| ID | Screen | Where | Light | Light + IC | Dark (for comparison) | Screenshot | Rule |
|---|---|---|---|---|---|---|---|
| LM-02 | Settings, Briefing Options, Sound | System `List` section headers and footers ("Ring", "Rings like a WhatsApp call…"), and `LabeledContent` values ("Standard", "Vaani"): `SettingsView.swift:18-60`, `BriefingSettings.swift`, `RingSettings.swift` | **3.44:1** (rgb 138,138,142 on white); row values **3.36:1** | 5.97:1 | 6.27:1 | `settings/light.png` | 2.5 "Aim for sufficient contrast… minimum 4.5:1"; 2.1 |
| LM-03 | People and Briefings empty states | `ContentUnavailableView` descriptions: `PeopleView.swift:52`, `BriefingsView.swift:23` | **3.44:1** | 5.97:1 | 6.34:1 | `people/light.png` | 2.5, 2.1 |
| LM-04 | Call Time sheet, Voice sheet | Section headers over the iOS 26 glass sheet ("Usually call me at", "Days", "Standard · on this iPhone"): `TimeSheet.swift`, `VoicePickerView.swift` | **2.23–3.24:1**; content behind the sheet bleeds through | 4.15–5.54:1 | 5.90:1 | `today-call-time/light.png`, `settings-voice/light.png` | 2.5 (iOS: prefer system background colours for sheets); 2.11 "Regular… use when backgrounds might cause legibility issues" |
| LM-05 | Chat | Composer placeholder "Message Vaani": `ChatView.swift:344` (system placeholder colour) | **1.73:1** | 4.52:1 | 2.45:1 (also fails in Dark; existed before) | `chat/light.png` | 2.5 "Use system views to draw text fields"; 2.1 |
| LM-06 | Live call | "Rishi · Standard" and the faded previous caption behind the reply chips: `CallView.swift` | 1.65:1 | 3.42:1 | 1.76:1 | `call-live/light.png` | This is the crossfade caught part-way through, the same in both appearances. Not light-specific; listed so it isn't mistaken for one. |

## 3. Sheets

| ID | Screen | Where | Light today | Rule |
|---|---|---|---|---|
| LM-07 | Call Time, Voice, New Contact, Ring Sound | Sheets use the system default (since batch 7, F-03). At partial height, iOS 26 draws that as Liquid Glass. | Behind the Call Time sheet, the black weekday circles and the large "06:00" show through as dark smudges under the headers and the time wheel. In Dark the same content is dark-on-dark and barely shows. | 2.5 iOS "Prefer system background colors — the system switches base→elevated automatically for… modal sheets"; 2.11 |

## 4. Decorative artwork (previously left fixed)

| ID | Screens | Where | Light today | Rule |
|---|---|---|---|---|
| LM-08 | Talk, Chat (empty state), incoming and live call, intro page 1 (while the robot loads), About footer dot | **The orb** (`Orb.swift`):<br>• sphere gradient white 0.98 → 0.04 (lines 58-61)<br>• idle halo white (92)<br>• ring stroke white 35% (32)<br>• sheen white 10-25% (71)<br>• highlight white 55% (77)<br>• rim white 12% (82)<br>• shadow black 60%, radius 30, y 18 (83) | A dark bowling ball in a wide grey smudge. The shadow tuned for black reads as dirt on white, and the white halo, rim and sheen vanish. | 2.5 "Icons and images: make sure full-color images look good in both"; 2.7 |
| LM-09 | Chat (Vaani's avatar beside each reply) | `ChatView.swift:610-622`: the same sphere gradient, a white rim at 14% and a white glow at 10% blurred | A small dark ball; its white glow is invisible | 2.5, 2.7 |
| LM-10 | Every tab (backdrop) | `Theme.swift:89` `Backdrop`: a white radial glow at 10% at the top | Invisible on white, which is harmless. The soft top light that gives Dark its depth is simply missing in Light. | 2.5 |
| LM-11 | Intro | Page accent defaults to `.white` (`IntroView.swift:22`). The "studio light" behind the robot is white radial at 20%/4% (`IntroView.swift:187`), with the blue rim at 18% (188). | The studio light is invisible. The black 3D robot still reads well on white, and the blue rim shows as a faint wash. Pages 2 and 3 tint the top with the Answer green and the Attention amber, which still show. | 2.5, 2.7 |
| LM-12 | Intro | The robot hint pill uses `.thinMaterial` over the 3D scene (`IntroView.swift:214`). It appears after a delay, so the screenshots don't show it. | Not captured; check that a light material over the light robot keeps its label readable. | 2.11 "Use vibrant colors on top of materials" |
| LM-13 | About | Creator avatar: a sphere from white 0.55 to 0.05 with white initials (`AboutView.swift:155, 160`), a live-blue glow at 25% (163), and the small orb dot (193) | A dark disc with white "AKP". The initials stay readable (white on dark), but it's the heaviest thing on a light page. The blue glow reads as intended. | 2.5, 2.7 |
| LM-14 | Home Screen widget | `NextCallWidget.swift:247`: a white radial glow at 12% | Invisible on a light widget, which is harmless. The widget's light, dark, tinted and clear support was done in H-01(a); confirm on a device. | 2.5 |
| LM-15 | QR scanner | `ScannerView.swift:42, 131`: black dimming at 62%/60% over the camera; white frame stroke (53) | Draws over the camera feed, not the app background, so it looks the same in either appearance. **Keep.** | 2.11 dimming over bright content |

## 5. Shadows and glows tuned for a dark background

| ID | Where | Light today | Rule |
|---|---|---|---|
| LM-16 | Orb shadow `Orb.swift:83` (black 60%, r30, y18) and halo blur `Orb.swift:52` | The grey smudge under every orb (see LM-08) | 2.5 |
| LM-17 | Call buttons' coloured glows: `CallView.swift:936` (button colour at 45%, r16); end call `TalkView.swift:381` (Hang Up at 40%, r14) | A pink halo round Decline and a pale green round Answer. Softer than in Dark and acceptable, but the glow now reads as a stain rather than light. | 2.5 |
| LM-18 | Small glows: Today status dot `TodayView.swift:193`, pairing digits `OnboardingView.swift:219`, scanner frame `ScannerView.swift:54, 59`, About avatar `AboutView.swift:163` | Barely visible; harmless | — |

## 6. Accent, status colours and WhatsApp on light surfaces

From the asset catalog (Light / Light + Increase Contrast). Every value is at least 4.5:1:

| Token | On page (white) | On cards (surface) | On raised | White text on it as a fill |
|---|---|---|---|---|
| Text | 19.43 / 21.00 | 17.42 / 18.82 | 15.48 / 16.73 | – |
| Secondary | 7.55 / 11.85 | 6.77 / 10.62 | 6.01 / 9.44 | – |
| Tertiary | 6.07 / 9.38 | 5.44 / 8.40 | **4.84** / 7.47 | – |
| Live (blue) | 6.41 / 7.86 | 5.74 / 7.04 | 5.11 / 6.26 | 6.41 / 7.86 |
| Answer (green) | 6.54 / 7.87 | 5.87 / 7.05 | 5.21 / 6.27 | 6.54 / 7.87 |
| Hang Up (red) | 6.59 / 8.41 | 5.91 / 7.54 | 5.25 / 6.70 | 6.59 / 8.41 |
| Attention (amber) | 6.90 / 8.21 | 6.18 / 7.36 | 5.49 / 6.54 | 6.90 / 8.21 |

- **LM-19:** several pairs are under the 7:1 to strive for (bible 2.5), notably Tertiary on raised (4.84) and the status colours on raised (5.1–5.5). All pass 4.5:1, and Increase Contrast lifts them.
- **LM-20, WhatsApp:** the green (`VaaniWhatsApp`, the same in every appearance) is only ever a fill with dark text on it (10.26:1, `PeopleParts.swift:22`) or a tint (`ChatView.swift:800, 821-822`). It is never text, which on white would be 1.99:1. **No change needed.**
- **LM-21, accent:** `AccentColor` already has light, light + IC, dark and dark + IC values; the app tints with `Theme.text`. **No change needed.**
- **LM-22, status meaning:** status is never shown by colour alone. The "On" chip has an icon and a word, the status dot sits beside text, and call states are spelled out ("Your turn", "Incoming call"). **No change needed** (2.1, 2.4).

## 7. Images and icons

| ID | Asset | Light today | Rule |
|---|---|---|---|
| LM-23 | `AppIcon.appiconset` (default, dark and tinted PNGs) | Already has variants for each Home Screen appearance. Layered Icon Composer artwork is still open (L-12). | 2.5 Icons and images |
| LM-24 | `CallKitIcon.imageset` | A template image: the system tints it on the call screen. **No change needed.** | 2.5 "Use SF Symbols / template images that adapt" |
| LM-25 | SF Symbols throughout | They adapt with the colour tokens. **No change needed.** | 2.5 |

## 8. Text on Liquid Glass, materials and artwork in Light

- **LM-26, glass placement:** every Liquid Glass use is on a control: buttons (`.glass`, `.glassProminent`), chips, the chat composer (`ChatView.swift:368`), the Tap to Chat row (`TalkView.swift:352`), the call controls (`CallView.swift:606, 973`) and the tab bar. That's the right layer (2.11). In the Light screenshots, every label on glass reads clearly (dark text on light glass).
- **LM-27, material:** the only material is the intro hint pill (LM-12).
- **LM-28, text over artwork:** none. The caption text sits on the backdrop, not on the orb.

## 9. Outside the app's own appearance

- **LM-29, AlarmKit buttons:** `AlarmScheduler.swift:235-236` sets white text. The system draws the alarm UI on its own tinted buttons, which look the same in either appearance. **No change.**

## Summary

| Kind | Items |
|---|---|
| Must fix for Light | LM-01 (launch flash), LM-02 and LM-03 (system grey text at 3.4:1), LM-04 and LM-07 (glass sheets over busy content), LM-08, LM-09 and LM-16 (orb artwork and shadow) |
| Should fix | LM-05 (placeholder: fails in both appearances, worst in Light), LM-10 and LM-11 (lost top light and studio light), LM-13 (heavy About avatar), LM-17 (glows reading as stains), LM-19 (pairs under 7:1) |
| Check on device | LM-12 (intro hint pill), LM-14 (widget), Live Activity on a light Lock Screen |
| No change needed | LM-15, LM-18, LM-20 to LM-29, and LM-06 (not light-specific) |
