# Marker Golf — project constitution

A golf app: see the course before you book. Map every US course, preview every hole in 3D, check the course's character and current conditions, decide where to play, log rounds and bucket lists, and plan golf trips with a grounded AI planner. Original design: `docs/architecture.md`. **V2 contract: `docs/v2/architecture.md`.** Decisions log: `docs/decisions/` (V2 repositioning: `0003`).

## Constraints
1. **Golf-first**: Marker is a golf product, not a niche-agnostic engine. Golf vocabulary is welcome everywhere. `packages/skins/golf` remains the golf config module (theme, labels, attribute schema, seeds, booking channel catalogue); new logic may live in the app.
2. **Flat infra cost**: no metered map/places/geocoding/routing APIs. Basemap = self-hosted PMTiles on Cloudflare R2; course pins = static JSON + on-device clustering; 3D scenes, renders and photos are static files on R2 behind the tile worker. Drive times are labelled estimates, never a routing API.
3. **AI cost bounded by the catalogue, not by users**: descriptions, embeddings, hole renders and review summaries are per-course batch jobs with budget caps. The ONLY live per-user AI is the Trip Planner (subscriber-gated, fair-use capped, grounded: DB candidates → model picks by ID → server validates → client renders DB rows). No price claims unless a stored green-fee band exists. AI imagery is always labelled "AI-rendered".
4. **Strict isolation**: every user table has RLS; consumer entitlements written only by the RevenueCat webhook, course subscriptions only by the Stripe webhook; secrets only in server-side env (never in the app bundle, never in chat).
5. **Honest data**: facts come from sources; derived numbers (DNA metrics, estimated lengths, drive times, greenness) are marked derived. Featured (paid) courses are always labelled and never reordered into organic results.
6. **Lane**: hole-by-hole data from open sources is in scope. Tee-time booking is handled by partners: we link out (GolfNow, Supreme Golf, course sites) and never take a booking or a payment. No rangefinder: GPS is used only to prompt a tee photo, never to show distances. No licensed scorecards.

## Layout
- `apps/mobile` — Expo (SDK 57) + expo-router app. Dev build required (MapLibre native module) — Expo Go won't work.
- `packages/core` — shared domain types (+ the legacy config contract the golf module implements).
- `packages/skins/golf` — golf config module (config/data, URL builders).
- `packages/viewer` — three.js 3D course viewer (tee view, flyover, overview), built to one HTML file.
- `tooling/etl` — course data pipeline (OSM/Overture/USGS/Sentinel → Postgres + R2).
- `tooling/render` — batch AI hole renders.
- `supabase/` — SQL migrations (RLS policies live with the tables), edge functions, tests.
- `infra/tile-worker` — Cloudflare worker: tiles, photos, scenes, viewer, course embed, course dashboard.

## Commands
- `pnpm install` (root) — hoisted node-linker (see .npmrc), required for Metro.
- `pnpm verify` — typecheck all packages + database tests. Run before considering any task done.
- `cd apps/mobile && pnpm start` — Metro; `pnpm ios` — build+run simulator (needs full Xcode).

## Build gotchas (learned)
- Repo home is `/Users/gavinzeng/Projects/marker`. It must stay OUT of iCloud-synced folders (Desktop/Documents): iCloud stamps FinderInfo on build outputs mid-build → codesign fails with "resource fork/detritus" errors. (Moved off Desktop 2026-07-25 for this reason.)
- Expo's `run:ios` demands a signing certificate even for simulator builds (Sign-in-with-Apple capability); use `xcodebuild ... CODE_SIGNING_ALLOWED=NO` + `simctl install/launch` instead.
- Deleting `ios/build` also deletes ReactCodegen outputs; re-run `pod install` after purging it.
- `pod install` / `expo run:ios` deadlock inside the Claude Code shell sandbox (CocoaPods' Node helper subprocess gets blocked; ruby hangs on a pipe read at "Installing CocoaPods"). Run iOS native build commands with the sandbox disabled.
- `pod install` crashes with `Encoding::CompatibilityError` when the shell has no UTF-8 locale: always run it with `LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8`. And never chain `pod install 2>&1 | tail && xcodebuild` — the pipe eats pod's exit code, so a failed install "succeeds" into a stale build.
- After JS edits, a plain app relaunch often serves a stale Metro bundle; restart Metro with `expo start --clear` before demoing changes.
- Homebrew pnpm requires Node 22+; this machine uses Node 20 + corepack-pinned pnpm 10 (`packageManager` field).
- Always run `expo`/`pod` non-interactively in background shells (`CI=1`), and `cd` explicitly in every background command — background shells start fresh.

## Conventions
- TypeScript strict; zod at all data boundaries.
- Existing applied tables keep their generic names (`places` = courses, `place_logs` = played/want, `visit_times` = tee-time reminders); new tables use golf names (`holes`, `course_*`). Never rename an applied table.
- Demo the definition-of-done to Gavin at each milestone boundary before advancing.

## Workflow with Gavin
Plain English, explain jargon on first use, give exact runnable commands in ```bash blocks, never ask him to paste secrets into chat (point to .env files instead).
