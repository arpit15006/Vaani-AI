# HIG audit: Vaani for iPhone

Phase 2. Every screen in `APP_INVENTORY.md` was checked against `HIG_CHECKLIST.md`, which was built from `Apple_Design_Bible.md`. No code has been changed yet.

**Severity:** Critical = accessibility blocker, data loss, or a privacy or permission violation · High = a broken platform convention, or missing Dark Mode or Dynamic Type support · Medium = an inconsistency or a weaker component choice · Low = polish.

Findings marked **⚠︎ Needs your OK** would noticeably change how the app looks or flows. They won't be touched without your approval.

Contrast figures below are computed from `Shared/Theme.swift`. ink = (5,5,5), raised = (28,28,28), tertiary = (115,115,115).

---

## Critical

### C-01 · Dynamic Type is capped on core screens
- **Severity:** Critical · **Screens:** Call, Talk, Intro, Onboarding
- **Where:** `ios/Vaani/UI/CallView.swift:50` (`...xxxLarge`), `ios/Vaani/UI/Tabs/TalkView.swift:64` (`...xxxLarge`), `ios/Vaani/UI/IntroView.swift:67` (`...xxLarge`), `ios/Vaani/UI/OnboardingView.swift:45` (`...accessibility1`)
- **What's wrong:** People who use accessibility text sizes (AX1–AX5) get smaller text than they asked for on the call screen and the Talk tab, which are the app's two main experiences. The Intro stops scaling at xxLarge.
- **Rule:** 2.1 Accessibility › Vision: "Support larger text sizes. Let people enlarge text by at least 200%". 2.17 Typography › Supporting Dynamic Type: "Make your layout adapt to all font sizes. Test with Larger Accessibility Text Sizes."
- **Fix:** Remove the caps. At accessibility sizes, let the middle region scroll and stack the controls (`@Environment(\.dynamicTypeSize).isAccessibilitySize`), as the bible suggests: "Consider adjusting layout at large sizes — stacked layouts…".
- [x] **Fixed (batch 1):** caps removed in Call, Talk, Intro and Onboarding; at accessibility sizes those fixed screens scroll (`scrollsAtAccessibilitySizes`), the intro hero shrinks and titles wrap; `Theme.sans` now scales along the matching text style's curve (`relativeTo:`).

### C-02 · White label on WhatsApp green fails contrast (1.98:1)
- **Severity:** Critical · **Screens:** People, Conversation detail, Call recap
- **Where:** `ios/Vaani/UI/PeopleParts.swift:17-21` (`WhatsAppButton`)
- **What's wrong:** "Send on WhatsApp" and "Send the confirmation" are 14 pt semibold white text on (37,211,102). That's **1.98:1** against a required 4.5:1, which is hard to read for low-vision users, in bright light, and with Increase Contrast on.
- **Rule:** 2.1 Accessibility: "Meet color contrast minimums… Up to 17 pt — All — 4.5:1".
- **Fix:** Keep the green (it's WhatsApp's recognisable colour) but use the near-black ink label, which gives about 10:1. Or use a darker green asset with an Increase Contrast variant.
- [x] **Fixed (batch 1):** the 14 pt semibold label is regular-weight text under 18 pt, so 4.5:1 applies. Dark ink on the unchanged WhatsApp green (37,211,102) gives **10.28:1**. That passes 4.5:1, and 7:1 for Increase Contrast, so the brand green stays exactly as it is. The chat card's paper-plane glyph also uses ink.

---

## High

### H-01 · Dark-only app with hard-coded colours; no light or Increase Contrast variants ⚠︎ Needs your OK
- **Severity:** High · **Screens:** All
- **Where:** `ios/Vaani/Info.plist:79-80` (`UIUserInterfaceStyle = Dark`), `ios/Vaani/App/VaaniApp.swift:12` (`.preferredColorScheme(.dark)`), `ios/Shared/Theme.swift:8-18` (`Color(red:green:blue:)`), `AccentColor.colorset` (one value)
- **What's wrong:** The app ignores the system appearance. Every colour is a fixed RGB value with no light variant and no Increase Contrast variant, and the accent colour has a single value.
- **Rule:** 2.5 Dark Mode: "In rare cases, use only a dark appearance — e.g., immersive media viewing so the UI recedes"; "Avoid hard-coded or non-adapting colors." 2.4 Color: "For custom colors, supply light and dark variants plus an increased-contrast option for each. Even if your app ships in a single appearance mode, provide both light and dark colors to support Liquid Glass adaptivity."
- **Fix (two options):**
  - **(a) Minimum.** Move every Theme colour into asset-catalog colour sets with dark, light and high-contrast variants, keeping the current dark look as the default. The app stays dark, but the colours adapt to Increase Contrast and the HIG's colour rule is met.
  - **(b) Full.** Also drop the dark lock so the app follows the system appearance. That needs a light palette designed for it, which is a visible change.
  - I recommend (a) now and (b) as a separate project.
- [x] **Fixed (batch 2), option (a):** 17 colours in `ios/Shared/Colors.xcassets` (compiled into the app and the widget extension), each with light, dark, light Increase Contrast and dark Increase Contrast variants. `Theme` reads them by name. `AccentColor` has the same four variants. Interface fills (row backgrounds, chips, separators, code blocks) are tokens now (`rowFill`, `fill`, `hairline`). The orb, glows and the scanner's dimming are artwork and stay the same in every appearance. Every text colour is at least 4.5:1 on every surface in all four modes (computed). The app stays dark in-app. **The widget and Live Activity now fully follow the system appearance:** the widget supports full colour (light and dark), accented (clear and tinted Home Screens, with `widgetAccentable` groups and a tile-less mark) and vibrant (Lock Screen and StandBy); the Live Activity's Lock Screen uses the light/dark assets. Previews were added for every widget family and for the Live Activity's Lock Screen and Dynamic Island. **Not yet seen on a device or in the canvas.**
- **Planned follow-up, option (b):** let the app follow the system light/dark setting (drop `UIUserInterfaceStyle = Dark` and `.preferredColorScheme(.dark)`). The light palette already exists in the assets; it needs a design pass in light mode, including the orb, the backdrop glow and the launch colour.

### H-02 · Tertiary text is below 4.5:1
- **Severity:** High · **Screens:** All (section labels, footers, field labels, captions)
- **Where:** `ios/Shared/Theme.swift:14` (`tertiary` 0.45). It's used in `Eyebrow` (`Theme.swift:107-114`, 11 pt), field labels (`PeopleParts.swift:479`, `RingSettings.swift:30,45,86`), footers (`SettingsView.swift:214`), Talk control labels (`TalkView.swift:400`), and more.
- **What's wrong:** It reaches 4.30:1 on the page background and **3.59:1** on raised surfaces, at 11–13 pt.
- **Rule:** 2.1: "Up to 17 pt — All — 4.5:1"; "If default colors don't meet minimum contrast, at least provide a higher-contrast scheme when Increase Contrast is on."
- **Fix:** Raise tertiary to about 0.55 grey (≥ 4.5:1 on raised) in the new colour asset, with a lighter Increase Contrast variant. The look barely changes.
- [x] **Fixed (batch 2):** tertiary is now 138 grey in dark mode (≥ 4.94:1 on every surface; was 3.59), 178 in Increase Contrast (7.3:1), and 98 / 70 in light (≥ 4.83:1 / 7.48:1).

### H-03 · Icon and code text don't scale with Dynamic Type
- **Severity:** High · **Screens:** All, plus the widget
- **Where:** 44 `.system(size:)` calls, e.g. `TodayView.swift:161,236,298`, `ChatView.swift:136,358,383`, `SettingsView.swift:43,80`, `CallView.swift:916,954`, `NextCallWidget.swift:199-223`. Also `Theme.mono` (`Theme.swift:28-30`) for code in chat and the character counter.
- **What's wrong:** Fixed point sizes ignore the text-size setting, so meaningful icons (send, mic, chevrons, call controls) stay small while their labels grow. The widget's text is fixed.
- **Rule:** 2.17: "Increase the size of meaningful interface icons as font size increases (SF Symbols scale automatically)." 5.10 Widgets: "widgets support Dynamic Type sizes Large to AX5 when you use Font (system) or custom(_:size:)."
- **Fix:** Replace `.system(size:)` with text-style fonts (`.font(.body)`, `.imageScale`) or `@ScaledMetric` sizes, and make `Theme.mono` use `.system(.body, design: .monospaced)`. The look stays the same at the default size.
- [x] **Fixed (batch 2):** 39 icon fonts now use `scaledSystemFont` (an `@ScaledMetric` size relative to the matching text style), and their circle containers use minimum frames so they grow too. `Theme.mono` uses the monospaced text style. The four call controls (Answer, Decline, End and the round call buttons) keep a fixed size, like the Phone app's (2.17: "Prioritize important content when responding to text-size changes"); their labels scale.

### H-04 · Fixed frames crop text at large sizes
- **Severity:** High · **Screens:** New contact, Ring message, Briefings history
- **Where:** `PeopleParts.swift:484` and `RingSettings.swift:62` (`.frame(height: 48)` on text fields), `BriefingsView.swift:244` (`DayBadge` 46×46 holding 10 and 20 pt text)
- **What's wrong:** At large text sizes the text is clipped or overlaps.
- **Rule:** 2.10 Layout: "Be prepared for text-size changes (Dynamic Type)… let rows/containers grow so text isn't cropped or overlapping."
- **Fix:** Use `minHeight` instead of a fixed height, and `@ScaledMetric` for the badge size.
- [x] **Fixed (batch 2):** the text fields use `minHeight` plus vertical padding; `DayBadge` uses an `@ScaledMetric` side.

### H-05 · Selected state isn't exposed to VoiceOver on custom choices
- **Severity:** High · **Screens:** Briefings, Voice picker, Ring sound picker
- **Where:** `BriefingSettings.swift:79-92` (snooze minutes have no `.isSelected`), `VoicePickerView.swift:100-140, 170-193` (selection shown only by a checkmark image), `RingSettings.swift:164-186` (same)
- **What's wrong:** VoiceOver users can't tell which option is chosen. Sighted users see it only through fill or colour.
- **Rule:** 2.1: "Describe your interface and content for VoiceOver." 2.4: "Don't rely solely on color to differentiate objects…".
- **Fix:** Add `.accessibilityAddTraits(isChosen ? .isSelected : [])`, and hide the decorative checkmark image from VoiceOver.
- [x] **Fixed (batch 2):** `.isSelected` on the snooze minutes and on the voice and sound rows; decorative checkmark and play images are hidden from VoiceOver; the rows have hints.

### H-06 · Repeating and decorative motion ignores Reduce Motion
- **Severity:** High · **Screens:** Scanner, Call (ringing), Intro, Call (attention), Smart wake
- **Where:** `ScannerView.swift:73` (endless sweep), `CallView.swift:936` (endless Answer pulse), `IntroView.swift:126,146` (parallax and scale on page swipe), `CallView.swift:873-898` (attention cards slide in, staggered), `SmartWakeCard.swift:17` (pulsing symbol)
- **What's wrong:** These animations keep running when Reduce Motion is on. Orb, Chat and the typing dots already handle it.
- **Rule:** 2.1: "Respond to Reduce Motion by reducing automatic and repetitive animations (zooming, scaling, peripheral motion)… Replace x-, y-, z-axis transitions with fades."
- **Fix:** Read `accessibilityReduceMotion` in each: stop the repeating sweep and pulse, swap slide and scale for fades, and drop the parallax.
- [x] **Fixed (batch 2):** the scanner sweep and the Answer pulse don't run with Reduce Motion, attention cards fade without sliding, the smart wake symbol doesn't pulse, and the intro's parallax and scale are off (the fade remains).

### H-07 · Liquid Glass on content cards ⚠︎ Needs your OK
- **Severity:** High · **Screens:** Today, Briefings, Settings, Chat, Call, Intro, Onboarding
- **Where:** `Shared/Theme.swift:97` (`Card`), `BriefingsView.swift:200`, `CallView.swift:824,850,893`, `IntroView.swift:237,299`, `OnboardingView.swift:217`, `SettingsView.swift:102`, `SmartWakeCard.swift:69`, `TodayView.swift:117,280`, `ChatView.swift` (`ChangeCard`, `WhatsAppCard`, suggestions)
- **What's wrong:** Informational cards, part of the content, use `.glassEffect`. Glass is meant for the control layer that floats above content.
- **Rule:** 2.11 Materials: "Don't use Liquid Glass in the content layer (e.g., app backgrounds) — use standard materials. Exception: transient interactive controls in the content layer (sliders, toggles) take on Liquid Glass while active." "Use Liquid Glass effects sparingly."
- **Fix:** Give `Card` and the other content cards a standard material (`.regularMaterial` or `.thickMaterial`) or the secondary grouped background. Keep glass on real controls (composer, call buttons, toolbar items). The cards would look flatter, without glass refraction.
- [x] **Fixed (batch 3):** a new `cardBackground(cornerRadius:tint:)` draws content cards as a flat surface, optionally tinted. It replaces glass on `Card` and 14 content cards (smart wake, sample data, banners, call question, confirm, recap, attention, intro cards, onboarding steps, briefing exchanges, chat change card). The intro hint over the 3D robot uses `.thinMaterial`. Glass stays only on controls: buttons, chips, the chat composer, call controls, scanner buttons and links.

### H-08 · The three-page intro shows on every launch ⚠︎ Needs your OK
- **Severity:** High · **Screen:** Launch
- **Where:** `ios/Vaani/App/VaaniApp.swift:40-41, 54-58` ("every time the app opens"), `IntroView.swift:3`
- **What's wrong:** You have to skip the intro every time you open the app before you can use it.
- **Rule:** 3.16 Onboarding: "Make a separate tutorial optional. If skipped at first launch, don't present it again on subsequent launches; make it findable later." 3.8 Launching: "Launch instantly". 2.3 Branding: "Avoid using a launch screen as a branding opportunity."
- **Fix:** Show it on first launch only, store that it was seen, and add "Show the introduction" in Settings › About.
- [x] **Fixed (batch 3):** shown until it's finished or skipped once (`vaani.introSeen`), never again on later launches; Settings › About has "Show the Introduction" (a full-screen cover).

### H-09 · The time sheet doesn't follow sheet conventions
- **Severity:** High · **Screen:** Today › Time sheet
- **Where:** `TimeSheet.swift:16` (a drawn capsule pretending to be a grabber), `TimeSheet.swift:13-101` (no navigation bar, title, Cancel or Done; Save is at the bottom of the scroll)
- **What's wrong:** The fake grabber doesn't respond to taps or VoiceOver. There's no Cancel. The task isn't titled in a toolbar.
- **Rule:** 4.38 Sheets: "Include a grabber in resizable sheets — tap cycles detents; works with VoiceOver (prefersGrabberVisible)"; "Single-view sheets: Cancel on the leading edge of the top toolbar; Done on the trailing edge." 3.13 Modality: "Make the modal's task easy to identify — title".
- **Fix:** Wrap the sheet in a `NavigationStack` titled "Call Time", with Cancel (leading) and Save (trailing, `.confirmationAction`). Use `.presentationDragIndicator(.visible)` and remove the drawn capsule.
- [x] **Fixed (batch 3):** `NavigationStack` titled "Call Time", with Cancel (`.cancellationAction`) and Save (`.confirmationAction`); the system grabber (`.presentationDragIndicator(.visible)`); the drawn capsule and the bottom Save button removed; the presets expose `.isSelected`.

---

## Medium

### M-01 · Custom capsule rows instead of the system segmented control ⚠︎ Needs your OK
- **Where:** `BriefingSettings.swift:24-40` (length), `:79-95` (snooze), `RingSettings.swift:87-109` (Rings as), `SettingsView.swift:295-320` (Speed)
- **Rule:** 4.45: "Use for closely related choices affecting an object, state, or view"; "Prefer system components" (How to use, item 3). 2.3: "Express your brand with familiar components."
- **Fix:** Use `Picker(...).pickerStyle(.segmented)`. That fixes VoiceOver for free, but it changes the capsules' look.
- [x] **Fixed (batch 4):** Length, snooze minutes, Rings As and Speed are system segmented `Picker`s (selection is announced by VoiceOver automatically). When Call mode isn't available, Rings As shows "Alarm" as a value with the reason in the footer.

### M-02 · Switches outside list rows
- **Where:** `TodayView.swift:136` (Morning call), `BriefingSettings.swift:170-183` (`ToggleRow` in a card), `TimeSheet.swift:36`
- **Rule:** 4.49: "Use the switch style only in a list row"; "Outside lists, use a button that behaves like a toggle, not a switch".
- **Fix:** Put these in `Form`/`List` sections (together with M-03), or use a toggle-style button for the Today header.
- [x] **Fixed (batch 4):** the Briefing options and the time sheet are list sections now, so their switches sit in list rows. Today's Morning Call is a toggle-style button (`.toggleStyle(.button)`, On or Off with a phone symbol).

### M-03 · Settings built from custom cards instead of a grouped list ⚠︎ Needs your OK
- **Where:** `SettingsView.swift:15-56`, `RingSettings.swift:16-68`, `BriefingSettings.swift:19-123`
- **Rule:** 4.10: "Choose a table/list style that fits your data and platform — iOS/iPadOS grouped style". 2.3: "Express your brand with familiar components. If customizing, preserve familiar sizing, placement, and behavior."
- **Fix:** Rebuild Settings and the Briefing options as `Form` with grouped sections, keeping the Vaani colours and font. This is a visible change.
- [x] **Fixed (batch 4):** Settings is a grouped `List`: Ring, Briefing, Voice, This iPhone and About, with the Sound page and Briefing Options as pushed pages and About behind a disclosure row. Vaani's font, backdrop, row fill and accent are kept. The same `BriefingOptionsSections` appear at the top of the Briefings page.

### M-04 · Actions available only through hidden gestures
- **Where:** `PeopleParts.swift:201-203` and `PeopleView.swift:173` (remove a contact only by touch and hold), `BriefingsView.swift:50-52` (delete a briefing only by swipe)
- **Rule:** 2.1: "Offer alternatives to gestures… offer both 'Edit and tap to delete' and 'Swipe to delete.'" 4.17: "Always make context menu items available in the main interface too".
- **Fix:** Add an Edit button (`EditButton`/edit mode) to Briefings, and a visible remove control (or an Edit mode) for contacts.
- [x] **Fixed (batch 5):** Briefings uses `.onDelete` (swipe, or Edit then tap to delete) with an Edit button in the toolbar. People has Edit/Done on the contacts section, showing a labelled 44 pt remove button on each person; touch and hold still works, and VoiceOver has a Remove action.

### M-05 · Times are always 12-hour with "AM/PM", whatever the locale
- **Where:** `TodayView.swift:197-202, 392-399` (`CallTime.spoken`), `TimeSheet.swift:39`, `SmartWakeCard.swift:105`
- **Rule:** 2.10 Layout › Adaptability: "Locale features: LTR/RTL layout, date/time/number formatting, font variation, text length".
- **Fix:** Format times with `Date.FormatStyle` (`.hour().minute()`) so 24-hour regions get 24-hour times.
- [x] **Fixed (batch 5):** `CallTime.spoken` and Today's big time use the locale's clock (`Date.FormatStyle`; AM/PM only where the locale or the 24-Hour Time setting uses it). The time sheet's example follows it too.

### M-06 · Button labels mix sentence case and title case
- **Where (examples):** "Test call", "Hear today's briefing now", "Open Vaani on the web", "Check again" (`TodayView.swift`); "Tap to talk" (`TalkView.swift:318`); "Play it again", "Delete all saved briefings" (`BriefingsView.swift`); "Scan QR code", "Get started" (`OnboardingView.swift`, `IntroView.swift`); "Keep it", "Move it" (`PeopleParts.swift`). These sit next to title-case labels such as "Open Settings", "From Contacts" and "Send on WhatsApp".
- **Rule:** 4.16: "Use text when a short label is clearer — a few words, title-style capitalization, ideally starting with a verb". 2.18: "Adopt capitalization rules and apply them consistently."
- **Fix:** Title case for every button label ("Test Call", "Tap to Talk", "Get Started", "Keep It").
- [x] **Fixed (batch 5):** 20 button labels changed to title case (e.g. Test Call, Hear Today's Briefing Now, Check Again, Try Again, Tap to Talk / Talk Again, Tap to Chat, Play It Again, Delete All Saved Briefings, Scan QR Code, Get Started, Keep It / Move It, Call Me at…, Send the Confirmation, Draft Reply, Type a Number, Play Now). Status labels stay in sentence case.

### M-07 · Tap targets under 44 pt
- **Where:** `CallView.swift:854-866` (`RowButton` minHeight 36), `IntroView.swift:53` (Skip, 36 pt), `TodayView.swift:236-238` (chip remove, 28×28)
- **Rule:** 4.16: "Hit region of at least 44x44 pt". 2.1: "iOS, iPadOS — 44x44 pt default".
- **Fix:** Give each at least 44 pt of tappable area (`.frame(minHeight: 44)` or a larger `contentShape`), keeping the visual size.
- [x] **Fixed (batch 5):** `RowButton` and Skip keep their 36 pt capsules inside a 44 pt tap target; the schedule chip's remove button is a 44 pt target with the chip still 28 pt tall. Skip is also no longer tappable or read out while it's hidden on the last page.

### M-08 · Text smaller than 11 pt
- **Where:** `VoicePickerView.swift:113`, `BriefingsView.swift:238`, `VaaniWidgets/CallLiveActivity.swift:36,100`, `VaaniWidgets/NextCallWidget.swift:133`
- **Rule:** 2.17: "iOS, iPadOS — 17 pt default — 11 pt minimum". 5.10: "Avoid very small fonts — use 11 points or larger."
- **Fix:** Raise to 11 pt minimum (`.caption2`).
- [x] **Fixed (batch 5):** the five 10 pt texts are now 11 pt.

### M-09 · Rows truncate to one line
- **Where:** `BriefingsView.swift:149-150`, `PeopleParts.swift:130,134,197-198`, `CallView.swift:843-844, 887`
- **Rule:** 2.17: "Keep text truncation to a minimum… use as many lines as needed".
- **Fix:** At accessibility sizes allow 2–3 lines (`lineLimit(isAccessibilitySize ? 3 : 1)`) and stack the trailing items.
- [x] **Fixed (batch 5):** a new `rowLineLimit` keeps one line (or two) normally and removes the limit at accessibility sizes: briefing history rows, conversation rows, contact chips, call cards and attention cards.

### M-10 · Chat hides the tab bar ⚠︎ Needs your OK
- **Where:** `ChatView.swift:50` (`.toolbar(.hidden, for: .tabBar)`)
- **Rule:** 4.30 Tab bars: "Keep the tab bar visible across sections — exception: a temporary modal covering it."
- **Fix:** Keep the tab bar visible in Chat. The composer would sit above it.
- [x] **Fixed (batch 5):** the tab bar stays visible in Chat. The composer is a `safeAreaBar`, so it sits above the tab bar and the messages scroll clear of both.

### M-11 · The tab bar minimises on scroll, with no bottom accessory ⚠︎ Needs your OK
- **Where:** `RootTabView.swift:34` (`.tabBarMinimizeBehavior(.onScrollDown)`)
- **What's wrong:** The minimised tab button floats over the last rows (seen in the conversation-detail screenshots).
- **Rule:** 4.30 iOS: "With an attached accessory (e.g., Music's MiniPlayer), you can minimize the tab bar and move the accessory inline when people scroll down".
- **Fix:** Remove the minimise behaviour (the default keeps the full bar), or add a real bottom accessory.
- [x] **Fixed (batch 5):** minimise-on-scroll removed. Checked by code: conversation detail, People, Briefings and Settings are standard `ScrollView`/`List`s, so they get the tab bar's safe-area inset automatically; Chat's composer is a `safeAreaBar`, so content insets are adjusted; Talk lays out inside the safe area. **To confirm on a device:** the bottom of a long conversation scrolls fully clear of the tab bar.

### M-12 · A preview button nested inside a row button
- **Where:** `VoicePickerView.swift:100-140` (the inner "Preview" `Button` sits inside the row's `Button`)
- **Rule:** 2.1: "Let people use Voice Control — label interface elements appropriately"; "Support mobility-related assistive technologies… Test and label elements."
- **Fix:** Make the row a single control with a separate accessibility action "Preview", or lay out the two buttons side by side, not nested.
- [x] **Fixed (batch 5):** the voice row is now two sibling buttons in an `HStack` with `.buttonStyle(.borderless)`: choose (with `.isSelected` and a hint) and a separate 44 pt "Preview".

### M-13 · The new-contact sheet's primary action is at the bottom
- **Where:** `PeopleParts.swift:457-467` (Add at the bottom), `:441` (`.namePhonePad` on the Name field)
- **Rule:** 4.38: "Single-view sheets: Cancel on the leading edge of the top toolbar; Done on the trailing edge." 4.50: "Choose a keyboard matching the content type".
- **Fix:** Move "Add" to the trailing `.confirmationAction` toolbar item, and use the default keyboard with `.name` for the Name field.
- [x] **Fixed (batch 5):** Add is a `.confirmationAction` toolbar item (disabled until ready) next to Cancel; the Name field uses the default keyboard with `.name` content type.

### M-14 · No String Catalog (not internationalised)
- **Where:** The whole app (no `.xcstrings`)
- **Rule:** 2.9 Inclusion › Languages: "Internationalize (handle other languages and regions) then localize".
- **Fix:** Add `Localizable.xcstrings` so SwiftUI string literals are extracted. Translations can come later.
- [x] **Fixed (batch 5):** `Vaani/Resources/Localizable.xcstrings` added, with `SWIFT_EMIT_LOC_STRINGS` and `LOCALIZATION_PREFERS_STRING_CATALOGS` on. Strings are extracted at build time; translations are a later step.

### M-15 · Purpose strings aren't complete, active sentences
- **Where:** `ios/Vaani/Info.plist`: camera ("Scan the pairing code shown in Vaani on the web.", imperative), microphone (starts with the fragment "So you can talk…", and is long)
- **Rule:** 2.13 Privacy: "Write a clear purpose string (usage description): brief, complete sentence; specific; sentence case; active voice; ending period… ✗ 'Turn on microphone access.' (imperative, no justification)".
- **Fix:**
  - Camera: "Vaani uses the camera to scan the pairing code shown on the web."
  - Microphone: "Vaani uses the microphone so you can talk with her on the morning call and in Talk. Nothing is recorded."
- [x] **Fixed (batch 5):** camera: "Vaani uses the camera to scan the pairing code shown in Vaani on the web." Microphone: "Vaani uses the microphone so you can talk with her on the morning call and in Talk. She listens only during a conversation, and nothing is recorded." Speech: "Vaani uses speech recognition on your iPhone to understand your answers on the call. Nothing you say is recorded or stored." (`project.yml` and `Info.plist`)

---

## Low

| ID | Finding | Where | Rule | Fix |
|---|---|---|---|---|
| L-01 ✅ (batch 6: icons hidden in attention cards and Smart Wake; section, sound and checkmark icons done in batches 2 and 4) | Decorative symbols read by VoiceOver | `BriefingSettings.swift:157`, `RingSettings.swift:170`, `CallView.swift:880`, `SmartWakeCard.swift:14` | 2.1 "Describe your interface and content for VoiceOver" | `.accessibilityHidden(true)` on decorative icons |
| L-02 ✅ (batch 6: Regular) | Thin and Light weights | `TodayView.swift:150` (Thin, 84 pt), `NextCallWidget.swift:162,174` (Light) | 2.17 "Avoid light font weights… avoid Ultralight, Thin, Light, especially at small sizes" | Regular or Medium |
| L-03 ✅ (batch 6: stays until the call comes or you leave Today) | Test-call message disappears after 20 s | `TodayView.swift:338` | 2.1 "Minimize time-boxed interface elements. Prefer dismissing views with an explicit action rather than auto-dismiss timers." | Keep it until the next action |
| L-04 ✅ (batch 6: `UIPageControl`, tap or scrub; VoiceOver reads the page) | Custom page dots in Intro | `IntroView.swift:73-82` | 4.34 page controls; "Prefer system components" | `TabView(.page)` with the system page indicator |
| L-05 ✅ (batch 6: secondary label colour) | Red reused for weekday labels | `BriefingsView.swift:239` | 2.4 "Avoid using the same color to mean different things." | Secondary label colour |
| L-06 ✅ (batch 6: "Open Settings" and "Get a Premium Voice in Settings" buttons. iOS has no public link to Spoken Content, so they open Settings and the path stays in the text) | Describes a Settings path instead of linking to it | `SettingsView.swift:278`, `VoicePickerView.swift:35` | 2.18 "provide a direct link or button rather than describing its location" | An "Open Settings" button next to the text |
| L-07 ✅ (batch 6: "Briefings") | Title "Your briefings" doesn't match the tab "Briefings" | `BriefingsView.swift:88` | 2.18 "Use possessive pronouns sparingly. 'Favorites' beats 'Your Favorites.'" | Title "Briefings" |
| L-08 ✅ (batch 6: title "Fri 2 Oct") | Detail screens without a navigation title | `BriefingsView.swift:227` (`CallDetailView`) | 4.26 "Provide a useful title for each window" | Short date title |
| L-09 ✅ (batch 6: selectable briefing transcript and conversation bubbles) | Transcripts not selectable | `BriefingsView.swift:182-187`, `PeopleParts.swift` (`Bubble`) | 4.19 "Let people select and copy noneditable text when useful" | `.textSelection(.enabled)` |
| L-10 ✅ (batch 6) | Widget description doesn't start with a verb | `NextCallWidget.swift:14` | 5.10 "Write a succinct description starting with an action verb" | "See when Vaani calls next and what needs your attention." |
| L-11 ✅ (batch 6: "Play Briefing") | App Shortcut title isn't a verb phrase | `CallIntents.swift:81` ("Morning briefing") | 6.1 "title-style capitalization, begin with a verb… maximum three words" | "Play Briefing" |
| L-12 ⏳ Open: needs layered artwork from you | App icon is flat PNGs; no clear variants | `AppIcon.appiconset` | 2.2 "layers give the most control"; appearances include clear light and dark | Icon Composer layered icon (needs artwork, see Suggestions) |
| L-13 ✅ (batch 6: 14 pt) | Live Activity Lock Screen margin is 16 pt | `CallLiveActivity.swift:113` | 5.4 "Use standard margins (14 points) to align with notifications" | 14 pt |
| L-14 ✅ (batch 4: Settings › Briefing Options is pushed in place) | "Briefing options" in Settings jumps to another tab | `SettingsView.swift:74-77` | 1.1 Flexibility "Preserve a person's context"; 4.30 tab bars for navigation | Push the options in place, or label it "Opens Briefings" |

---

## Summary

### By severity

| Severity | Count |
|---|---|
| Critical | 2 |
| High | 9 |
| Medium | 15 |
| Low | 14 |
| **Total** | **40** |

### By topic

| Topic | Critical | High | Medium | Low | Total |
|---|---|---|---|---|---|
| Accessibility (Dynamic Type, VoiceOver, contrast, motion, targets) | 2 | 5 | 4 | 2 | 13 |
| Color and Dark Mode | – | 1 | – | 1 | 2 |
| Typography | – | – | 1 | 1 | 2 |
| Materials (Liquid Glass) | – | 1 | – | – | 1 |
| Launching and onboarding | – | 1 | – | 1 | 2 |
| Modality and sheets | – | 1 | 1 | – | 2 |
| Controls (segmented, toggles, lists) | – | – | 3 | – | 3 |
| Navigation (tab bar, titles) | – | – | 2 | 2 | 4 |
| Writing | – | – | 1 | 3 | 4 |
| Layout and locale | – | – | 2 | – | 2 |
| Privacy (purpose strings) | – | – | 1 | – | 1 |
| System experiences (widget, Live Activity, shortcuts, icon) | – | – | – | 4 | 4 |

### Needs your OK before I change it
H-01 (colour system; option a or b), H-07 (no glass on content cards), H-08 (intro once, not on every launch), M-01 (system segmented controls), M-03 (Settings as a grouped list), M-10 (tab bar visible in Chat), M-11 (stop minimising the tab bar).

Everything else keeps Vaani's look and only fixes accessibility, conventions or wording.

---

## Outside the bible
These are in the app but the bible doesn't cover them (their pages weren't in the source). I'm flagging them, not inventing guidance:
- **AlarmKit** (alarm-style morning call, `Alarm/AlarmScheduler.swift`)
- **CallKit and VoIP push** incoming-call UI (`Alarm/CallManager.swift`)
- **Speech recognition and synthesis**, and **Siri** (only App Shortcuts are covered; the Siri page isn't in the source)
- **Generative AI / third-party AI voice** (ElevenLabs) (the Technologies › Generative AI page isn't included)
- **Third-party deep links** (WhatsApp `wa.me`), and a **3D web scene in the intro** (`SplineRobot`, WKWebView); Web views are covered only briefly
- **Launch screens** and **VoiceOver** detail pages (referenced but not provided)

## Suggestions (no specific rule to cite, so not planned)
- Design an Icon Composer layered icon (needs artwork from you).
- Support Assistive Access (2.1 describes it; it's optional work).

---

## Follow-up findings (after the final report)

### F-01 · Custom fonts ignored Bold Text · High (Dynamic Type and text accessibility)
- **Where:** `Shared/Theme.swift` (`sans`, `display`: `Font.custom(...).weight(_)`)
- **Rule:** 2.17 "Implement accessibility features — Dynamic Type and Bold Text ('Applying custom fonts to text')". 2.3 "Consider a custom font… supports Bold Text and Dynamic Type."
- [x] **Fixed (batch 7):** `Theme.legible` draws Geist and Orbitron one weight step heavier when Bold Text is on (Regular→Semibold, Medium/Semibold→Bold, Bold→Heavy, Heavy→Black). `BoldTextAware` at the app, widget and Live Activity roots reads `legibilityWeight` and rebuilds the views when it changes. System fonts (symbols, monospaced) follow Bold Text on their own. DEBUG builds have `-boldText YES` for screenshot tests.

### F-02 · Scanner instructions unreadable over a bright camera · High (contrast)
- **Where:** `ios/Vaani/UI/ScannerView.swift` (instructions over the 62% black veil)
- **Rule:** 2.1 "4.5:1"; 2.11 "add a dark dimming layer" when content behind is bright.
- **Worst case:** a white scene behind the veil is (97,97,97); the secondary text was **2.46:1**.
- [x] **Fixed (batch 7):** a 60% black dimming layer under the text block, giving **5.9:1** for the secondary line and over 14:1 for the title over a white scene.

### F-03 · Sheets on ultra-thin material · High (contrast)
- **Where:** Call Time (`TodayView.swift`), New Contact (`PeopleView.swift`), Voice (`SettingsView.swift`) presented with `.presentationBackground(.ultraThinMaterial)`
- **Rule:** 2.11 "Use vibrant colors on top of materials… Avoid quaternary on thin and ultraThin"; "thicker materials… give better contrast for text".
- **Worst case:** the white Test Call button behind a medium-height sheet shows through, so secondary text is **2.78:1** and tertiary **2.03:1**.
- [x] **Fixed (batch 7):** the custom background is removed. The system sheet background adapts its luminosity for legibility (2.11, regular glass).

### F-04 · Tertiary labels under the brightest glow on the call screen · Medium (contrast)
- **Where:** `ios/Vaani/UI/CallView.swift` (the "Saved on your iPhone" and voice labels at the top)
- **Worst case:** the backdrop glow at 1.4× brightens the top centre to (40,40,40); tertiary there is **4.27:1**.
- [x] **Fixed (batch 7):** these two labels use the secondary colour (5.84:1 worst case).
