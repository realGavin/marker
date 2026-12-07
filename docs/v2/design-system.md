# Marker design system

**Version 1.1**

Marker is an iOS golf travel app. The approved photo-led direction gives Explore a sense of place, Trips a readable workspace, and My Golf a distinct collector card. This reference records the approved visual baseline and marks proposed consistency fixes where the app still varies. [Machine-readable tokens](design-system.tokens.json)

## Design decisions

- Show the course or landscape first when it helps someone choose where to play. Give decisions, dates, prices, and itinerary details a solid reading surface.
- Use a single clear action per section. Write what it does in the golfer’s language, such as **Plan a trip**, **Add to trip**, or **Log a played course**.
- Reserve brass for selection and emphasis. Keep the black-and-gold collector card distinct from the charcoal around it.
- Use the same navigator, course names, location hierarchy, and interaction states throughout. Connect editorial guides, maps, trips, and logs through the same real course records.

## Color

| Token | Value | Use |
|---|---|---|
| Canvas | `#F5F6F7` | Reading surfaces, lists, itinerary, default cool neutral background |
| Surface | `#FFFFFF` | Sheets, raised controls, opaque light-glass fallback |
| Ink | `#191B1D` | Titles, body, neutral filled actions |
| Secondary ink | `#51565D` | Locations, dates, supporting text and inactive tabs |
| Divider | `#DADDE1` | Hairline row boundaries and decorative separators |
| Editorial charcoal | `#26322F` | Dark photo fallback, My Golf cover, opaque hero controls |
| Brass text | `#76591F` | Active tab, links and short selected labels on cool canvas |
| Brass accent | `#8C6D35` | Quiet decorative accent or small text on white |
| Brass fill | `#836526` | Filled accent action with white text, as in My Golf |
| Collector black | `#141414` | Collector card and exported card |
| Collector gold | `#C9A227` | Handle, earned rank, and collector highlights |
| Map marker | `#A78543` | Default course pin, with visible ring and core |
| Map panel | `#22342F` | Opaque selected-course preview |
| Map metadata | `#E3EBE7` | Supporting text on opaque map panels |

Use names, icons, or shapes alongside status colors. A visited pin can use evergreen `#2C5F49` and a saved pin can use gold. An open preview also needs a ring. For new validation states, use the existing error UI until a shared status palette is adopted.

| Text on surface | Ratio | Rule |
|---|---:|---|
| Ink on canvas | 15.96:1 | Default body and headings |
| Secondary ink on canvas | 6.84:1 | Small supporting text |
| Brass text on canvas | 6.03:1 | Active labels and links |
| Brass accent on canvas | 4.46:1 | Use brass text for small essential copy |
| White on brass fill | 5.45:1 | Filled accent actions |
| Collector gold on collector black | 7.62:1 | Card accents and handles |
| White on editorial charcoal | 13.29:1 | Photo fallback and dark controls |

The ratios are for opaque pairs. Use 4.5:1 for ordinary text, 3:1 for qualifying large text, and 3:1 for essential control boundaries and states. Verify contrast on the **rendered** glass and photography in light and dark areas. Hairline dividers can be subtle when space and labels already distinguish the rows. [W3C contrast criteria](https://www.w3.org/TR/WCAG22/#contrast-minimum)

## Typography

Use Manrope for Marker content and controls. Use Light for large editorial titles, Regular for body and metadata, and Medium for map course names and controls. The `marker.` wordmark, collector card typography, and system-provided alerts use their established iOS system treatments. Map annotations follow the map’s glyph set. [Manrope source and license](https://github.com/google/fonts/tree/main/ofl/manrope)

| Role | Default size / weight | Example |
|---|---|---|
| Wordmark | 37 pt / 800 | `marker.` |
| Tab screen heading | 34 pt / 500 | Trips |
| Feature title | 30–32 pt / 300 | Monterey weekend |
| Section heading | 22 pt / 700 | Editor’s guides |
| Course preview title | **20 pt / 500** | Pebble Beach Golf Course over the map |
| Course or trip row title | 16–17 pt / 600 | Bandon weekend |
| Body and control labels | 16 pt / 400 or 600 | Course details and Plan a trip |
| Metadata or credits | 13 pt / 400 | Pebble Beach, CA |
| Tab label | 11 pt / 600 | Explore |
| Collector stat | 26 pt / 200 | 2 |

The scale gives defaults at standard text size. Let names and dates wrap, expand rows with larger text, and keep the primary action available. Preserve the medium weight in the map preview. Font weight can distinguish hierarchy without shrinking the label. `ui/Typography.tsx` loads the local static Manrope faces and preserves native text scaling. It uses system text if the font assets cannot load.

## Spacing and shape

- Use a 4 pt spacing grid with 20 pt page gutters and 28 pt between feed sections. Use 8–16 pt within a group. Full-width heroes and the full-screen map extend beyond the page gutters.
- Size common primary actions around 50 pt high and use a 44 × 44 pt minimum hit region. Allow rows to grow with their text. [Apple button guidance](https://developer.apple.com/design/human-interface-guidelines/buttons)
- Use 12 pt for photo tiles and the collector card, 15 pt for glass search and hero actions, 23 pt for round map controls, 24 pt for the map preview, and 25 pt for the floating tab bar. Small row thumbnails can use tighter corners. Use one subtle separator for a list row.
- The floating tab bar is 62 pt high, 15 pt in from each side, and at least 10 pt from the bottom. The implementation positions it at `max(10, bottomSafeArea − 5)`; scroll content also reserves the bar’s height plus 24 pt of breathing room. Use the device’s safe area and keyboard insets.

## Materials, photography and motion

| Material | Apply it to | Fallback |
|---|---|---|
| Light regular Liquid Glass | Floating Explore, Trips, My Golf tab bar | Opaque white, same position and size |
| Dark clear Liquid Glass | Search and key actions over a hero, floating map controls | Opaque charcoal with white labels |
| Denser dark frost | One selected-course panel on the map | Map panel color so the course name remains readable |
| Opaque neutral | Itinerary, logs, settings, filter lists, forms, and credits | Same solid surface |

The floating bar belongs to the three primary tabs. Hide it on the immersive Explore map and while typing. Keep navigation, selection, and hit areas stable with Reduce Transparency or when the native material is unavailable. Prefer native transitions and press feedback. Respect Reduce Motion rather than requiring a zoom, spring, or parallax effect to explain navigation. [Apple materials guidance](https://developer.apple.com/design/human-interface-guidelines/materials)

Use real, licensed course photography with a readable focal point. Use sourced aerial imagery when ground photography is unavailable, and a quiet placeholder when neither is available. For a full-width hero, inspect the crop and scrim on the actual device. Preserve the image creator, source, license, and crop or resize note behind one **Photo credits** link. Keep map attribution accessible beside the small MapLibre mark at the lower right of the map. [Creative Commons attribution guidance](https://wiki.creativecommons.org/wiki/Recommended_practices_for_attribution)

## Components

| Component | Anatomy and interaction | States to review |
|---|---|---|
| Floating tab bar | Compass and **Explore**, trail sign and **Trips**, flag and **My Golf**. Pair a selected label with system selected state. Use the shared dock. | Each selection, keyboard, full-screen map, opaque fallback |
| Editorial hero | Full-width source photo or charcoal fallback, safe-area-aware heading, one primary next action where needed, local scrim for white text | Bright and dark photo, missing image, two-line title, large text |
| Search and map action | Clear input label, city or course results, a wide **Map** button, and clear dismissal. Keep an accessible map shortcut after scrolling. | Idle, typing, no matches, area or location unavailable |
| Course and trip row | Real thumbnail when useful, title, one metadata line, chevron for navigation. Give bookmark or overflow its own target. | Long name, no photo, saved/played, unavailable actions |
| Map control and preview | Rounded controls and small credits; a selected pin opens a single preview with medium-weight title, thumbnail, location, and **View course**. | Clusters, selected/visited/saved pins, keyboard, no course data |
| Primary action | Ink or the approved brass fill on solid content. Glass on photographic headers. Use the same verb across screens. | Pressed, working, disabled, successful completion |
| Sheet and overflow | Native sheet for a group of options; overflow for a small set of secondary actions. Label close and return focus to the trigger. | Open, cancel, confirm, error, larger text |
| Collector card | Collector black, same dotted US map, recorded courses and earned markers, gold identity accent, stable stats. Keep the share export composition separate from the surrounding screen. | Guest example, zero or many courses, long handle, PNG share |
| Photo credits | One underlined text action. Show the author/source and license links in the sheet. Group identical public imagery sources. | Closed, open, close, source and license links |

Use outline icons already available in the app. Pair unfamiliar icons with text; add a clear VoiceOver label to standalone icon buttons. Static badges label a meaningful state and have no button styling.

## Screen patterns

### Explore and course discovery

Lead with fast course or destination search, map access, and one real editorial feature. Follow with a short guide rail and an area control near the local courses it affects. The course detail page uses one canonical name and location, explicit **Save**, **Add to trip**, and **Log play** actions, and a clear booking path when a verified channel exists. Recommendation rows say why the course is relevant in plain language, such as a sourced ranking, standout setting, or known access. Show ranking source and edition when available.

The full-screen map is a contextual view with a clear route back to Explore. Keep search and list alternatives available to people who cannot use the map comfortably. A course selection preserves geographic context when the user returns. **Filters** uses the same light Liquid Glass bottom sheet as **List view**. Use wrapping chips, a brass selected treatment, and a separate applied count on the map control. Keep the active list layer named above the sheet and in its header.

Course pages lead with a full-width sourced photo and floating glass Back, Save and More controls. Swipe the cover when there are multiple photos, indicated by small dots. Tapping the cover opens the album at the selected photograph. Use a cool neutral reading surface for the Manrope Light title, primary Add to trip and secondary Log play actions. Keep Course details above Weather. Both use light Liquid Glass headers to toggle content in place. Pair the setting label with a distinct tinted glyph. Show the short description and available Access, Setting and Season facts under Course details. Weather opens a compact, attributed table with a dated daytime forecast for each of seven course-local dates including today. The visit actions use light glass above rows for tee-time reminders and course ratings. **Rate the course** opens a floating sheet in regular Liquid Glass with an opaque fallback. Show the overall rating first, with round notes and condition scores available as optional details. Open this sheet after a successful played log. Dismissing it keeps the course marked as played. On photo-led screens, let the content scroll behind the status indicators. Switch the indicators from light to dark as the reading surface reaches them. Keep persistent controls in their individual glass surfaces. Keep estimates visible beside the related facts.

### Trips and planning

Show the next dated trip on its actual or sourced cover. Give drafts, history, and trip ideas distinct sections on the same library page. Keep **Plan a trip** visible without requiring an existing trip. In the trip workspace, use one chronological itinerary, one expandable map, and direct course edits. Add unscheduled recommendations to the draft without asking for a day up front. Keep AI assistance optional.

A date and round count describe a plan. **Tee time not recorded** describes an unrecorded reservation. Use **Booked** only when a booking was actually recorded or verified. Distinguish green-fee bands and estimates from a quoted fee. Keep external booking actions explicit.

### My Golf

Start with the black collector card over a dark, sourced golf photograph. Follow the signed-in card with a glass **Share my card** action, a brass **Log play**, then Played courses, Want to play, My lists, and Stats. The guest cover says **Sign in to build your card** and shows a blank card with dashes for its stats. Rank, counts, and gold pins come from the golfer’s actual records. Preserve the export’s legibility and the golfer’s privacy.

### Profile

Use the passport photograph for a short identity header with a floating glass Back control. Group profile edits and membership under Account, tee-photo nudges under Preferences, and friends and rewards under Community. Keep the shareable collector card available below these settings. Use the cool neutral reading surface and separate sign-out and account deletion from everyday controls.

## States and writing

| State | Show |
|---|---|
| Loading | Stable header and rows or a native progress indicator with an accessible description |
| Empty | One clear reason and the next useful action, such as **Plan a trip** |
| No matches | Preserve the query and offer a way to change it or clear filters |
| Partial data | Keep the usable content, show the missing field explicitly, and use a quiet photo fallback |
| Recoverable error | Plain-language message with Retry where it can help. Keep a draft or query in place |
| Confirmation | The action and the changed item, or Undo when an action can be reversed safely |

Use numeric or status language only when supported by the underlying data. Use **Want to play**, **Played**, **Add to trip**, and **Check tee times** consistently. Reserve all caps for collector labels and a small number of editorial captions.

## Adoption and verification

The JSON is a design handoff in [DTCG format](https://www.designtokens.org/tr/2025.10/format/). It records values and aliases for later token consolidation. Native iOS uses logical points; DTCG exports the corresponding logical numeric values in `px` and these should map to React Native numbers, with no device-density conversion.

Start with the components already in use.

| Area | Current source | Next consistency fix |
|---|---|---|
| Core colors and spacing | `apps/mobile/src/ui/theme.ts` and `packages/skins/golf/src/index.ts` | Move legacy warm canvas and low-contrast metadata to the cool semantic pair as screens are revised |
| Glass and navigation | `apps/mobile/src/ui/EditorialChrome.tsx`, `apps/mobile/src/ui/ExploreMap.tsx` | Share native glass availability and fallback handling while preserving the distinct preview material |
| Rows, imagery and credits | `apps/mobile/src/ui/Discover.tsx`, `TripPhoto.tsx`, `PhotoCredits.tsx` | Consolidate repeated row styles where anatomy and actions match |
| Trip and collector patterns | `apps/mobile/src/ui/TripWorkspace.tsx`, `TripRecommendations.tsx`, `ShareCard.tsx` | Apply shared layout and type roles as these screens are revised |

The old warm surface `#F6F4EF` and secondary ink `#85858A` are still in the legacy theme. That pair tests at **3.34:1** for small text. Adopt `#51565D` for equivalent secondary text on the cool canvas when migrating a screen.

For each significant UI change, compare the iOS simulator against the approved visual at a compact and standard phone size. Check normal and large text, VoiceOver focus and announcements, Reduce Transparency, Reduce Motion, and bright/dark map or hero imagery. Exercise loading, empty, failed, and partial data wherever those states can occur. Use an actual simulator capture as evidence of shipping behavior. Use the generated specimen to discuss composition and the token file for exact values.
