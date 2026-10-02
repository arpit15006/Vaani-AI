# HIG Checklist: Vaani for iPhone

Built from `Apple_Design_Bible.md`, read in order from the first line to the last. Only rules that apply to this app's platform are included. Vaani targets **iPhone only** (iOS 26.0, `TARGETED_DEVICE_FAMILY = 1`, portrait), plus a WidgetKit extension. Rules specific to macOS, tvOS, visionOS and watchOS are left out, and so are iPadOS-only rules. Section numbers match the bible.

---

## 1.1 Design principles
- [ ] Purpose: every screen serves what the app is for; the most important features are made great
- [ ] Agency: stay out of the way; don't lock people into flows; guided flows are skippable; mistakes are reversible
- [ ] Responsibility: clear rationale when asking for permission; collect only what's needed
- [ ] Familiarity: concepts people know; consistent visuals and behaviour; clear feedback; system patterns for alerts and choices
- [ ] Flexibility: design for everyone (accessibility first); keep controls in predictable positions; support voice, touch and keyboard
- [ ] Simplicity: only what's necessary; concise words; clear hierarchy
- [ ] Craft: deliberate visuals, smooth animations, precise wording
- [ ] Delight: delight never gets in the way of the core purpose; not decoration

## 1.2 Designing for iOS
- [ ] Limit onscreen controls; keep secondary actions discoverable with minimal interaction
- [ ] Adapt to appearance changes: orientation, Dark Mode, Dynamic Type
- [ ] Controls in the middle or bottom are easier to reach; support swipe back and swipe actions on list rows
- [ ] With permission, use platform capabilities so people don't have to enter data

## 2.1 Accessibility
- [ ] Support enlarging text by **at least 200%** (Dynamic Type)
- [ ] Custom type sizes: iOS default **17 pt**, minimum **11 pt**
- [ ] With thin custom fonts, use sizes larger than recommended
- [ ] Contrast (WCAG AA): text up to 17 pt **4.5:1**; 18 pt and up **3:1**; bold text **3:1**
- [ ] If default colours don't meet contrast, provide a higher-contrast scheme under **Increase Contrast**; check light and dark
- [ ] Prefer system colours (they have accessible variants)
- [ ] Convey information with more than colour alone (shapes or icons as well)
- [ ] Describe the interface and content for VoiceOver
- [ ] Don't communicate crucial information through audio alone; captions or transcripts for audio
- [ ] Use haptics in addition to audio cues; add visual cues to audio cues
- [ ] Control size: default **44×44 pt**, minimum **28×28 pt**
- [ ] Spacing: about **12 pt** padding around bezelled elements; about **24 pt** around elements without a bezel
- [ ] Simple gestures for common interactions; no custom multi-finger gestures for frequent actions
- [ ] Alternatives to gestures (a swipe to dismiss also has a button)
- [ ] Label elements for Voice Control
- [ ] Integrate with Siri and Shortcuts (and the Action button) for voice-only tasks
- [ ] Support VoiceOver, AssistiveTouch, Full Keyboard Access, Switch Control; test and label
- [ ] Don't override system keyboard shortcuts
- [ ] Prefer system gestures and behaviours over custom ones
- [ ] Minimise time-boxed UI; prefer explicit dismissal over auto-dismiss timers
- [ ] Let people control audio and video playback; avoid autoplay without controls
- [ ] Respond to **Dim Flashing Lights**
- [ ] Respond to **Reduce Motion**: tighten springs; track gestures directly; avoid z-axis depth animation; replace x/y/z transitions with fades; avoid animating into and out of blurs
- [ ] Assistive Access: core functionality only; one interaction per screen; confirm twice for hard-to-recover actions
- [ ] Audit with Accessibility Inspector

## 2.2 App icons
- [ ] Layered icon (background plus foreground) built for Liquid Glass; Icon Composer recommended
- [ ] Clearly defined edges in foreground layers (no feathering)
- [ ] Full-bleed, opaque background
- [ ] Square, unmasked layers (the system rounds the corners); primary content centred
- [ ] Simple: one concept, minimal shapes
- [ ] Text only when essential
- [ ] Prefer illustrations to photos; no UI replicas or screenshots; avoid very thin lines
- [ ] No Apple hardware replicas
- [ ] Let the system add effects (no baked-in highlights, shadows, bevels, glows)
- [ ] Appearances: default, dark, clear light, clear dark, tinted light, tinted dark (the system generates any you don't provide); keep core features consistent across them
- [ ] Dark icon based on the light one; avoid excessively bright images
- [ ] Spec: **1024×1024 px**, square, layered; sRGB or Display P3

## 2.3 Branding
- [ ] Use the brand's voice and tone in all writing
- [ ] Use the accent colour judiciously: primary actions and status only; brand colour goes in the content layer, not on every control
- [ ] Custom font: legible at all sizes, supports Bold Text and Dynamic Type; best for headlines, with system fonts for body and captions
- [ ] Express the brand through familiar components (preserve sizing, placement and behaviour)
- [ ] Branding defers to content; no screen space spent only on brand assets
- [ ] Use standard patterns consistently (symbols, navigation, modality)
- [ ] Don't show the logo throughout the app
- [ ] Don't use the launch screen for branding (use onboarding instead)
- [ ] No Apple trademarks in the app name or images

## 2.4 Color
- [ ] Don't use the same colour to mean different things
- [ ] Colours work in light, dark and increased contrast; custom colours have light, dark and high-contrast variants (even for a single-appearance app, provide both light and dark)
- [ ] Test under different lighting and on different devices (True Tone)
- [ ] Consider translucency's effect on nearby colours (toolbars)
- [ ] Use the system colour picker if people choose colours
- [ ] Never rely on colour alone (add text or glyphs)
- [ ] Avoid low-contrast or indistinguishable combinations
- [ ] Consider cultural meanings of colour
- [ ] Don't hard-code system colour values; use the `Color` APIs
- [ ] Don't redefine semantic meanings (e.g. no separator colour for text)
- [ ] Liquid Glass: colour sparingly; to emphasise a primary action, colour the background, not the symbol or text; never tint the backgrounds of several controls
- [ ] Avoid colours in control labels that match a colourful background; prefer monochromatic toolbars and tab bars
- [ ] Avoid content colours that overlap similar control colours; the resting state at the top of the screen must be legible
- [ ] Apply colour profiles to images (sRGB; P3 at 16 bits per channel, PNG)
- [ ] iOS backgrounds: `systemBackground` / secondary / tertiary; grouped: `systemGroupedBackground` / secondary / tertiary
- [ ] iOS foreground: `label`, `secondaryLabel`, `tertiaryLabel`, `quaternaryLabel`, `placeholderText`, `separator`, `opaqueSeparator`, `link`
- [ ] Spec: system colours have defined default and increased-contrast values in light and dark (e.g. Green 52,199,89 / 48,209,88; increased contrast 0,137,50 / 74,217,104)

## 2.5 Dark Mode
- [ ] No app-specific appearance setting; respect the systemwide choice (including Auto, which can switch while the app runs)
- [ ] Looks good in both modes; test Dark Mode with Increase Contrast and Reduce Transparency, separately and together
- [ ] Dark-only is for rare cases (immersive media)
- [ ] Use adaptive colours (semantic colours, or Color Set assets with bright and dim variants); no hard-coded, non-adapting colours
- [ ] Contrast at least **4.5:1**; aim for **7:1** for custom foreground/background pairs, especially small text
- [ ] Soften white backgrounds in content images
- [ ] SF Symbols wherever possible; separate light and dark icons if needed; full-colour images work in both modes (asset catalog variants)
- [ ] System label colours (primary to quaternary); system views for text fields and text views
- [ ] iOS: prefer system background colours (base vs. elevated switch automatically for sheets and popovers); custom backgrounds can hide that distinction

## 2.6 Icons (interface icons)
- [ ] Recognisable, simplified, familiar metaphors
- [ ] Consistent size, detail, stroke weight and perspective across icons
- [ ] Icon weight matches adjacent text
- [ ] Optical alignment padding for asymmetric icons
- [ ] Selected-state versions only if necessary (standard bars handle it)
- [ ] Inclusive, gender-neutral figures
- [ ] Text in icons only when essential; flipped versions for RTL text-like icons
- [ ] Custom icons in vector format (PDF/SVG) or as custom SF Symbols
- [ ] Accessibility labels for custom icons
- [ ] No Apple hardware replicas
- [ ] Standard symbols for common actions: Done/Save `checkmark`, Cancel/Close `xmark`, Delete `trash`, Add `plus`, More `ellipsis`, Share `square.and.arrow.up`, Search `magnifyingglass`, Filter `line.3.horizontal.decrease`, Account `person.crop.circle`, Calendar `calendar`, Alarm `alarm`, Compose `square.and.pencil`, Undo `arrow.uturn.backward`, Copy `document.on.document`

## 2.7 Images
- [ ] iOS bitmaps at **@2x and @3x**
- [ ] Formats: de-interlaced PNG for bitmaps; JPEG/HEIC for photos; PDF/SVG for flat icons and artwork
- [ ] Colour profile embedded in each image
- [ ] Test images on actual devices

## 2.9 Inclusion
- [ ] Clear, direct, respectful tone; refer to people as "you/your", never "the user"; "we/our" only for the app or company
- [ ] Define or avoid technical terms; replace colloquialisms with plain language; careful with humour
- [ ] Onboarding that lets newcomers go step by step and others skip
- [ ] Avoid unnecessary gender references; nongendered figures for generic people (`person.crop.circle`, `person.3.fill`)
- [ ] Diverse, non-stereotyped depictions of people
- [ ] Support VoiceOver, Display Accommodations, captions, Switch Control, Speak Screen
- [ ] People-first language about disability
- [ ] Internationalise, then localise; colours carry the same meaning in each locale

## 2.10 Layout
- [ ] Most important content at the top and leading side
- [ ] Align for scanning; indent to show hierarchy; group with space, containers or separators
- [ ] Progressive disclosure to reduce initial content
- [ ] Liquid Glass for controls; scroll edge effect instead of solid backgrounds under controls; background content extends under bars
- [ ] Adapt to screen sizes, the Dynamic Island, Display Zoom, text size, LTR/RTL, locale formatting and text length
- [ ] Respect safe areas, margins and layout guides
- [ ] Prepared for Dynamic Type: stack horizontal views vertically when needed; rows grow; single-line rows can wrap; no cropped or overlapping text
- [ ] Preview the largest and smallest layouts and text sizes, and localisations
- [ ] Scale background art without distorting its aspect ratio
- [ ] Layout by size class, not device type or orientation; functionality stays the same across size classes
- [ ] Respect the safe area (Dynamic Island, bars)

## 2.11 Materials
- [ ] No Liquid Glass in the content layer (app backgrounds), except transient interactive controls while active
- [ ] Liquid Glass used sparingly on custom controls, only the most important functional elements
- [ ] Clear glass only over visually rich backgrounds; regular glass when legibility matters or a component holds a lot of text
- [ ] Clear glass over bright content gets a **35%** dark dimming layer
- [ ] Choose standard materials by meaning: `ultraThin`, `thin`, `regular`, `thick`; thicker for text contrast
- [ ] Vibrant label colours on materials; no quaternary vibrancy on `thin`/`ultraThin`

## 2.12 Motion
- [ ] Motion only with purpose; never the only way to convey information (add haptics or audio)
- [ ] Feedback motion is realistic, brief and precise; follows the gesture
- [ ] Avoid adding motion to frequent UI interactions
- [ ] Motion can be cancelled; nobody waits for animations
- [ ] Consider animated SF Symbols

## 2.13 Privacy
- [ ] Request only the data you need, and not before people show interest in the feature
- [ ] Be transparent about data collection and use
- [ ] Process data on device where possible; use system protections
- [ ] Request permission when the feature is used; avoid asking at launch unless the app can't work without it
- [ ] Purpose strings: brief, complete sentence, specific, sentence case, active voice, ending period
- [ ] Pre-alert screen: **one button**, titled "Continue" or "Next" (never "Allow"); no Cancel or Close
- [ ] Never precede the tracking alert with misleading screens or incentives
- [ ] Prefer passkeys; store secrets in the keychain; never plain text; no custom authentication schemes

## 2.14 Right to left
- [ ] Text alignment follows interface direction (leading/trailing)
- [ ] Paragraphs of 3+ lines aligned by their own language
- [ ] Consistent alignment for all items in a list
- [ ] Don't reverse the digits within a number (phone numbers)
- [ ] Reverse the order of numerals that show progress; never flip the numerals themselves
- [ ] Flip controls that show progress, and controls that navigate in a fixed order (Back points right in RTL)
- [ ] Preserve controls that refer to an actual direction
- [ ] RTL script about **2 pt** larger next to Latin text
- [ ] Don't flip images (photos, illustrations); reverse image order when the order is meaningful
- [ ] Flip icons that represent text, reading direction or forward/backward motion; don't flip logos, universal marks (checkmark) or real-world objects

## 2.15 SF Symbols
- [ ] Use SF Symbols wherever interface icons appear; never in app icons or logos
- [ ] Confirm the rendering mode (monochrome, hierarchical, palette, multicolor) works in every context; use system colours
- [ ] Variable colour communicates change, not depth
- [ ] Match symbol weight to adjacent text; use scales (small, medium, large) for emphasis
- [ ] Variants: outline in toolbars and lists; fill for emphasis (tab bars prefer fill); slash for unavailability
- [ ] Animations (appear, disappear, bounce, scale, pulse, variable colour, replace, wiggle, breathe, rotate, draw) used judiciously and with a clear purpose, in keeping with the app's tone
- [ ] Custom symbols: use a template, annotate layers, provide accessibility labels, no Apple product replicas

## 2.17 Typography
- [ ] iOS default **17 pt**, minimum **11 pt**; larger for thin custom fonts
- [ ] Avoid light weights (Ultralight, Thin, Light), especially at small sizes; prefer Regular, Medium, Semibold, Bold
- [ ] Hierarchy through weight, size and colour, kept when text size changes
- [ ] Minimise the number of typefaces
- [ ] Prioritise important content when text size changes
- [ ] Use built-in text styles (Large Title, Title 1–3, Headline, Body, Callout, Subhead, Footnote, Caption 1–2) for hierarchy and Dynamic Type
- [ ] Modify styles with symbolic traits (bold, leading); avoid tight leading for 3+ lines
- [ ] Don't embed system fonts; use `Font.Design`
- [ ] Custom fonts: legible, follow minimum sizes, support Dynamic Type and Bold Text
- [ ] Layout adapts to all font sizes; test the Larger Accessibility sizes (**AX1–AX5**)
- [ ] Meaningful icons grow with the font size (SF Symbols scale automatically)
- [ ] Minimise truncation; as much useful text at AX sizes as at the largest standard size
- [ ] At large sizes, stack layouts (text above glyphs and timestamps); fewer columns (`isAccessibilityCategory`)
- [ ] Keep a consistent hierarchy, with primary elements toward the top
- [ ] Spec, iOS Dynamic Type (xSmall): Large Title 31/38, Title 1 25/31, Title 2 19/24, Title 3 17/22, Headline 14 semibold, Body 14/19, Callout 13, Subhead 12, Footnote 12, Caption 11
- [ ] Spec, AX1: Large Title 44/52, Body 28/34, Caption 2 20/25
- [ ] Spec, SF Pro tracking: e.g. 17 pt **−0.43 pt**, 28 pt **+0.38**, 34 pt **+0.40** (the system applies this automatically; custom tracking deviates from it)

## 2.18 Writing
- [ ] A defined voice, with a list of common terms used consistently
- [ ] Tone matches the context; clear, few words; plain language for everyone
- [ ] Most important information first; one idea per screen
- [ ] Action-oriented: active voice; buttons and links are verbs; clarity over cleverness; no "Click here"
- [ ] Consistent language patterns
- [ ] One capitalisation rule per element type, applied consistently
- [ ] Multi-step flows: "Get Started" → "Continue"/"Next" → "Done"
- [ ] Possessive pronouns sparingly and consistently; avoid "we" ("Unable to load content")
- [ ] Right gesture words on iPhone ("tap", not "click"); brevity
- [ ] Empty states give clear next steps (a button or link); nothing crucial there
- [ ] Errors: shown near the problem, no blame, say how to fix it; no "oops"
- [ ] Choose the delivery method by urgency (notification, alert, action sheet)
- [ ] Settings labels say what the setting does when **on**; link directly to a setting rather than describing where it is
- [ ] Text fields: clear labels plus placeholder hints; errors next to the field, phrased positively

## 3.1 Charting data
- [ ] Charts only to convey or analyse data; simple; accessible labels; descriptive text

## 3.2 Collaboration and sharing
- [ ] Share button in a convenient place (toolbar); `ShareLink`

## 3.3 Drag and drop
- [ ] Support drag and drop where it makes sense (system text fields get it automatically); offer non-drag alternatives

## 3.4 Entering data
- [ ] Get information from the system when possible
- [ ] Be clear about the data needed: placeholder prompts, labels, sensible defaults
- [ ] Secure fields where appropriate; never prepopulate passwords
- [ ] Offer choices instead of text entry when possible
- [ ] Allow paste and drop
- [ ] Validate as people type; use number formatters
- [ ] Enable Next/Continue only once required data is entered

## 3.5 Feedback
- [ ] All feedback accessible: colour plus text plus sound or haptics
- [ ] Status feedback integrated near the items it describes
- [ ] Alerts only for critical, ideally actionable, information
- [ ] Warn before unexpected, irreversible data loss (not when loss is the expected result)
- [ ] Confirm completion only of significant actions; people mainly need to know about failures
- [ ] Show when a command can't be carried out, and why

## 3.6 File management
- [ ] Work is preserved without explicit save (auto-save)

## 3.7 Going full screen
- [ ] Full screen only when it makes sense; essential controls stay accessible; people choose when to exit; consider deferring system edge gestures

## 3.8 Launching
- [ ] Launch instantly (no more than a couple of seconds)
- [ ] Provide a launch screen (required on iOS), nearly identical to the first screen and matching appearance mode; no text, logos or advertising
- [ ] Any splash screen goes at the start of onboarding, not at launch
- [ ] Restore the previous state on restart (tab, scroll position)
- [ ] Launch in the supported orientation

## 3.10 Loading
- [ ] Show something as soon as possible (placeholders)
- [ ] Let people do other things while content loads
- [ ] Communicate loading and duration: determinate progress when known, indeterminate when not

## 3.11 Managing accounts
- [ ] Ask for an account only if core functionality needs it; delay sign-in as long as possible
- [ ] Explain the benefits of signing in
- [ ] Identify the authentication method ("Sign In with Face ID"); mention only methods available here
- [ ] No app-specific biometric opt-in setting; avoid the word "passcode"
- [ ] If accounts can be created: in-app deletion (or a direct link), consistent with the website; say when deletion completes

## 3.12 Managing notifications
- [ ] Permission needed before sending any notification
- [ ] Pick the right interruption level: Passive, Active (default), Time Sensitive (**now or within an hour**), Critical (entitlement only)
- [ ] Represent urgency accurately; no marketing without explicit opt-in; never Time Sensitive for marketing
- [ ] An in-app settings screen to change notification choices

## 3.13 Modality
- [ ] Modal only when there's a clear benefit; simple, short tasks
- [ ] No "app within the app"; a single path through subviews; no buttons that could be mistaken for dismiss
- [ ] Full-screen modal for in-depth or immersive tasks
- [ ] An obvious way to dismiss: top-toolbar button or swipe down (iOS)
- [ ] Confirm before closing if user content could be lost (action sheet with a save option)
- [ ] Modal task identified with a title (and descriptive text if needed)
- [ ] One modal at a time; never more than one alert

## 3.14 Multitasking
- [ ] Save and restore context at any time; pause activities that need attention when people switch away
- [ ] Handle audio interruptions (calls, Siri) smoothly; pause or duck appropriately
- [ ] Finish user-initiated tasks in the background
- [ ] Use notifications sparingly (important or time-sensitive completions only)

## 3.15 Offering help
- [ ] Help matches the task; inline for simple tasks; easy to dismiss
- [ ] Consistent language ("tap" on iPhone); inclusive
- [ ] Don't explain standard components
- [ ] TipKit tips: popover or inline; at most **three** actions; **one or two sentences**; no promotion; eligibility rules; reasonable frequency (e.g. once every **24 h**); filled symbol variants; buttons to direct people

## 3.16 Onboarding
- [ ] Fast, fun and optional; after launch completes
- [ ] Teach through interactivity; prefer contextual tips to one long flow
- [ ] A required flow is brief; a separate tutorial is optional, not shown again if skipped, and findable later
- [ ] Focus on the app, not on how to use the device
- [ ] Any splash is brief; no large downloads blocking; no licensing text
- [ ] Postpone nonessential setup; sensible defaults
- [ ] A permission needed before the app works can be part of onboarding, explained; otherwise request on first use
- [ ] Let people experience the app before asking for ratings or purchases

## 3.17 Playing audio
- [ ] In silent mode, play only explicitly started audio
- [ ] Adjust relative levels, never the overall volume; allow rerouting (AirPlay, Bluetooth)
- [ ] Use the system volume and route view where offered (`MPVolumeView` / route picker)
- [ ] Audio category fits use: **Play and record** for voice conversations
- [ ] Respond to audio controls only when it makes sense; don't repurpose them
- [ ] Let other apps know when temporary audio finishes (`notifyOthersOnDeactivation`)
- [ ] Handle interruptions; decide whether to resume (`shouldResume`)
- [ ] Headphone disconnect pauses playback immediately

## 3.18 Playing haptics
- [ ] System patterns used for their documented meanings (Success, Warning, Error; Impact Light/Medium/Heavy/Rigid/Soft; Selection)
- [ ] Haptics consistent, complementary to other feedback, not overused
- [ ] Short haptics for discrete events
- [ ] Haptics optional (the app works without them)
- [ ] Mind effects on the microphone and camera

## 3.19 Playing video
- [ ] Not applicable (no video playback)

## 3.20 Printing
- [ ] Not applicable (nothing printable)

## 3.21 Ratings and reviews
- [ ] Ask only after engagement, at natural breaks; never at first launch or during onboarding; prefer `RequestReviewAction` (the system limits it to **3 per 365 days**); at least **1–2 weeks** between requests

## 3.22 Searching
- [ ] If search is important, give it a primary position; show the current scope; suggestions; a way to clear history

## 3.23 Settings
- [ ] Defaults give the best experience for most people
- [ ] Minimise the number of settings
- [ ] Don't ask for information you can detect (Dark Mode, etc.)
- [ ] Respect systemwide settings; don't duplicate them (accessibility, authentication)
- [ ] General, rarely changed settings go in the custom settings area; task-specific options stay in context
- [ ] Only the rarest options go in the system Settings app; consider a button that opens it directly

## 3.24 Undo and redo
- [ ] Don't redefine shake or three-finger undo gestures; undo buttons only when necessary

## 3.25 Workouts
- [ ] Not applicable

## 4.1 Charts
- [ ] Not applicable (no charts)

## 4.2 Image views
- [ ] An interactive image is a system button showing the image; icons use symbols
- [ ] Text over images keeps its contrast

## 4.3 Text views
- [ ] Text views for long or editable text; Dynamic Type; test Bold Text; make useful text selectable; show the right keyboard type

## 4.4 Web views
- [ ] Not applicable in-app (Safari or system browser for external links)

## 4.5 Boxes
- [ ] Boxes small relative to their container; no nested boxes; succinct sentence-case titles; iOS boxes use secondary and tertiary background colours

## 4.6 Collections
- [ ] Standard row or grid layouts; a table for text; adequate padding; careful with dynamic layout changes

## 4.8 Disclosure controls
- [ ] Hide details until relevant; descriptive labels (`DisclosureGroup`)

## 4.9 Labels
- [ ] Labels for small non-editable text; system fonts with Dynamic Type
- [ ] System label colours by importance: `label` primary, `secondaryLabel` supplemental, `tertiaryLabel` unavailable, `quaternaryLabel` watermark
- [ ] Make useful label text selectable (errors)

## 4.10 Lists and tables
- [ ] Text in a list or table; editable when it makes sense (reorder, delete; edit mode)
- [ ] Appropriate selection feedback
- [ ] Succinct item text; details in a detail view; middle ellipsis for clipped text
- [ ] iOS grouped style for settings-like data; a row style that fits (`UIListContentConfiguration`)
- [ ] Info button only for more information; disclosure chevron to drill in
- [ ] No index alongside trailing controls

## 4.13 Split views
- [ ] iOS: split views in regular environments only (not applicable on iPhone in compact)

## 4.14 Tab views
- [ ] Not supported on iOS; use a segmented control for mutually exclusive panes

## 4.15 Activity views (share sheets)
- [ ] Use the Share button to show an activity view; don't duplicate common actions; succinct verb titles

## 4.16 Buttons
- [ ] Hit region at least **44×44 pt**; space around buttons
- [ ] Every custom button has a press state
- [ ] Prominent style for the most likely action, at most **one or two** per view
- [ ] Use style, not size, to mark the preferred choice
- [ ] Don't give button labels a colour similar to colourful content backgrounds (prefer monochrome labels)
- [ ] Purpose clear from a symbol, text or both; familiar icons for familiar actions
- [ ] Text labels: a few words, **title case**, ideally starting with a verb
- [ ] Roles: primary (most likely; accent colour; responds to Return), cancel, destructive (**system red**); never make a destructive button primary
- [ ] iOS: an activity indicator inside the button while an action completes, optionally with an alternate label ("Checking out…")

## 4.17 Context menus
- [ ] Relevant items only; a small number of items; consistent throughout the app
- [ ] Items also available in the main interface
- [ ] Submenus at most one level; hide unavailable items (don't dim them)
- [ ] Separators in at most about **three** groups
- [ ] Destructive items last, marked destructive
- [ ] Familiar icons; a title only if it clarifies
- [ ] A context menu or an edit menu for an item, not both; previews look good as they animate

## 4.19 Edit menus
- [ ] System edit menu; selectable non-editable content text where useful (statuses, transcripts); support undo

## 4.20 Home Screen quick actions
- [ ] High-value actions, at most **four**; succinct titles describing the result; SF Symbols; no emoji; predictable

## 4.21 Menus
- [ ] Clear, succinct labels; verbs for actions; **title case**; no articles
- [ ] Unavailable items shown dimmed; an ellipsis when more input is needed
- [ ] Standard icons; icons sparingly and uniformly within a group (all or none); no arbitrary icons
- [ ] Important items first; related items grouped with separators; mindful length
- [ ] Submenus sparingly: one level, about **five** items at most
- [ ] Toggled items: state-describing labels or checkmarks
- [ ] iOS layouts: small (row of **4** symbols), medium (row of **3**), large (list, default)

## 4.23 Pop-up buttons
- [ ] Flat list of mutually exclusive options; a useful default; predictable label; good when space is limited

## 4.24 Pull-down buttons
- [ ] Items directly related to the button; don't hide all of a view's actions in one; at least **three** items; destructive items flagged and confirmed (action sheet on iOS); a More (ellipsis) menu is a discoverability trade-off

## 4.26 Toolbars (navigation bar)
- [ ] Choose items deliberately; no overcrowding; a More menu only if needed
- [ ] Reduce custom toolbar backgrounds and tinted controls; use scroll edge effects instead
- [ ] No similar colours in toolbar labels and content; prefer monochromatic toolbars
- [ ] Standard components (concentric corner radii)
- [ ] A useful title per screen, concise (**under 15 characters**), not the app name
- [ ] Standard Back and Close buttons with standard symbols; never text labels "Back"/"Close"
- [ ] Clear item meanings; prefer symbols over text (except Edit-style actions); system symbols without borders (no outlined-circle symbols)
- [ ] `.prominent` style only for the key action (Done, Submit): **one** primary action, on the **trailing** side
- [ ] Groupings: navigation leading; critical actions in their own familiar sections; at most **three** groups; fixed space between text buttons
- [ ] iOS: only the most important items; large title that collapses on scroll (`prefersLargeTitles`)

## 4.28 Search fields
- [ ] Placeholder text describing scope; search as people type; suggestions; simplified results
- [ ] iOS placement: a search tab, a toolbar (bottom if there's room), or inline above the list it searches

## 4.30 Tab bars
- [ ] For navigation, not actions (toolbars hold actions)
- [ ] Visible across sections (hidden only by a temporary modal)
- [ ] Appropriate number of tabs; avoid overflow (More)
- [ ] Never disable or hide tab buttons; explain empty sections
- [ ] Tab labels, single words where possible
- [ ] SF Symbols, **prefer filled**
- [ ] Badges only for critical information (red oval with a white number)
- [ ] No similar colours in tab labels and content; prefer a monochromatic tab bar
- [ ] iOS: floats on Liquid Glass at the bottom; minimising on scroll goes with a bottom **accessory**; a dedicated search tab can sit at the trailing end
- [ ] Default **five or fewer** tabs

## 4.32 Action sheets
- [ ] Use an action sheet (confirmation dialog), not an alert, for choices about an intentional action; sparingly
- [ ] Single-line title; a message only if needed
- [ ] Cancel at the bottom; destructive choices prominent at the top, in the destructive style
- [ ] iOS: an action sheet, not a menu, for choices about an action; no scrolling action sheets

## 4.33 Alerts
- [ ] Sparingly; not merely to inform (prefer in-context communication)
- [ ] No alerts for common, undoable actions; do alert for uncommon, irreversible destructive actions
- [ ] No alerts at app startup (show cached content with a nonintrusive label)
- [ ] Title, optional message, at most **three** buttons
- [ ] Direct, neutral tone; title says what happened (never "Error" or a code); at most **two lines**; a sentence gets sentence case and a period, a fragment gets title case without
- [ ] Informative text only if it adds value; don't explain the buttons
- [ ] Buttons: one or two words describing the result; "OK" only for informational alerts; no "Yes"/"No"; always "Cancel" for cancelling; title case
- [ ] Most likely or default button trailing or top; Cancel leading or bottom; Cancel never the default
- [ ] Destructive style for destructive actions people didn't deliberately choose; always pair with Cancel
- [ ] Avoid scrolling alerts

## 4.34 Page controls
- [ ] For an ordered list of pages, centred at the bottom; at most about **10** dots; don't colour the indicator images

## 4.36 Popovers
- [ ] iOS: avoid popovers in compact environments (use sheets)

## 4.37 Scroll views
- [ ] Default scrolling gestures; make scrollability apparent
- [ ] Don't nest scroll views with the same orientation
- [ ] Scroll automatically to keep the relevant item in view (e.g. new chat messages), only as much as necessary
- [ ] Scroll edge effects: `automatic` style; only when content scrolls behind floating UI; one per view
- [ ] A page control when paging, with no scroll indicator on the same axis

## 4.38 Sheets
- [ ] Sheets for scoped tasks; full-screen modal for complex or prolonged flows
- [ ] One sheet at a time
- [ ] Buttons: Cancel/Close (dismiss without saving), Done (finish), Back (previous step); never all three together; Done paired with Cancel or Back
- [ ] iOS: Cancel on the **leading** edge of the top toolbar, Done on the **trailing** edge
- [ ] Resizable sheets: large and medium detents; consider medium on iPhone for progressive disclosure; a **grabber** in resizable sheets
- [ ] Swipe to dismiss supported; confirm with an action sheet if there are unsaved changes

## 4.39 Windows
- [ ] Not applicable (iPhone)

## 4.44 Pickers
- [ ] Pickers for medium-to-long lists; pull-down for short lists; logically ordered values
- [ ] Shown in context, not by switching views
- [ ] Coarser minute intervals in date pickers where sensible (e.g. 5 or 15)
- [ ] iOS date pickers: compact, inline, wheels or automatic; compact when space is constrained

## 4.45 Segmented controls
- [ ] For closely related choices; consistent control type (no mixing actions and selection)
- [ ] About **five** segments at most on iPhone; consistent segment sizes
- [ ] Text or images in one control, not both; nouns, **title case**
- [ ] iOS: switch closely related subviews; a tab bar for separate sections

## 4.46 Sliders
- [ ] Minimum leading, maximum trailing; no sliders for audio volume (use the volume view)

## 4.48 Text fields
- [ ] Text fields for small amounts of text; text views for more
- [ ] Placeholder hints plus labels where needed; secure fields for private data
- [ ] Field size matches the expected text; consistent spacing and widths; logical tab order
- [ ] Validate at the right time; number formatters
- [ ] iOS: a Clear button at the trailing end; the right keyboard type

## 4.49 Toggles
- [ ] Toggles for two opposing states; clear target; state differences obvious, not by colour alone
- [ ] iOS: switch style **only in list rows**; change the green only if necessary (with contrast)
- [ ] Outside lists, a toggle-behaving button rather than a switch

## 4.50 Virtual keyboards
- [ ] Keyboard type and `textContentType` match the content; custom Return key (`submitLabel`)
- [ ] Use the keyboard layout guide so fields and buttons stay visible above the keyboard
- [ ] Controls above the keyboard are relevant; Liquid Glass container if needed

## 4.51 Activity rings / 4.52 Gauges
- [ ] Not applicable

## 4.53 Progress indicators
- [ ] Determinate when possible; accurate, evenly paced
- [ ] Keep indicators moving; if a process stalls, explain and suggest actions
- [ ] Switch indeterminate to determinate when the duration becomes known
- [ ] A description if helpful, not vague ("loading")
- [ ] Indicators in a consistent location
- [ ] Let people halt processing (Cancel or Pause); warn about negative consequences
- [ ] iOS pull-to-refresh: also update automatically; a title only if useful (e.g. last update time)

## 5.1 App Shortcuts
- [ ] Offer App Shortcuts for the most common and important tasks (up to **10**)
- [ ] Optional single parameter; ask for clarification when information is missing
- [ ] Simple voice phrases that include the app name; natural variants
- [ ] Make shortcuts discoverable in the app (Siri tips)
- [ ] Enough detail for audio-only devices
- [ ] "App Shortcuts" and "Shortcuts" in title case; individual shortcuts in lowercase
- [ ] Order shortcuts by importance

## 5.3 Controls (Control Center, Lock Screen, Action button)
- [ ] Offer controls for actions that benefit from not launching the app; a descriptive symbol (on and off symbols for toggles); animated state changes; brand tint; Action button hint text with a verb; hide sensitive information when locked

## 5.4 Live Activities
- [ ] Tasks with a defined beginning and end, **≤ 8 hours**; glanceable; no ads; avoid sensitive information
- [ ] Match the app's look in light and dark; a logo mark without a container; text in **medium or heavier** weights
- [ ] Concentric margins; Lock Screen margin **14 pt**; animations **≤ 2 s**
- [ ] Tap deep-links to the right place; at most a single simple interactive element
- [ ] Start at appropriate times; easy to turn off; end immediately; dismissal after **15–30 min**
- [ ] Compact: narrow and snug to the camera; minimal shows updated information; expanded keeps relative placement
- [ ] Don't send push notifications alongside a Live Activity for the same updates

## 5.5 Notifications
- [ ] Consent first; concise, informative
- [ ] No repeated notifications for the same thing; don't tell people to do tasks in the app (offer actions instead)
- [ ] Use an alert, not a notification, for errors
- [ ] Handle the foreground gracefully (update a badge or the list)
- [ ] No sensitive information
- [ ] Title: short, **title case**, no ending punctuation; body: complete sentences in sentence case; no app name
- [ ] Generic text for hidden previews (`hiddenPreviewsBodyPlaceholder`)
- [ ] Actions: **up to four**; title-case labels; never an action that only opens the app; prefer nondestructive actions; SF Symbol per action
- [ ] Badges only for the unread count; kept current; no custom badge mimics

## 5.7 Status bars
- [ ] Content under the status bar is obscured (scroll edge effect); don't hide it permanently

## 5.10 Widgets
- [ ] A simple idea tied to the app's main purpose; quick access via deep links; prefer dynamic information
- [ ] Multiple sizes only when they add value; balanced density; only directly related information
- [ ] Brand elements used thoughtfully (small logo **top-right** if needed)
- [ ] Keep content up to date; show the last-update time if needed; system date and time refresh; animate changes **≤ 2 s**
- [ ] Simple interactivity; open the app at the right place
- [ ] Margins **16 pt** standard, **11 pt** for tight groupings; concentric corners (`ContainerRelativeShape`)
- [ ] System font, text styles and SF Symbols; text **≥ 11 pt**; no rasterised text; Dynamic Type **Large to AX5**
- [ ] Don't rely on colour for meaning (tinted and clear modes); full-colour images used judiciously
- [ ] Light and dark appearances; accented groups (`widgetAccentable`); vibrant contrast on the Lock Screen
- [ ] Realistic gallery preview; recognisable placeholder; description starts with an action verb, in sentence case; one description for all sizes
- [ ] Lock Screen accessory widgets: useful information, Always-On contrast
- [ ] StandBy: no background colours; scaled text; red-tint night mode

## 6.1 Action button
- [ ] Support essential functions via App Shortcuts (not "open app"); labels in **title case**, starting with a verb, present tense, at most **three words**; let actions run without leaving context (snippets, Live Activities)

## 6.3 Camera Control / 6.2 Apple Pencil / 6.4 Digital Crown / 6.5 Eyes / 6.6 Focus
- [ ] Not applicable to iPhone (or no camera feature)

## 6.7 Game controls
- [ ] Not applicable

## 6.8 Gestures
- [ ] More than one way to interact (voice, keyboard, Switch Control)
- [ ] Standard gestures behave as expected; no familiar gestures repurposed; no invented gestures for standard actions
- [ ] Immediate feedback; indicate when a gesture isn't available
- [ ] Custom gestures only when necessary: discoverable, easy, distinct, never the only way
- [ ] Shortcut gestures supplement standard ones (keep the Back button)
- [ ] Don't conflict with system gestures (edge swipes, three-finger undo, shake)

## 6.9 Gyroscope and accelerometer
- [ ] Not used (no motion UI)

## 6.10 Keyboards (physical)
- [ ] Support Full Keyboard Access; respect standard shortcuts; don't repurpose them
- [ ] Custom shortcuts only for the most frequent app commands; Command as the main modifier; modifier order Control, Option, Shift, Command

## 6.11 Nearby interactions / 6.12 Pointing devices / 6.13 Remotes
- [ ] Not applicable (iPhone touch app; no Ultra Wideband features)

## Appendix A: critical numbers that apply to Vaani
- [ ] Text: default **17 pt**, minimum **11 pt**; enlargement at least **200%**
- [ ] Contrast: **4.5:1** (up to 17 pt), **3:1** (18 pt and up, or bold); custom Dark Mode colours aim for **7:1**
- [ ] Controls: **44×44 pt** default, **28×28 pt** minimum; padding about **12 pt** with a bezel and **24 pt** without
- [ ] App icon **1024×1024 px**; images **@2x and @3x**
- [ ] Toolbar title **under 15 characters**; at most **3** groups; **one** prominent action
- [ ] Segmented control: about **5** segments on iPhone
- [ ] Notification actions: at most **4**; Time Sensitive only for events **within an hour**
- [ ] Widgets: margins **16/11 pt**; text **≥ 11 pt**
- [ ] App Shortcuts: at most **10**
- [ ] Rating prompt: system limit **3 per 365 days**; **1–2 weeks** between requests
