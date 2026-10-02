# HIG final report: Vaani for iPhone

The HIG pass is complete. Every change traces to a finding in `HIG_AUDIT_REPORT.md`, which cites a rule in `Apple_Design_Bible.md`. **39 of 40 findings are fixed**; one is open (L-12, which needs artwork).

**How it was verified:** after every batch, the iOS app and widget extension were built (`xcodebuild`) and the web test suite was run (661 tests, all passing; the iOS project has no unit-test target). Contrast was computed from the colour assets. Asset compilation was checked with `assetutil` (all 17 colours, with 4 variants each, are in both the app and the widget bundle). **Nothing was run on a simulator or device**; the checklist at the end is what's left to confirm by eye.

| Batch | Findings | Commit |
|---|---|---|
| Baseline | Checklist, inventory, audit | `0a8d091` |
| 1 · Critical | C-01, C-02 | `be2a05c` |
| 2 · High (accessibility and colour) | H-01(a), H-02, H-03, H-04, H-05, H-06 | `956c6a6` |
| 3 · High (conventions) | H-07, H-08, H-09 | `27f8be0` |
| 4 · Medium (controls and Settings) | M-01, M-02, M-03, L-14 | `c3d469c` |
| 5 · Medium (rest) | M-04 to M-15 | `681ab1c` |
| 6 · Low | L-01 to L-11, L-13 | `ab0f4b8` |
| Final | Text-only segments on Rings As (4.45), this report | (this commit) |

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

## Remaining open items, and why

| Item | Why it's open |
|---|---|
| **L-12** Layered Icon Composer app icon with clear variants | Needs new layered artwork (foreground and background layers) from you. The current flat icon has default, dark and tinted PNGs. |
| **H-01 option (b)**: the app follows the system light/dark setting | Planned follow-up, as agreed. The light palette is already in the assets; the app needs a light-mode design pass (orb, backdrop glow, launch colour) before the dark lock comes off. |
| Decorative artwork colours (orb, glows, About art, scanner dimming, intro gradients) | Intentionally fixed: they're artwork, not interface colour, and look the same in every appearance. |
| Translations | The String Catalog is in place; translating it is a separate piece of work. |
| Assistive Access | Optional (2.1); not in scope. |
| Spoken Content deep link (L-06) | iOS has no public URL to Accessibility › Spoken Content; the button opens Settings and the path stays in the text. |
| **Visual verification** | Per your instruction, no simulator was run. Everything below needs a check on a device, or in Xcode's canvas for the widget and Live Activity previews. |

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

### Not applicable
- iPad split view and window resizing: the app is **iPhone-only** (`TARGETED_DEVICE_FAMILY = 1`).
