# 0003 — Golf-first: retire the engine/skin split; ship hole-by-hole previews (V2)

Status: accepted — 2026-12-01. Contract: [`docs/v2/architecture.md`](../v2/architecture.md).

## Context

V1 was built as a niche-agnostic "place engine" with golf as skin #1, and the constitution kept
the product deliberately narrow: no hole-by-hole data, no tee-time booking, no GPS features.

V2's thesis is different: **see the course before you book.** Every hole previewed from the tee
in 3D, a full-course model, a course profile ("DNA"), current conditions, a ranked answer to
"where should I play?", and a hand-off to booking partners. Every one of those features is
golf-specific, and several are hole-specific. Carrying a niche-neutral vocabulary through
holes, tees, greens and booking partners would cost real engineering time for a second niche
that is no longer planned.

## Decision

1. **Marker is a golf app.** The engine-purity lint is deleted and golf vocabulary is allowed
   everywhere. `packages/skins/golf` stays as the golf config module, so V1 code keeps working
   unchanged. Applied tables keep their generic names (`places`, `place_logs`, `visit_times`);
   new tables use golf names. No mass rename: it would be churn with no user value, and it would
   be risky without on-device testing.
2. **Hole-by-hole data is in scope** when it comes from open sources (OpenStreetMap hole lines,
   tees, greens and par tags; USGS terrain and imagery). Licensed scorecards stay out.
3. **Booking is handled by partners.** We show which booking channels a course uses and link out
   (GolfNow, Supreme Golf, the course's own system or site). We never take a booking or a payment
   for a tee time. Partner affiliate IDs are public parameters, not secrets.
4. **GPS is used only to prompt a tee photo.** It is foreground-only and opt-in, and it never shows
   a distance. Marker is still not a rangefinder.
5. **AI spend is bounded by the catalogue, not by users.** Hole renders and review summaries are
   per-course batch jobs with budget caps, alongside the existing descriptions and embeddings.
   The Trip Planner is still the only live per-user AI. AI imagery is always labelled
   "AI-rendered", and real golfer photos replace it when they exist.
6. **Courses become customers.** A Stripe-backed course subscription (drone tour, embeddable tour,
   analytics, featured placement, condition feed) mirrors the RevenueCat pattern: only the
   webhook writes subscription state. Featured placement is always labelled and is never mixed
   into organic ranking.

## Consequences

- UGC photos arrive in V2, so moderation is real work: every photo is pending until an admin
  approves it, and reporting and blocking reuse the community machinery. Expect this to be the
  main recurring ops cost. Revisit automated pre-screening once volume justifies it.
- The flat-cost rule still holds. Scenes, renders and photos are static R2 files behind the
  worker, weather comes from the free NWS API on-device, greenness comes from public Sentinel-2
  data in a batch job, and drive times are labelled estimates rather than routing-API calls.
- Hole coverage follows OSM mapping quality. Courses without mapped holes get the course-level
  profile and conditions, but no tee views until they are mapped or a course uploads a drone tour.
- A second niche would now mean a fork, not a skin. We accept that.
