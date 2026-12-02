# 0005 — Design tokens, honest course classification, and a de-duplicated Discover feed (V2 step two)

Status: accepted — 2026-12-01. Contract: [`docs/v2/architecture.md` §5.2, §6.1](../v2/architecture.md).

## Context

A second outside review (after step one, decision 0004) kept the three-tab structure and asked
for three P0 fixes before any new features:

1. **Discover repeated itself and mislabelled courses.** The same courses showed up in several
   carousels, and "Coastal" or "Mountain" collections held inland courses. The cause was in our
   tags: the V1 pin tags `coastal` (within 3 km of an OSM coastline) and `mountain` (a large
   elevation range) are *setting* facts, but the app showed them as if they were the course's
   *style*, the same as the DNA style `links` or `parkland`.
2. **No consistent visual system.** Corner radii were 3–4 pt on some screens and 16 on others, and
   titles, sections and captions had no clear hierarchy.
3. **The course page buried its best features.** The 3D Course Atlas and "add to a trip" were hard
   to find.

## Decision

1. **Setting and style are separate filter groups.** The setting keys are renamed so the label
   says what was actually measured:
   - `coastal` → `near-coast`, labelled "Near the coast";
   - `desert` → `arid`, labelled "Desert climate";
   - `mountain` is dropped, because an elevation range alone doesn't make a mountain course
     ("Hilly" in the terrain group covers it);
   - `wooded` and `open` are unchanged.

   The style keys (`links`, `parkland`, `desert`, `coastal`, `mountain`) now come only from
   `attrs.dna.style`.
2. **Filters that match no courses are hidden**, on the map and in Discover (counted from the
   bundled pins at load time). An empty "Hard" or "$$$" filter is never shown.
3. **Until pins.json is regenerated,** the app translates the legacy V1 keys on load
   (`lib/pins.ts`, `normalizeTags`). This only applies to pins with no DNA difficulty tags, which
   marks them as built before DNA.
4. **Discover shows each course at most once per feed** (a shared `used` set). It is location-aware:
   a "Near me / {state}" header with a Change picker, stored in `discover-area-v1`.
   - Feed order: spotlight trip idea → near you → find your next round → worth the drive (45–150
     min) → explore by experience → editor's collections → trip inspiration.
   - Experiences are tiles that open the map filtered and centred on the area, not more
     carousels. A tile appears only when at least 3 courses match.
5. **Design tokens** (golf theme in `packages/skins/golf`, spacing in `apps/mobile/src/ui/theme.ts`):

   | Token | Value |
   |---|---|
   | Page padding | 20 pt (`spacing.page`) |
   | Section spacing | 28 pt (`spacing.section`) |
   | Card radius | 12 pt |
   | Control radius | 10 pt |
   | Chip and sheet radius | 16 pt |
   | Primary button height | 48–50 pt (`BUTTON_H`) |
   | Screen title | 28/700, left-aligned, not uppercase |
   | Section heading | 20/600, sentence case |
   | Body | 15–17 pt |
   | Metadata | 12–13 pt |

   - Warm off-white background `#F6F4EF` with lighter hairlines.
   - Cards are borderless on that background; borders are used only where a control needs them.
   - One brand accent; outline icons throughout. The Trips tab icon is a trail sign, not an
     aeroplane.
   - Segmented controls are compact: a quiet track, with the selected segment raised on white.
6. **Course page, top to bottom:** hero → name → relationship banner →
   - **Save / Add to trip / Log play**;
   - **"Explore the course"**: the hole count and derived stats, and the primary "Open Course
     Atlas" button. The duplicate "Walk the course" button under the hero is gone, but tapping the
     hero still opens the Atlas;
   - **"Plan your visit"**: "Book a tee time" (only when partner channels exist), directions,
     website, call, and compare;
   - then the relationship-ordered sections. The large title hands off to a compact header title
     once it scrolls out of view.
   - "About the course" labels each derived value **estimated**, or **open data** where it comes
     straight from OSM.
7. **Add to trip** (`ui/AddToTripSheet`) is a plain itinerary edit: it appends the course to the
   trip's last day, or starts "{course} trip". It makes no AI call, so it never uses the monthly
   planner allowance.

## Consequences

- **Run `pnpm --filter @marker/etl etl pins` on a machine with the full `places.json`** to emit
  the new keys. The in-app translation then stops applying, because regenerated pins carry DNA
  tags.
- Saved V1 map filters that used `coastal` or `mountain` silently match nothing after the
  regeneration. Map filters aren't persisted, so this affects nobody today.

## Not in this step (P1/P2 from the review)

- Map styling, camera persistence across launches, and a map preview sheet.
- Trips as a persistent workspace.
- Results-first destination recommendations.
- A My Golf guest preview.
- Licensed photography and wider hole-map coverage.
- Connecting a finished trip to logging rounds, which needs the `rounds` table noted in 0004.
