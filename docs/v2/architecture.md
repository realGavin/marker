# Marker Golf V2 — "See the course before you book"

Status: building on branch `v2` (started 2026-12-01). This file is the **contract** every V2
workstream builds against: table and column names, RPC signatures, file formats, URL layouts.
Change it here first, then in code.

## 0. Repositioning (what changed from V1)

Marker is now a **golf app**, full stop. The niche-agnostic engine/skin split is retired:

- Golf vocabulary is allowed everywhere (app, core, SQL, functions). The engine-purity lint is
  removed from `pnpm verify`. New tables/columns use golf names (`holes`, `tees`, `course_*`).
- Existing generic names stay where they already are (`places` = courses, `place_logs` = rounds
  played / want-to-play, `visit_times` = tee-time reminders). Renaming applied tables is churn
  with no user value; new code may alias freely.
- `packages/skins/golf` survives as the **golf config module** (theme, labels, attribute schema,
  seeds, booking channel catalogue). New config goes there; new *logic* may live in the app.
- Constitution rule 5 ("no hole-by-hole data, no tee-time booking") is replaced: V2 ships
  hole-by-hole data from open sources and **outbound** links to booking partners. We still never
  take a booking or a payment for a tee time, and we never show live distances (no rangefinder).
- AI rule: still no per-user live AI except the Trip Planner. New AI work (hole renders, review
  summaries) is **per-course batch** — cost is bounded by the catalogue, not by users.

## 1. Data sources (all flat-cost or free)

| Need | Source | Notes |
|---|---|---|
| Hole lines, tees, greens, fairways, bunkers, water, woods | OpenStreetMap via Overpass (`golf=hole/tee/green/fairway/bunker/water_hazard/lateral_water_hazard`, `natural=wood/tree/water`, `landuse=forest`) | `golf=hole` ways run tee→green; tags `ref`, `par`, `handicap`, `dist` |
| Terrain | USGS 3DEP bare-earth DEM, ImageServer `exportImage` (float32 GeoTIFF, EPSG:4326, ~2 m), cached in `data/3dep/`; fallback AWS Terrain Tiles (Terrarium PNG, z15) outside 3DEP coverage or with `MARKER_ELEVATION=terrarium` | public, no key; USGS EPQS for point checks. The Terrarium tiles come from an older 3DEP snapshot and were up to 23 m off on regraded ground at Talega (2026-12-01) |
| Aerial texture | USGS NAIP ImageServer `exportImage` (already used by `etl photos`) | public domain |
| Greenness | Sentinel-2 L2A COGs via Element 84 Earth Search STAC (`https://earth-search.aws.element84.com/v1`) | NDVI from B04/B08, read with `geotiff` range requests |
| Weather | NWS `api.weather.gov` (points → hourly forecast), called from the device | free, no key, US only, needs a User-Agent |
| Booking channels | Detected from the course's own website (known engine signatures) + course-managed | links only |
| Hole renders | Batch img2img over our own 3D capture: **local GPU by default** (SDXL + ControlNet canny, `tooling/gpu`), Replicate optional | labelled "AI-rendered"; strength capped at 0.72 so water/bunkers are never swapped |
| Review summaries | **Local GPU by default** (Qwen3-8B on vLLM, `tooling/gpu`), Claude Batch optional; **public** in-app text only | see §4.6 |
| Payments for courses | Stripe (webhook → `course_subscriptions`) | mirrors the RevenueCat pattern |

## 2. Storage layout (Cloudflare R2, served by `infra/tile-worker`)

```
scenes/{slug}/scene.json      3D scene manifest (§3)
scenes/{slug}/terrain.png     Terrarium-encoded heightmap
scenes/{slug}/aerial.jpg      NAIP texture covering the same bbox
views/{slug}/{hole}-{kind}.jpg   AI-rendered hole views; kind ∈ tee_ahead|tee_left|tee_right
views/{slug}/overview.jpg     AI-rendered overview
ugc/{photo_id}.jpg            approved golfer photos (copied here on approval)
tours/{slug}/manifest.json    paid drone tour (exists ⇔ tour published); §5.3
viewer/                       built viewer (also bundled into the worker)
```

Worker routes (all GET, CORS `*`, edge-cached):
`/scenes/{slug}/{file}` · `/views/{slug}/{file}` · `/ugc/{id}.jpg` · `/tours/{slug}/{file}` ·
`/viewer/` (viewer HTML) · `/embed/{slug}` (course-embeddable tour page, 404 unless a tour
manifest exists) · `/manage` (course dashboard page). Mutable files (`scene.json`,
`manifest.json`) get `max-age=3600`; images `immutable` (new content = new filename).

## 3. Scene manifest (`scene.json`, version 1)

Local metric frame centred on `origin`: **x = metres east, z = metres south (−z is north),
y = metres above `terrain.minElevM`** (three.js y-up convention).

```jsonc
{
  "version": 1,
  "slug": "pebble-beach-golf-links-ca",
  "name": "Pebble Beach Golf Links",
  "origin": { "lat": 36.5683, "lng": -121.9497 },
  "bbox": [west, south, east, north],           // WGS84 degrees
  "extentM": { "width": 1800, "depth": 1400 },  // x span, z span
  "terrain": { "file": "terrain.png", "encoding": "terrarium",
               "width": 512, "height": 400, "minElevM": 2.1, "maxElevM": 61.7,
               "source": "usgs-3dep" | "aws-terrarium" },  // absent on older scenes = aws-terrarium
  "aerial": { "file": "aerial.jpg", "width": 2048, "height": 1593 },
  "trees": [[x, z, heightM], ...],              // optional, ≤ 6000, from OSM woods/trees
  "water": [[[x, z], ...], ...],                // optional polygons
  "courseElevM": { "min": 88.3, "max": 170.0 }, // optional: elevation range inside the course boundary
  "tour": [[[x, z], ...], ...],                 // overview-only scenes: golf-corridor centrelines, flyover order
  "holes": [{                                   // [] = overview-only scene (holes not mapped in OSM)
    "number": 1, "par": 4, "handicap": 6,       // par/handicap null when not tagged
    "lengthYds": 380, "lengthSource": "osm_dist" | "geometry",
    "tee":   [x, y, z],                         // back tee = first vertex of the hole line
    "green": [x, y, z],                         // green centre (OSM green polygon or last vertex)
    "path":  [[x, z], ...],                     // hole centreline (OSM golf=hole), tee→green
    "elevChangeFt": 46,                         // tee minus green, + = tee above green
    "tees": [{ "name": "Blue", "color": "#1f4fd1", "pos": [x, y, z], "yards": 380 }]
  }]
}
```

Terrarium decode: `elev = R*256 + G + B/256 − 32768` (metres). Pixel (0,0) is the bbox
north-west corner; the PNG spans `extentM` exactly. `aerial.jpg` spans the same bbox.

**Overview-only scenes.** When OSM has no hole lines for a course, `etl scene` still builds the
course boundary (+120 m) in 3D with `holes: []`. The viewer then opens straight to the overview,
shows no tee modes or hole strip, and labels the info box with `courseElevM` in feet. Its
Flyover is a **course flyover**: `tour` holds the centrelines of the course's mapped
`leisure=golf_course` corridors (raster medial path per corridor, `tooling/etl/src/v2/tour.ts`),
chained nearest-end-first from the west. The viewer flies them ~60 m above the ground and climbs to
~130 m between corridors; without `tour` it orbits the course. It covers only what OSM maps.

## 4. Database (one migration set: `supabase/migrations/20261201*`)

All new user tables: RLS on, default deny. Catalogue tables: public read, written only by the
service role (ETL) unless a policy below says otherwise. Helpers live in schema `private`.

### 4.1 Holes
- `holes(id uuid pk, place_id uuid → places, number smallint 1..36, par smallint 3..6 null,
  handicap smallint 1..36 null, length_yds int null, length_source text check in
  ('osm_dist','geometry','scorecard','manager') null, tee geography(point) null,
  green geography(point) null, path geography(linestring) null, tee_elev_m real null,
  green_elev_m real null, source text not null default 'osm', source_ref text,
  updated_at, unique(place_id, number))`
- `hole_tees(id uuid pk, hole_id → holes, name text, color text null, yards int null,
  position geography(point) null, source text, unique(hole_id, name))`
- `tee_sets(id uuid pk, place_id → places, name text, color text null, total_yds int null,
  rating numeric(4,1) null, slope smallint null, source text, unique(place_id, name))`
- RPC `course_holes(place uuid) returns jsonb` — ordered array: `{id, number, par, handicap,
  lengthYds, lengthSource, elevChangeFt, tee:{lat,lng}, green:{lat,lng}, tees:[{name,color,yards}],
  rating:{avg,count}|null}`.
- RPC `holes_near(lat float8, lng float8, radius_m int default 60) returns table(hole_id uuid,
  place_id uuid, slug text, place_name text, number smallint, distance_m real)` — tee boxes near
  the caller, for the "on a tee" photo prompt. `authenticated` only. Radius clamped to ≤ 150.

### 4.2 Hole views (AI renders, golfer photos, drone stills)
- `hole_views(id uuid pk, place_id → places, hole_id → holes null (null = course overview),
  kind text check in ('tee_ahead','tee_left','tee_right','overview'),
  source text check in ('ai_render','photo','drone'), asset_url text, photo_id uuid null →
  course_photos, model text null, active bool default true, created_at)`
- View `best_hole_views` — one row per (place_id, hole_id, kind), priority
  `photo > drone > ai_render`, newest first. Clients read only this view.

### 4.3 Golfer photos (UGC)
- `course_photos(id uuid pk, place_id, hole_id null, user_id → profiles, storage_path text,
  public_url text null, kind text check in ('tee_view','general'), heading_deg real null,
  status text check in ('pending','approved','rejected') default 'pending', reject_reason text,
  created_at, reviewed_at)`
- Upload: device writes to Supabase Storage private bucket `course-photos` at
  `{auth.uid()}/{uuid}.jpg` (storage policy: insert own folder only), then calls RPC
  `submit_course_photo(place uuid, hole uuid, kind text, heading_deg real, storage_path text)
  returns uuid`. Status is always forced to `pending` server-side. Rate cap: 20/day/user.
- RLS: select own rows, or `status='approved'` rows (minus blocked authors via
  `private.is_blocked_pair`). Reporting reuses `report_content('photo', id, reason)` — extend
  its target_type check.
- Approval: edge function `moderate-photo` (admin JWT allow-list `ADMIN_USER_IDS`) copies the
  object to R2 `ugc/{id}.jpg`, sets `public_url`, `status='approved'`. A trigger on approval
  inserts a `hole_views` row (source `photo`) when `kind='tee_view'` and `hole_id` is set,
  and a `reward_events` row.

### 4.4 Ratings per hole
- `hole_ratings(user_id, hole_id, rating smallint 0..20, created_at, updated_at,
  primary key(user_id, hole_id))`, RLS crud-own.
- View `hole_rating_stats(hole_id, avg_rating numeric, rating_count int)` — only `count ≥ 3`.
- Course ratings already exist (`place_logs.rating`, `place_rating_stats`).

### 4.5 Conditions
- `course_greenness(place_id, observed_on date, ndvi real, status text check in
  ('green','brown','dormant'), cloud_pct real, source text default 'sentinel-2-l2a',
  primary key(place_id, observed_on))`. RPC `course_greenness_trend(place uuid, weeks int
  default 26) returns table(observed_on date, ndvi real, status text)`.
- `course_notices(id uuid pk, place_id, kind text check in ('aeration','maintenance','closure',
  'event','conditions'), title text ≤ 80, body text ≤ 1000, starts_on date, ends_on date null,
  author_id → profiles, created_at)`. Public select of rows where `ends_on is null or
  ends_on ≥ current_date - 1`. Insert/update/delete only when
  `private.is_course_manager(place_id) and private.course_has_feature(place_id,'condition_feed')`.
- Community aeration: a new condition kind `aeration` in the golf config (the DB already
  accepts any normalised kind ≤ 40 chars).
- Golfer condition reports already exist (`report_condition`, `condition_summary`).
- Weather is fetched on-device from NWS; nothing stored.

### 4.6 Course DNA + AI summary
- DNA lives in `places.attrs.dna` (written by ETL, validated by the golf attribute schema):
  ```jsonc
  { "style": "parkland"|"desert"|"links"|"coastal"|"mountain",
    "hilliness": 0-100, "walkability": 0-100, "fairwayWidthYds": 38,
    "treeCoverPct": 31, "waterHoles": 5, "bunkerCount": 64,
    "difficulty": "easy"|"moderate"|"hard", "difficultyIndex": 0-100,
    "method": "dna-v1", "computedAt": "2026-12-01" }
  ```
  Every DNA number is **derived** from open data and is shown with the derived marker.
- `course_summaries(place_id pk, summary text ≤ 600, aspects jsonb
  ({views,vibe,crowds,pace} each {text ≤ 160, tone:'positive'|'mixed'|'negative'}|null),
  source_counts jsonb ({notes, conditions, photos}), model text, generated_at)`. Public read.
- Inputs are only text users made public: `condition_reports.note` (already public) and
  `place_logs.note` where the new column `place_logs.note_public boolean not null default
  false` is true. Minimum 5 sources per course; below that, no summary row.

### 4.7 Booking channels (partners handle the booking)
- `booking_channels(id uuid pk, place_id, channel text check in ('golfnow','supreme_golf',
  'teeitup','foreup','chronogolf','lightspeed','ezlinks','course_site'), url text,
  source text check in ('detected','manager','partner'), detected_at timestamptz,
  unique(place_id, channel))`. Public read. Managers upsert/delete their own course's rows via
  RPC `set_booking_channel(place uuid, channel text, url text)` / `remove_booking_channel`.
- Clients may append a tee date/time where the partner URL supports it (golf config owns the
  per-channel URL builders and affiliate params; affiliate IDs are public, not secrets).

### 4.8 Search and decide
- `golfer_preferences(user_id pk → profiles, styles text[], difficulty text null,
  price_bands text[], max_drive_min int null 10..240, walkable bool default false, updated_at)`,
  RLS crud-own. Location is never stored; the client passes it per call.
- RPC `rank_courses(lat float8, lng float8, max_drive_min int, styles text[], difficulty text,
  price_bands text[], walkable bool, lim int default 20) returns table(place_id uuid, slug text,
  name text, city text, region text, score real, drive_min_est int, reasons text[],
  is_featured bool)`. Deterministic SQL scoring, no AI. Reason codes (client renders copy):
  `style_match, difficulty_match, price_match, walkable, close, greens_green, greens_brown,
  recent_good_conditions, recent_poor_conditions, highly_rated, aeration_soon,
  on_want_list`. At most **one** featured row is returned, flagged `is_featured=true`, and it is
  never mixed into the organic order — the client renders it in a labelled "Featured" slot.
- Drive time everywhere is an estimate: `minutes = 4 + km_great_circle × 1.25 / 72 × 60`,
  always shown with "≈" and "est.". No routing API.
- Compare (2–3 courses), saved courses and want-to-play reuse existing data (`place_logs`,
  `lists`) plus the tables above. No new tables.
- *Clarified (client/backend, 2026-12-01):* `price_bands` (here and in `golfer_preferences`)
  use `'$','$$','$$$','$$$$'` — the `attrs.greenFeeBand` / `place_price_stats` vocabulary, not
  `price1..4`. "Any" arrives as `max_drive_min = 240`, `difficulty = null`, `styles = '{}'`,
  `price_bands = '{}'`; null/empty means "no filter" (no bonus, no penalty, nothing dropped).
  Out-of-range inputs are clamped (`max_drive_min` 10..240, `lim` 1..50), invalid lat/lng → no rows.
- *Clarified:* `lim` caps the organic rows; the ≤1 featured row is extra, is returned **after**
  all organic rows, may duplicate an organic row, and requires an active unexpired `pro` plan and
  the est. drive radius. Organic scoring never reads subscriptions.
- *Clarified:* `place_logs.note_public` is client-readable and updated on its own
  (`.update({note_public})`) under the existing owner-only policy.

### 4.9 Community rewards
- `reward_events(id uuid pk, user_id, kind text check in ('photo_approved',
  'condition_report','hole_rating'), points int, ref_id uuid, created_at)`. Written only by
  security-definer triggers: photo approved +25, condition report +5 (max 4/day),
  hole rating +1 (max 18/day). RLS select-own. RPC `my_rewards() returns jsonb
  {points, level, nextLevelAt, recent:[…5]}`; levels at 0/50/150/400/1000.
- *Clarified (client/backend, 2026-12-01):* `my_rewards()` returns `{points, level (1-based:
  1 at 0 pts … 5 at 1000), nextLevelAt (null at level 5), recent: [{kind, points, created_at}]}`
  (≤5, newest first). Daily caps are rolling 24 h; each reward is unique per
  `(user_id, kind, ref_id)` (re-rating a hole or re-approving a photo never pays twice).
- *Clarified:* hole rating averages (`hole_rating_stats.avg_rating`, `course_holes().rating.avg`)
  are on the 0–20 scale like `place_logs.rating` (rounded to whole steps, like
  `place_rating_stats`). Clients upsert `hole_ratings {user_id, hole_id, rating, updated_at}` on
  conflict `(user_id, hole_id)` and delete their own row to clear; `updated_at` is server-stamped.

### 4.10 For courses (paid)
- `course_managers(place_id, user_id, role text check in ('owner','staff'), created_at,
  primary key(place_id, user_id))` — service-role write only (ops verifies ownership).
- `course_subscriptions(place_id pk, plan text check in ('tour','pro'), status text check in
  ('active','past_due','canceled'), current_period_end timestamptz, stripe_customer_id text,
  stripe_subscription_id text, updated_at)` — written **only** by the `stripe-webhook` edge
  function. Plan features (`private.course_has_feature(place, feature)`, active status and
  `current_period_end > now()` required):
  `tour` → `drone_tour, embed, analytics`; `pro` → those + `featured, condition_feed`.
- `course_tours(place_id pk, kind text check in ('drone_video','photoreal_3d'),
  manifest_url text, published bool default false, updated_at)` — service write; public read of
  published rows.
- `course_events(place_id, day date, kind text check in ('view','save','booking_click',
  'tour_view','embed_view'), channel text not null default '', count int, primary key(place_id,
  day, kind, channel))`. No user ids. RPC `track_course_event(place uuid, kind text,
  channel text default '')` (authenticated; deduped per user/place/kind/day in
  `private.course_event_seen`). Edge function `track-embed` counts anonymous `embed_view`
  (deduped per hashed IP per day).
- Manager RPCs (all check `private.is_course_manager`): `my_managed_courses()`,
  `course_analytics(place uuid, from_day date, to_day date) returns table(day, kind, channel,
  count)` (needs `analytics`), notices via table RLS, booking channels via §4.7 RPCs.
- *Backend notes (2026-12-01):* migrations are ordered `000001_v2_courses_paid`,
  `000002_v2_holes_views`, `000003_v2_photos_ratings_rewards`, `000004_v2_conditions_summaries`,
  `000005_v2_decide_booking` (the manager/feature helpers are referenced by later policies).
  `my_managed_courses()` returns `table(place_id, slug, name, city, region, role, plan, status,
  current_period_end, features text[])`. `track_course_event` returns `boolean` (counted?) and
  rejects `embed_view`; `booking_click` channels must be a §4.7 channel or `''`. `track-embed`
  calls the service-role-only RPC `track_embed_view(slug text, visitor_hash text) returns boolean`
  (ledger `private.embed_view_seen`). `best_hole_views` also drops photo rows whose photo is no
  longer approved or whose author is blocked either way with the reader (falls back to drone/AI).
  `hole_views` itself is not client-readable. New error codes: `not_manager, feature_required,
  invalid_range, invalid_channel, invalid_url, invalid_hole, invalid_heading, invalid_path,
  not_uploaded, duplicate_photo, too_many_photos, invalid_location, immutable_column,
  body_too_long`.

### 4.11 Server-side hardening (2026-12-02, migrations `20261202*`)
- **Free list limit is enforced by the database.** BEFORE INSERT trigger `lists_free_limit`: an
  owner who is not Pro (`entitlements.tier = 'pro'` and not expired) and already owns ≥ 3 lists
  gets SQLSTATE `P0001`, message exactly **`list_limit`** (hint `upgrade_required`; PostgREST
  HTTP 400). Curated lists (`owner_id is null`) and service-role writes are exempt. Not
  retroactive on downgrade.
- **Trip Planner caps are claimed atomically.** Service-role-only RPC
  `claim_plan_turn(p_user, p_kind, p_since, p_cap, p_trip) returns uuid | null` counts and inserts
  the `plan_turns` receipt under a per-user advisory lock; `null` = at the cap, nothing written.
  plan-trip uses it for every capped turn. The free tier's one refinement is now **per account,
  lifetime** (not per trip). Response vocabulary unchanged: free over cap → `402
  upgrade_required`; Pro → `429 monthly_limit` (plans) / `429 refinement_limit` (refines).
- **Client-written itineraries are re-grounded.** Every non-service INSERT/UPDATE of
  `trip_plans` (owner, member, and `adopt_trip`/`publish_trip` on a user's behalf) rewrites
  `itinerary` via `public.sanitize_itinerary`: only `{summary, days}`; ≤ 14 days of
  `{day, note, seasonNote?, places}`; ≤ 8 stops/day; a stop survives only if `id` is a real
  `places` row, and `slug/name/city/region` are overwritten from it; optional `why` (≤ 280) and
  `nextHopKm` (number, 0–20000); text is stripped of control/markup and capped (note 500,
  seasonNote 500, summary 1000). The client should re-read the row after saving rather than
  trusting what it sent.
- **`published_trips.my_vote boolean`** — whether the caller has voted on that trip.

## 5. Front ends

### 5.1 3D viewer (`packages/viewer`)
three.js, built by esbuild into one self-contained `dist/index.html`. Used three ways: inside
the mobile app (react-native-webview), as the course embed, and by the AI render capture.

- URL: `/viewer/?scene=<scene.json URL>&hole=<n>&mode=<mode>&chrome=0|1&embed=0|1&capture=0|1`,
  `chrome=1` (default) draws the viewer's own hole strip + mode buttons; the mobile app passes
  `chrome=0` and drives the viewer by messages; `capture=1` implies `chrome=0`.
  `mode ∈ tee_ahead | tee_left | tee_right | flyover | overview`.
- Tee views: camera at the back tee, eye height 1.7 m, looking at the first path turn point
  (or the green); left/right yaw ±55°; drag to look around. Flyover: camera follows the hole
  path at ~35 m, ending above and behind the green. Overview: orbit/zoom/rotate the whole course
  with numbered hole lines.
- Messages in (`window.postMessage` / RN `injectJavaScript`):
  `{type:'setView', hole, mode}`. Messages out (`window.ReactNativeWebView?.postMessage`
  else `parent.postMessage`): `{type:'ready', holes:[numbers]}`,
  `{type:'viewChanged', hole, mode}`, `{type:'flyoverDone', hole}`, `{type:'error', message}`.
  Overview-only scenes: `ready` carries `holes: []`, `viewChanged`/`flyoverDone` report `hole: 0`,
  and `setView` resolves to `overview` or `flyover` (the course flyover); tee modes map to overview.
- Overview framing: a course more than 1.15× longer north–south than east–west is viewed from
  the west on landscape screens (long axis across the screen, sun behind the camera).
- `capture=1`: no UI chrome, fixed 1280×800, sets `window.__markerReady = true` once tiles,
  texture and trees are drawn (the render pipeline waits on it).

### 5.2 Mobile app (Expo)
**Navigation (decision 0004).** Three tabs, one per golfer intent:
- **Explore** (`(tabs)/index`): two modes, Discover and Map, behind a compact segmented control.
  The last-used mode is stored on the device (`explore-mode-v1`).
  - Discover is built on-device from the bundled pin directory plus public reads.
  - It is location-aware: a "Near me / {state}" header with a Change picker, stored in
    `discover-area-v1`. The one-shot location is never stored.
  - Each course appears at most once per feed (decision 0005). Feed order: spotlight trip idea →
    near you → find your next round (Where should I play + quick filters) → worth the drive →
    explore by experience (tiles that open the map filtered and centred) → editor's collections →
    trip inspiration.
  - Map is the V1 map: search, filters, preview card. Filters that match no bundled pin are
    hidden.
- **Trips** (`(tabs)/trips`): unchanged planner, trip ideas, community trips, your trips.
- **My Golf** (`(tabs)/my-golf`): passport strip (name, collector rank badge `TOP n%`, Share →
  the shareable map card, `ui/Passport`), then the footprint header (played, to play, states, lists) over
  Played / Want to play / Lists / Stats panes. Replaces the My courses and Lists tabs and takes
  the stats card from Profile.

**Search** (`lib/pins.ts`, `rankPlaces` / `searchAll`) runs offline over the bundled pins and is
shared by Explore (Discover and Map), compare, onboarding, the trip editor and the trip planner.
- **Word matching:** the query is matched word by word, in any order, across course name, town
  and state. Partial words, words inside names and squashed words ("pebblebeach") all count.
- **Location:** a trailing state ("… ca", "… north carolina") and a leading or trailing town
  ("talega san clemente") are read as location. A named town also matches courses within about
  30 km of its centre, and a query that is only a place lists the courses in that town first.
- **Folding and shorthands:** saint/st, mount/mt and fort/ft fold together. The shorthands cc,
  gc, sf, nyc, slc and lv are understood. Generic words (golf, club, course, the, in, near…) are
  optional.
- **Typos:** when the exact pass finds fewer than 8 courses, a typo-tolerant pass runs. Swapped
  neighbouring letters count as one edit.

Profile and settings are a stack screen (`profile`) behind the account button in every tab
header. **Guests browse without signing in**: Explore, course pages, holes, compare,
where-to-play (preferences not saved) and trip ideas all read public data. Anything that writes
the golfer's data calls `useRequireSignIn(why)`, which opens the `sign-in` modal; it closes back
to where the golfer was once a session exists (new accounts go to onboarding). `profile`,
`friends`, `friend/[id]`, `blocked` and `tee-photo` need a session.

**Saving** is one sheet (`ui/SaveSheet`): opening it on an unsaved course puts it in Want to play
(the default collection); the golfer can tick or untick any of their own lists. A played course
shows "Played" instead of the Want-to-play box, because `place_logs` holds one status per
course.

**Course page order** follows the golfer's relationship to the course: upcoming tee time →
played → saved (want to play or in a list) → new. Each state has its own section order (e.g. a
saved course leads with booking; a played one with your rating).

Above those sections, every course page shows the same three blocks (decision 0005):
- the primary actions **Save / Add to trip / Log play**;
- **Explore the course**: derived stats and the primary "Open Course Atlas" button, or a
  plain "not mapped yet" note;
- **Plan your visit**: "Book a tee time" when partner channels exist (it scrolls to the partner
  links), plus directions, website, call and compare.

"About the course" marks each derived fact *estimated* (or *open data*). **Add to trip**
(`ui/AddToTripSheet`) appends the course to a trip's last day or starts a new trip. It is a
plain edit with no AI call.

**Design tokens** (decision 0005):
- page padding 20, section spacing 28;
- card radius 12, control radius 10, chip and sheet radius 16;
- primary buttons 48–50 high;
- screen title 28/700, section heading 20/600 sentence case;
- warm off-white background with borderless cards.

New/changed screens: course page sections (preview hero, DNA, conditions, summary, booking,
holes list); `course/[slug]/holes` (viewer + hole strip + hole facts + rating + photo button);
`compare`; `where-to-play`; tee-photo capture; rewards on profile; map filters for style,
difficulty, price and est. drive time; "make my note public" toggle on the post-round sheet.

**3D availability** (`useSceneInfo` in `lib/viewer.ts`) reads the course's static `scene.json`.
- **When 3D is offered:** the course page offers the 3D view when the database has hole rows OR
  the scene exists.
- **Overview-only scenes** (`holes: []`) open the 3D screen on the whole-course overview. The
  only modes offered are Overview and, when the scene has a `tour`, Course flyover.
- **Scene holes without database rows** still fill the hole strip, without facts or ratings.

The view shown for a hole: golfer photo → drone still → AI render (badge **"AI-rendered"**) →
live 3D. Photos carry "Photo by a golfer".

### 5.3 Course embed + dashboard (worker pages)
- `/embed/{slug}?hole=n` — hole strip + viewer iframe, plus the drone video when
  `tours/{slug}/manifest.json` lists one: `{version:1, slug, video:{url, poster}|null,
  photoreal:{tilesetUrl}|null, publishedAt}`.
- `/manage` — single page (supabase-js) for course managers: analytics, notices, booking
  channels, embed snippet.

## 6. Pipelines (`tooling/etl`, `tooling/render`)

`pnpm --filter @marker/etl etl <command>`; every command accepts `--slug <slug>` (repeatable)
to run on specific courses and `--course <osm way/relation id>` to bootstrap one course without
the full nationwide `places.json`.

| Command | Writes |
|---|---|
| `holes-v2` | `data/holes/{slug}.json` (hole lines, tees, greens, par, handicap, lengths, elevations) |
| `dna` | `attrs.dna` in places.json |
| `scene` | `data/scenes/{slug}/{scene.json,terrain.png,aerial.jpg}` |
| `greenness` | `data/greenness/{slug}.json` |
| `booking-detect` | `data/booking/{slug}.json` |
| `summarize` | course_summaries (Claude Batch; needs DB read) |
| `load-v2` | upserts holes/hole_tees/tee_sets/course_greenness/booking_channels; pushes scenes to R2 |

`tooling/render`: headless capture of viewer views → provider img2img → `views/{slug}/…` →
`hole_views` rows. `--max-images` budget cap, `--provider none|replicate`.

## 6.1 Pin tags (pins.json) for the new map filters

`etl pins` emits these tags (the golf config's `pinFilters` use the same keys):
- **Setting** (facts from geometry, decision 0005): `near-coast` (within 3 km of an OSM
  coastline), `arid` (desert climate), `wooded`, `open`.
- **Style**: `parkland`, `links`, `desert`, `coastal`, `mountain`, taken only from
  `attrs.dna.style`.
- **Difficulty**: `easy`, `moderate`, `hard` from `attrs.dna.difficulty`.
- **Price**: `price1`..`price4` from `attrs.greenFeeBand` (`$`..`$$$$`).

Drive time is filtered on-device from the user's location (estimate formula in §4.8), not a tag.

Pins built before DNA carry the V1 setting keys (`coastal`, `desert`, `mountain`). The app
translates them on load (`apps/mobile/src/lib/pins.ts`) until pins.json is regenerated. Filters
with zero matching pins are hidden.

## 7. Secrets / env (never in the app bundle)

Server/ETL: `SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY`, `REPLICATE_API_TOKEN`,
`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `R2_*`, `ADMIN_USER_IDS`, `EMBED_HASH_SALT`.
App (public): `EXPO_PUBLIC_TILE_BASE` (worker origin), `EXPO_PUBLIC_GOLFNOW_AFFILIATE_ID`,
`EXPO_PUBLIC_NWS_USER_AGENT`.
