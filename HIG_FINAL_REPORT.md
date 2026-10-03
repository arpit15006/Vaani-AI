# HIG final report: Vaani for iPhone

The HIG pass is complete. Every change traces to a finding in `HIG_AUDIT_REPORT.md`, which cites a rule in `Apple_Design_Bible.md`. **39 of 40 findings are fixed**; one is open (L-12, which needs artwork).

**How it was verified:** after every batch, the iOS app and widget extension were built (`xcodebuild`) and the web test suite was run (661 tests, all passing; the iOS project has no unit-test target). Contrast was computed from the colour assets. Asset compilation was checked with `assetutil` (all 17 colours, with 4 variants each, are in both the app and the widget bundle). **Follow-up:** the app was then run on an **iPhone 16 Pro simulator (iOS 27.0)**; no iOS 26 runtime is installed on this Mac, and the iOS 26 app runs unchanged on 27. A new UI test target walks every main screen in five configurations and saves screenshots to `hig-screenshots/` (see **Simulator screenshots** below). The real-device checklist at the end still applies (widgets, Live Activity, VoiceOver, haptics and audio can't be judged from screenshots).

| Batch | Findings | Commit |
|---|---|---|
| Baseline | Checklist, inventory, audit | `0a8d091` |
| 1 · Critical | C-01, C-02 | `be2a05c` |
| 2 · High (accessibility and colour) | H-01(a), H-02, H-03, H-04, H-05, H-06 | `956c6a6` |
| 3 · High (conventions) | H-07, H-08, H-09 | `27f8be0` |
| 4 · Medium (controls and Settings) | M-01, M-02, M-03, L-14 | `c3d469c` |
| 5 · Medium (rest) | M-04 to M-15 | `681ab1c` |
| 6 · Low | L-01 to L-11, L-13 | `ab0f4b8` |
| Final | Text-only segments on Rings As (4.45), this report | `11c73e5` |
| 7 · Follow-up | F-01 Bold Text, F-02 to F-04 contrast on non-solid backgrounds | `a9eb11b` |
| 8 · Simulator review | S-01 to S-07 (below), UI test target, screenshot script | `ae1ebef` |
| 9 · Light mode (H-01 b), branch `light-mode` | Phase 1 inventory, Phase 2 proposal (`LIGHT_MODE_INVENTORY.md`, `LIGHT_MODE_PROPOSAL.md`) | `83a5e70`, `a641be3` |
| 9.1 · Light: launch and text | C1 launch colour; C2 list text (`VaaniListSecondary`); C4 placeholder (`VaaniPlaceholder`) | `940cc62` |
| 9.2 · Light: sheets | C3 solid system background in Light, glass kept in Dark | `940cc62` |
| 9.3 · Light: artwork | Pearl orb, chat avatar, About portrait and credit dot; softer call-button glows; blue top light and intro studio light; "working" shimmer, scanner, call glyphs and widget glow into colour sets; the temporary switch removed; appearance-switch UI test | (this commit) |
| 9.4 · Light: call screen | Incoming and live call stay dark in both appearances | (this commit) |

---

## What changed, by topic

### Accessibility
- **Dynamic Type has no caps anywhere** (Call, Talk, Intro, Onboarding). At accessibility sizes the one-screen layouts scroll instead (`scrollsAtAccessibilitySizes`).
- `Theme.sans` and `Theme.display` scale along the matching text style's curve.
- **Icons scale with text.** 39 icon fonts became `scaledSystemFont` (`@ScaledMetric`), and their containers grow with them. The call controls stay fixed like the Phone app's (2.17 "Prioritize important content"); their labels scale.
- **Text never clips or truncates at large sizes.** Fields use `minHeight`; badges and rows wrap (`rowLineLimit`).
- **Contrast:** every text colour is ≥ 4.5:1 on every surface in all four modes (tertiary was 3.59:1). WhatsApp buttons are dark on WhatsApp green, 10.28:1 (was 1.98:1).
- **VoiceOver:**
  - Selected state is exposed on every custom choice; segmented pickers announce it themselves.
  - Decorative icons are hidden; rows have hints; there's a Remove action on contacts.
  - The voice row has separate choose and preview buttons.
  - The intro's page control reads its page, and the hidden Skip button isn't reachable.
- **Reduce Motion:** the scanner sweep, the Answer pulse, the Smart Wake pulse, the attention-card slide and the intro parallax all stop or become fades.
- **Tap targets ≥ 44 pt** everywhere, with visual sizes kept.
- **No hidden-gesture-only actions:** Edit and Delete for briefings; Edit and remove for contacts.
- **No timed UI:** the test-call note stays until the call comes.

### Colour and Dark Mode
- `Shared/Colors.xcassets` has 17 colours, each with light, dark, light Increase Contrast and dark Increase Contrast variants, compiled into the app and the widget. `AccentColor` has the same four.
- Interface fills (rows, chips, separators, code blocks) are tokens.
- The app stays dark in-app (option a).
- **The widget follows the system appearance:**
  - Full colour in light and dark.
  - Accented (clear and tinted Home Screens): `widgetAccentable` groups and a tile-less mark.
  - Vibrant (Lock Screen and StandBy).
- **The Live Activity follows the system appearance:** its Lock Screen uses the light/dark colours, and the Dynamic Island uses the dark ones.
- Previews were added for every widget family and for the Live Activity's Lock Screen and Dynamic Island.
- Red no longer means two things.

### Typography
- Minimum text size is 11 pt (five places were 10 pt).
- No Thin or Light weights.
- Monospaced text uses the text style.

### Materials
- Content cards are solid (`cardBackground`).
- Liquid Glass stays only on controls: buttons, chips, composer, call controls, scanner buttons and links.
- The intro hint over the 3D robot uses `.thinMaterial`.

### Launching and onboarding
- The intro shows on the first launch only. Settings › About has "Show the Introduction".

### Modality and sheets
- Time sheet: "Call Time" title, Cancel and Save in the toolbar, the system grabber, and list sections.
- New contact: Add is in the toolbar.

### Controls
- **System segmented controls** for Length, Snooze, Rings As and Speed.
- **Switches only in list rows.** Today's Morning Call is a toggle button.
- **Settings is a grouped list:** Ring, Briefing, Voice, This iPhone, About. The Sound page and Briefing Options are pushed in place.
- The Briefing options are list sections on the Briefings page too.

### Navigation
- The tab bar is always visible (including Chat) and no longer minimises on scroll.
- The briefing detail has a title.

### Writing
- Button labels are in title case throughout.
- "Briefings" title.
- "Open Settings" buttons next to the Settings paths.
- Widget description starts with a verb; the App Shortcut is "Play Briefing".

### Layout and locale
- Call times follow the locale's 12- or 24-hour clock.
- `Localizable.xcstrings` (String Catalog) with string extraction on.

### Privacy
- Camera, microphone and speech purpose strings are now complete, active sentences.

### System experiences
- Live Activity Lock Screen margin is 14 pt.

---

## Bold Text (follow-up F-01)

`Font.custom` doesn't follow Bold Text, so Geist and Orbitron ignored it. Now `Theme.legible` draws them one weight step heavier while Bold Text is on (Regular→Semibold, Medium/Semibold→Bold, Bold→Heavy, Heavy→Black). `BoldTextAware` at the app, widget and Live Activity roots reads `legibilityWeight` and rebuilds the views when the setting changes. System fonts (all SF Symbols and the monospaced text) follow Bold Text on their own. Checked in the `bold` screenshots.

## Text on non-solid backgrounds

Worst cases computed against WCAG AA (4.5:1 for text under 18 pt), with the colour assets in dark mode.

| Where | Background | Worst case | Fix? |
|---|---|---|---|
| Talk and call screens, top centre | Backdrop glow at 1.4× (40,40,40) | secondary 5.84, tertiary **4.27** | **Fixed (F-04):** the two tertiary labels there use secondary |
| QR scanner instructions | Camera behind a 62% black veil; a white scene gives (97,97,97) | secondary **2.46** | **Fixed (F-02):** a 60% dimming layer under the text (2.11), now 5.9:1 |
| Sheets (Call Time, New Contact, Voice) | `.ultraThinMaterial` over a white button | secondary **2.78**, tertiary **2.03** | **Fixed (F-03):** the system sheet background, which adjusts luminosity |
| Intro, page 1 hero | Studio light (55,55,55) behind the "Tilt your phone" hint on `.thinMaterial` | secondary 4.72 | No: passes, and the material adds separation |
| Intro accent glows (green, amber) | (11,32,17) and (40,30,13) | tertiary eyebrow 4.75 to 4.95 | No: passes |
| Glass buttons, chips, composer, call controls | Regular Liquid Glass over the dark backdrop | primary text ≥ 12:1 | No: regular glass adapts luminosity (2.11) |
| Skip and scanner buttons over imagery | Regular glass over the robot or camera | system-managed | No; visual check below |
| Live Activity Lock Screen | `Theme.ink` at 92% over any wallpaper (dark: 25 grey over white; light: 235 over black) | secondary 6.3, tertiary 5.1 | No: passes on any wallpaper |
| Widget, Clear and Tinted Home Screens | The wallpaper, through the system's material; our colours become one tint | system-managed vibrancy | No code fix possible; visual check below |
| Widget, Lock Screen and StandBy (vibrant) | The wallpaper | system-managed | No; visual check below |

## Simulator screenshots

`ios/scripts/hig-screenshots.sh` boots an "iPhone 16 Pro" simulator, builds, and runs the UI tests in each configuration. Images are saved as `hig-screenshots/<screen>/<config>.png` (kept out of git).

- **Configurations:** `default`, `ax5` (largest accessibility size), `contrast` (Dark + Increase Contrast), `rtl` (right-to-left pseudolanguage) and `bold` (Bold Text).
- **Screens:** Today, Call Time sheet, Briefings, Talk, Chat, People, Settings (top and bottom), Sound, Briefing Options, Voice picker, About, Intro, incoming call and live call.
- **Not covered:**
  - Briefing detail and conversation detail: sample mode has no saved briefings or conversations.
  - The QR scanner: no camera in the simulator.
  - Onboarding: needs an unpaired, non-sample launch.

**Found and fixed (batch 8):**

| ID | Screen and config | What was wrong | Fix |
|---|---|---|---|
| S-01 | Settings › Voice, all | **Tapping the voice row did nothing**: its sheet was attached to the whole list Section, which never presents (a regression from M-03). Attached to the row instead, it still failed once the list had scrolled and a pushed screen had come back (seen at AX5) | The Settings screen presents the sheet; the row only asks for it |
| S-02 | Today, ax5 | "Let Vaani ring" card and Smart Wake buttons squeezed side by side until words broke mid-word ("Sile/nt", "06:0/0") | `AdaptiveStack`: side by side normally, stacked at accessibility sizes (also the sample-data buttons and the microphone row in Briefing Options) |
| S-03 | Intro, ax5 | Page-swipe fade reacted to vertical scrolling, so the title looked dimmed; text ran under the page dots and Next | Swipe effects off at accessibility sizes; a fade behind the controls |
| S-04 | Incoming and live call, ax5 | "Your morning bri…" cut to one line | Wraps (`rowLineLimit`); the label and timer stack, without the separator dot |
| S-05 | Settings Voice row, ax5 | Quality badge broke mid-word ("Standa/rd") | Row stacks at accessibility sizes; badge never wraps |
| S-06 | Today, Talk, People, intro, rtl | Custom `chevron.right` and `arrow.right` didn't mirror (a forward chevron on the leading side pointed the wrong way) | Direction-aware `chevron.forward`, `arrow.forward` and `arrow.up.forward` (2.14 "Flip controls for navigating in a fixed order") |
| S-07 | Briefing Options, all | "Needs Attention" title case beside sentence-case rows | "Needs attention" |

**Checked and fine:**
- **Default:** every screen.
- **contrast:** brighter labels and separators; no clipping.
- **rtl:** lists, segmented controls, page dots and weekday order mirror; numbers keep their digit order.
- **bold:** heavier custom text.
- **ax5:** Settings rows, Briefings options, Talk, Chat, People and the Call Time sheet all wrap and scroll. Segmented controls and the time wheel are system controls and scale as iOS draws them.

## UI test target

`VaaniUITests` (`ios/VaaniUITests/MainScreensTests.swift`) runs with the Vaani scheme (`⌘U`, or `xcodebuild test`):

- `testMainScreensDefaultSize` and `testMainScreensAX5` walk every main screen in sample mode. They check that each screen's key controls exist, are on screen and are reachable (scrolling where the screen scrolls) at the default size and at AX5. Examples: Test Call, Hear Today's Briefing Now, the call time, Tap to Talk, Tap to Chat, the chat field with the tab bar still visible, Sound, Unpair, About, Show the Introduction, Next in the intro, Answer and Decline.
- Every screen's screenshot is attached to the test result.
- `testConfiguredScreenshots` runs the other configurations when the script asks for them.
- A capped text size, a control pushed off screen or under the tab bar, or a sheet that no longer opens fails the test. That's how S-01 was caught.
- **Result:** all five configurations pass: `testMainScreensDefaultSize`, `testMainScreensAX5`, and `testConfiguredScreenshots` for contrast, rtl and bold. Each captures 15 screens.
- Pixel-by-pixel image comparison isn't used: the orb animates, and the time and date change, so it would fail at random. The screenshots are for review.

## Light mode (H-01 option b): done

The app now follows the system appearance. There is no in-app setting (2.5). Details are in `LIGHT_MODE_INVENTORY.md` (Phase 1) and `LIGHT_MODE_PROPOSAL.md` (Phase 2, with the choices made).

- **Dark lock removed** from the root view, Info.plist and `project.yml`.
- **Launch screen:** white in Light and near-black in Dark, matching the first screen, so there's no flash (3.8).
- **List text:** headers, footers, values and empty states use `VaaniListSecondary`. In Light that's 7.5:1, where iOS's grey was 3.4:1. In Dark it's the same grey as before (2.5).
- **Placeholders:** `VaaniPlaceholder`, 6:1 in Light. In Dark it went from 2.45:1 (failing) to about 6:1: **the one change to the Dark look**, approved in the proposal.
- **Sheets:** solid system background in Light, so the page behind no longer shows through. Dark keeps the system glass. It's set from an empty background view, so an open sheet keeps its content when the appearance changes (2.5, 2.11).
- **Artwork:**
  - Light gets a pearl orb, chat avatar, About portrait and credit dot.
  - Call-button glows are softer.
  - A faint blue light sits at the top of the page and behind the intro robot.
  - All of these use asset-catalog colour sets with light, light + IC, dark and dark + IC values, so Dark is unchanged.
- **The "Checking…" shimmer** is darker in Light, where white would have hidden the text.
- **No hard-coded colours left,** except AlarmKit's button labels, which the system draws in its own process.
- **Call screen:** stays dark in both appearances (2.5's rare case: it often rings in a dark room, and like the system call screen it's one immersive view).
- **Verified:**
  - Every main screen was screenshotted in light, light-contrast, dark, dark-contrast, AX5, right-to-left and Bold Text, and all of those walks passed.
  - Dark matches the approved screenshots pixel for pixel on every static screen.
  - Light text measures at least 4.5:1 everywhere: 5.96:1 for the placeholder, 7.54:1 for list text.
- **Not verified after the final changes:**
  - **The call-screen batch (9.4)** was built but not run through the screenshot tests.
  - **The new appearance-switch UI test** passed for Today, Settings and an open sheet. Its Talk check failed on the first run because the test swiped on a screen that doesn't scroll. The test was corrected but **not re-run**. Run `CONFIGS="switch light dark" ios/scripts/hig-screenshots.sh` to confirm.

## Remaining open items, and why

| Item | Why it's open |
|---|---|
| **L-12** Layered Icon Composer app icon with clear variants | Needs new layered artwork (foreground and background layers) from you. The current flat icon has default, dark and tinted PNGs. |
| Decorative artwork colours (orb, glows, About art, scanner dimming, intro gradients) | Intentionally fixed: they're artwork, not interface colour, and look the same in every appearance. |
| Translations | The String Catalog is in place; translating it is a separate piece of work. |
| Assistive Access | Optional (2.1); not in scope. |
| Spoken Content deep link (L-06) | iOS has no public URL to Accessibility › Spoken Content; the button opens Settings and the path stays in the text. |
| **Device verification** | The simulator screenshots cover layout, contrast, mirroring and Bold Text. Widgets on the Home and Lock Screens, the Live Activity, VoiceOver, Reduce Motion, haptics and audio still need a real iPhone (checklist below). |
| iOS 26 simulator | Only the iOS 27.0 runtime is installed; screenshots are from iOS 27.0. |
| Briefing detail, conversation detail, scanner and onboarding screenshots | Sample mode has no data for the detail screens; the simulator has no camera; onboarding needs an unpaired launch. Covered by the device checklist. |

---

## Device test checklist

Run on a real iPhone (iOS 26). Tick each box, and note the screen and what you saw if anything is off.

### 1. Largest accessibility text size (AX5)
Settings › Accessibility › Display & Text Size › Larger Text → on, slider all the way right.
- [ ] Today: time, days and buttons all readable; nothing cut off; the page scrolls
- [ ] Today › Call Time sheet: title, Cancel and Save visible; rows wrap
- [ ] Briefings: options sections and history rows wrap (no "…"); Edit and Delete work
- [ ] Briefing detail: transcript readable; title shows
- [ ] Talk: the page scrolls; captions, Tap to Talk and Tap to Chat reachable
- [ ] Chat: messages wrap; composer and Send/Mic usable above the tab bar
- [ ] Call screen (Test Call): scrolls; Answer, Decline, End and Speaker usable
- [ ] People: conversation rows and contact chips wrap; Edit shows Remove buttons
- [ ] Conversation detail: approval card and transcript fully visible above the tab bar
- [ ] Settings: every section readable; segmented controls usable; Sound and Briefing Options pages
- [ ] Intro (Settings › About › Show the Introduction): pages scroll; Next and Get Started reachable
- [ ] Onboarding (if you can unpair a test device): headline wraps

### 2. Dark Mode + Increase Contrast
Settings › Accessibility › Display & Text Size › Increase Contrast → on. Also try Reduce Transparency.
- [ ] Section labels, footers and field labels are clearly brighter than before
- [ ] WhatsApp buttons: dark text on green, easy to read
- [ ] Separators and row fills visible but not harsh
- [ ] Status colours (blue live, green answer, red, amber) still readable

### 3. VoiceOver on every screen
Settings › Accessibility › VoiceOver → on. Swipe through each screen.
- [ ] Tab bar: five tabs read with names; People badge read
- [ ] Today: "Morning call, On/Off, button"; days read as weekdays with "selected"; Test Call, Hear Today's Briefing Now
- [ ] Call Time sheet: grabber, Cancel, Save; presets and days say "selected"
- [ ] Briefings: Length, Snooze and section pickers read their value; history rows; Edit
- [ ] Talk: "Talk to Vaani"; status updates; Mute, Speaker and End labelled
- [ ] Chat: messages read as "You:" and "Vaani:"; Retry; Approve and Cancel; New Chat
- [ ] People: conversation rows; contact chips read name and number, with a Remove action; Move It and Keep It
- [ ] Settings: Rings As, Sound, message field, Speed, voice row; Unpair confirmation
- [ ] Voice picker: chosen voice reads "selected"; "Preview <name>" is a separate button
- [ ] Sound picker: chosen sound reads "selected"
- [ ] Intro: page control reads "page x of 3"; Skip not read on the last page
- [ ] Scanner: Close and Torch labelled
- [ ] No decorative icons read out (checkmarks, chevrons, section icons)

### 4. Reduce Motion
Settings › Accessibility › Motion › Reduce Motion → on.
- [ ] Scanner: no sweeping line
- [ ] Incoming call screen: Answer button doesn't pulse
- [ ] Call: attention cards fade in without sliding
- [ ] Today: Smart Wake sunrise icon doesn't pulse
- [ ] Intro: pages slide without parallax or scale
- [ ] Chat: messages fade in; typing dots still

### 5. Right-to-left pseudo-language
Xcode › Scheme › Run › Options › App Language → "Right-to-Left Pseudolanguage".
- [ ] Every screen mirrors: back chevrons, row chevrons and disclosure on the leading side
- [ ] Chat bubbles: yours on the leading side, Vaani's on the trailing side
- [ ] Conversation bubbles mirror
- [ ] Phone numbers and times keep their digit order

### 6. Widget in every Home Screen appearance
Add the Small and Medium widgets to the Home Screen and the Lock Screen widgets; then switch Home Screen › Customize between Light, Dark, Clear and Tinted.
- [ ] Light: light background, dark text, readable
- [ ] Dark: as before
- [ ] Clear: mark visible (no solid square); "Play Now" readable on its tinted capsule
- [ ] Tinted: same as Clear, in your tint colour
- [ ] Lock Screen rectangular, circular and inline: readable on your wallpaper
- [ ] StandBy at night: red tint, readable
- [ ] (Optional) In Xcode's canvas, check every preview with the Color Scheme and widget appearance variants

### 7. Live Activity on a light Lock Screen
Use a light wallpaper and Light appearance, then start a Test Call and lock the phone.
- [ ] Lock Screen: light background, dark text, blue chapter, progress bar and buttons visible
- [ ] Dark appearance: as before
- [ ] Dynamic Island (compact and expanded): readable
- [ ] Pause, Next and End buttons work from the Lock Screen

### 8. Navigation and layout checks
- [ ] Tab bar stays full size while scrolling long pages (it no longer minimises)
- [ ] Chat keeps the tab bar; the composer sits above it
- [ ] The end of a long conversation scrolls fully clear of the tab bar
- [ ] The intro doesn't appear on the second launch; Settings › About › Show the Introduction opens it
- [ ] 24-hour time (Settings › General › Date & Time › 24-Hour Time on): Today shows "06:30" with no AM/PM

### 9. Accessibility Inspector audit
Xcode › Open Developer Tool › Accessibility Inspector → choose the iPhone → Audit, on every screen.
- [ ] No contrast warnings (except decorative artwork)
- [ ] No "hit area too small" warnings
- [ ] No "element has no description" warnings
- [ ] No "Dynamic Type unsupported" warnings

### 10. Bold Text
Settings › Accessibility › Display & Text Size › Bold Text → on, then return to Vaani.
- [ ] Every screen's custom-font text (Geist) is visibly heavier, including headings, buttons, rows and captions
- [ ] The "Vaani" wordmark (Orbitron) is heavier
- [ ] Turning Bold Text off and coming back restores the normal weights
- [ ] Widget and Live Activity text is heavier too
- [ ] Nothing is clipped by the heavier text (the call screen, the Today time, segmented controls)

### 11. Text on non-solid backgrounds: bright and busy wallpapers
Use two wallpapers in turn: a bright one (white or pale sky) and a busy one (a photo with high-contrast detail).
- [ ] Home Screen widget, Clear appearance: all text readable on both wallpapers
- [ ] Home Screen widget, Tinted appearance: all text readable on both
- [ ] Lock Screen widgets (rectangular, circular, inline): readable on both
- [ ] Live Activity on the Lock Screen: readable on both, in light and dark
- [ ] StandBy at night: readable
- [ ] QR scanner (onboarding › Scan QR Code) pointed at a white page and at a busy scene: "Scan the code" and the instructions readable on their dark panel
- [ ] Sheets (Call Time, New Contact, Voice) opened over the white Test Call button: text in the sheet readable
- [ ] Talk and the call screen: the small labels at the top readable over the glow
- [ ] Intro, page 1: "Tilt your phone" hint readable over the robot; Skip readable on its glass

### 12. Light mode
- [ ] **Light:** every main screen (Today, Briefings, Talk, Chat, People, Settings, About, intro). No grey smudges, and all text readable.
- [ ] **Light + Increase Contrast:** the same screens. Text darker, and borders and separators stronger.
- [ ] **Control Center:** toggle Dark Mode with the app open, on every main screen. It redraws at once with no stale colours, and an open Call Time sheet keeps your edit.
- [ ] **Auto at the switch time:** set Appearance to Auto with a custom schedule a minute ahead and keep the app open. It switches by itself without glitches.
- [ ] **Light with Reduce Transparency on:** glass buttons, the tab bar and sheets are solid and readable.
- [ ] **Launch in Light:** a cold launch shows white straight away, with no black flash before the first screen.
- [ ] **The morning call in Light:** the incoming and live call screens are dark, with a light status bar, and the app returns to Light after hanging up.
- [ ] **Widget and Live Activity:** the Home Screen widget in Light, and the Live Activity on a light Lock Screen (see 6 and 7).

### Not applicable
- iPad split view and window resizing: the app is **iPhone-only** (`TARGETED_DEVICE_FAMILY = 1`).
