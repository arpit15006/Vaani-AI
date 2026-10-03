# Light mode proposal (H-01 option b, Phase 2)

For each item in `LIGHT_MODE_INVENTORY.md`: the proposed Light treatment and the rule it follows. **Nothing here is applied yet**, apart from the temporary artwork switch used to make the comparison screenshots (section B).

Screenshots are in `hig-screenshots/<screen>/<config>.png`:

| Config | What it shows |
|---|---|
| `light` | Light today: dark lock removed, nothing else changed |
| `light-a` | Light with artwork option A ("Pearl") |
| `light-b` | Light with artwork option B ("Graphite") |
| `light-contrast` | Light + Increase Contrast today |
| `dark`, `dark-contrast` | Dark, confirmed identical to before the lock was removed |

Dark stays exactly as approved. The one exception is the chat placeholder (C4), which fails in Dark today; its before and after are shown there.

---

## A. Decisions needed from you

1. **Artwork.** For the orb, the call-button glows, the backdrop top light, the intro studio light and the About portrait, pick A or B (or mix per item). See section B.
2. **Call screen.** Should the incoming and live call screens stay dark in both appearances? See section D. My recommendation is yes; your default was that every screen adapts.
3. **Sheets in Dark.** Should sheets keep the glass background in Dark? See C3. My recommendation is yes, so only Light changes.

---

## B. Artwork options (behind the temporary `-lightArt a|b` switch)

| Item | Option A, "Pearl" | Option B, "Graphite" | Compare | My pick |
|---|---|---|---|---|
| **Orb** (LM-08, LM-16) | A light pearl sphere (white 1.0 → 0.66), a soft contact shadow (black 16%, r22), a faint blue idle halo (Live 10%), grey rings when calling | Keeps the dark brand sphere, with a tight shadow (black 22%, r14), a defined rim (black 35%), a barely-there idle halo (black 6%), grey rings | `talk/light-a.png` vs `talk/light-b.png`; `call-ringing/light-a.png` vs `-b`; `call-live/…`; `chat/…` | **A.** In Light, a large dark disc is the heaviest thing on every screen it appears on; the pearl reads as the same object in daylight. **B** if you want the dark sphere as a fixed brand mark. |
| **Chat avatar** (LM-09) | Follows the orb: a small pearl with a hairline rim, no glow | Follows the orb: a small graphite ball, no glow | `chat/…` (once a conversation is showing) | Same as the orb |
| **Call-button glows** (LM-17) | A faint glow of the button's own colour (22%, r10) | A neutral drop shadow (black 16%, r8), no colour | `call-ringing/light-a.png` vs `-b` | **A.** It keeps the "lit" feel of Dark without the pink stain. |
| **Backdrop top light** (LM-10) | Flat white (none) | A faint wash of the site's blue at the top (Live 7%) | `today/light-a.png` vs `today/light-b.png`; `talk/…` | **B.** It gives Light the same depth the white top light gives Dark. |
| **Intro studio light** (LM-11) | A soft grey studio light behind the robot (black 6% → 1.5%), blue rim at 10%; page 1 lit with the site's blue | A blue wash behind the robot (Live 12% → 3%), blue rim at 16%; page 1 without a coloured top light | `intro/light-a.png` vs `intro/light-b.png` | **B.** The blue wash lifts the black robot and matches the backdrop pick. |
| **About portrait** (LM-13) | A pearl portrait with dark "AKP" (Text on pearl, above 8:1) and a soft shadow | The dark portrait kept, with a soft shadow instead of the blue glow | `about/light-a.png` vs `about/light-b.png` | Same as the orb |
| **About credit dot** | Follows the orb | Follows the orb | `about/…` | Same as the orb |

Whichever is chosen, the switch and the losing option are removed, and the colours move into the asset catalog (section E).

---

## C. Fixes with one clear answer

| ID | Fix | Rule |
|---|---|---|
| **C1** (LM-01) launch flash | Give `LaunchBackground` a light value (white, matching the first screen's `VaaniInk` in Light). Dark keeps rgb 5,5,5. iOS shows the variant for the current appearance at launch, and there's no text. | 3.8 "Make it nearly identical to the first screen… Match the device's… appearance mode", "Avoid text" |
| **C2** (LM-02, LM-03) system grey text | A new colour set, `VaaniListSecondary`:<br>• **Light:** Vaani's Secondary (84,84,88); **Light + IC:** 55,55,58<br>• **Dark** and **Dark + IC:** the values iOS draws today (147,147,153 and 167,167,174), so Dark looks the same<br>Applied to list section headers and footers, `LabeledContent` values, and empty-state descriptions. Contrast in section F. | 2.5 "Aim for sufficient contrast… minimum 4.5:1"; 2.1. (2.5 also says to prefer system label colours; here the system colour fails the minimum in Light, so contrast wins.) |
| **C3** (LM-04, LM-07) glass sheets | In Light, sheets use the system background (`.presentationBackground(.background)`), solid and elevated by iOS, so nothing behind shows through. **Recommended:** Dark keeps today's glass, which reads well over dark content. Alternative: solid in both, which makes Dark sheets a flat dark grey (a visible change). | 2.5 iOS "Prefer system background colors — the system switches base→elevated automatically for… modal sheets"; 2.11 |
| **C4** (LM-05) chat placeholder | A custom prompt colour set, `VaaniPlaceholder`:<br>• **Light:** Vaani's Tertiary (98,98,103) → 5.96:1; **Light + IC** → 9.39:1<br>• **Dark:** this **changes the approved Dark look** because Dark fails today. Before: rgb 96,96,99 on 37,37,37 = 2.45:1. After: Vaani's Secondary in Dark (163,163,163) ≈ 6.1:1. The placeholder becomes noticeably lighter in Dark, still dimmer than typed text (rgb 250). | 2.5 contrast; 2.1 |
| **C5** (LM-12) intro hint pill | Check it in Light once the art is chosen. If the label is weak on the light material over the robot, use the regular material with the vibrant label style. | 2.11 "Use vibrant colors on top of materials" |
| **C6** (LM-19) pairs under 7:1 | Leave as they are. Every pair passes 4.5:1 and Increase Contrast lifts all of them; darkening Tertiary further would flatten the hierarchy against Secondary. | 2.5 "strive for 7:1" is a goal, not a minimum |

---

## D. Should any screen stay dark? (bible 2.5: "In rare cases, use only a dark appearance")

**Proposal: keep the incoming and live call screens (`CallView`) dark in both appearances. Every other screen adapts.**

Why:
- **The context.** The morning call rings when you wake, often in a dark room. A full-screen white call would be glaring at exactly that moment.
- **The system precedent.** iOS's own full-screen call UI is dark whatever the appearance, and Vaani's call imitates it on purpose (Call mode rings like a phone call).
- **It's immersive.** For its whole length the call is one focused, full-screen experience. That's the "rare case" 2.5 describes (Stocks being its example), not a content screen people browse.
- **Cost.** The call screen already has its approved dark design and dark contrast numbers. Light-mode call artwork would need its own pass.

**Against:** a call answered in daylight with the app otherwise in Light switches to dark for the call. Some people prefer everything to follow the system. If you'd rather it adapt, the orb option you choose applies there too, and the screenshots `call-ringing/light-a.png` / `-b.png` and `call-live/light-a.png` / `-b.png` show how it would look.

Everything else adapts: Today, Briefings, Talk, Chat, People, Settings and their sheets, About, the intro and onboarding. The QR scanner draws over the camera and looks the same either way.

---

## E. How the fixes will be built (Phase 3)

- **No in-app appearance setting.** The app follows the system only. (2.5)
- **No hard-coded colours.** The chosen artwork colours move into asset-catalog colour sets with light, light + IC, dark and dark + IC values, under one name each. Possible names: `VaaniOrbHalo`, `VaaniOrbRim`, `VaaniOrbShadow`, `VaaniBackdropLight`, `VaaniStudioLight`, `VaaniCallGlow`. Sphere gradient stops become colour sets `VaaniOrbStop1` to `VaaniOrbStop4`. Hard-coded white and black stay only where they mean literal light or shadow in the dark appearance, and those move too. (2.4, 2.5)
- **Sheets:** use system background colours (C3). (2.5)
- **Live appearance changes:** everything reads colours from the environment or the asset catalog, so switching appearance with the app open (Control Center, or Auto at sunset) redraws without stale colours. A new UI test toggles the appearance while the app runs (Phase 4). (2.5 "possibly while your app runs")
- **Small batches**, each built, tested in light, light-contrast, dark, dark-contrast, ax5, rtl and bold, written into the report, and committed:
  1. Launch screen
  2. Text tokens (C2, C4)
  3. Sheets
  4. Artwork (the chosen option, then the switch removed)
  5. Call screen (dark-only or adaptive, as you choose)

---

## F. Contrast: every text colour on every light surface

**Surfaces:**
- **page:** the backdrop, `VaaniInk` (white)
- **card:** `VaaniSurface`
- **raised:** `VaaniRaised`
- **list row:** white plus `VaaniRowFill`
- **sheet:** the system background (C3)

Values are Light / Light + Increase Contrast. Below 4.5:1 is marked ✗; between 4.5 and 7:1 is marked (·). Every **proposed** value passes.

| Text colour | page | card | raised | list row | sheet |
|---|---|---|---|---|---|
| Text | 19.43 / 21.00 | 17.42 / 18.82 | 15.48 / 16.73 | 18.00 / 17.96 | 19.43 / 21.00 |
| Secondary | 7.55 / 11.85 | 6.77 (·) / 10.62 | 6.01 (·) / 9.44 | 6.99 (·) / 10.14 | 7.55 / 11.85 |
| Tertiary | 6.07 (·) / 9.38 | 5.44 (·) / 8.40 | 4.84 (·) / 7.47 | 5.62 (·) / 8.02 | 6.07 (·) / 9.38 |
| Live (blue) | 6.41 (·) / 7.86 | 5.74 (·) / 7.04 | 5.11 (·) / 6.26 (·) | 5.94 (·) / 6.72 (·) | 6.41 (·) / 7.86 |
| Answer (green) | 6.54 (·) / 7.87 | 5.87 (·) / 7.05 | 5.21 (·) / 6.27 (·) | 6.06 (·) / 6.73 (·) | 6.54 (·) / 7.87 |
| Hang Up (red) | 6.59 (·) / 8.41 | 5.91 (·) / 7.54 | 5.25 (·) / 6.70 (·) | 6.10 (·) / 7.19 | 6.59 (·) / 8.41 |
| Attention (amber) | 6.90 (·) / 8.21 | 6.18 (·) / 7.36 | 5.49 (·) / 6.54 (·) | 6.39 (·) / 7.03 | 6.90 (·) / 8.21 |
| White on a Live / Answer / Hang Up / Attention fill | 6.41 / 6.54 / 6.59 / 6.90 (·), and 7.86 / 7.87 / 8.41 / 8.21 with IC | | | | |
| Dark text on WhatsApp green (`VaaniOnWhatsApp`) | 10.26 / 10.58 | | | | |
| **Today, iOS system secondary** (headers, footers, values, empty states) | **3.44 ✗** / 5.97 | – | – | **3.36 ✗** / 5.42 | **3.24 ✗** / 5.54 |
| **Proposed `VaaniListSecondary`** | 7.54 / 11.86 | 6.75 (·) / 10.63 | 6.00 (·) / 9.45 | 6.97 (·) / 10.13 | 7.54 / 11.86 |
| **Today, iOS placeholder** | 1.73 ✗ (composer) / 4.52 (·) | | | | |
| **Proposed `VaaniPlaceholder`** | 5.96 (·) composer / 9.39 | | | | |

In **Dark**, the proposed colour sets keep today's values for list text (6.27:1, unchanged). The placeholder goes from 2.45:1 ✗ to about 6.1:1 (C4).

The (·) pairs are all coloured accents or tertiary text: they pass 4.5:1, and Increase Contrast brings most above 7:1 (C6).
