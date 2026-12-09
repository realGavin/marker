# 0004 — Navigation by golfer intent: Explore, Trips, My Golf (V2 step one)

Status: accepted — 2026-12-01. Contract: [`docs/v2/architecture.md` §5.2](../v2/architecture.md).

## Context

By the end of V2's feature work the app had most of what it needed, but it was laid out around
what the software could do: five tabs (Map, Lists, Trips, My courses, Profile), a sign-in wall
before anything was visible, two different ways to save a course (the Want-to-play bookmark and
"Add to a list"), and one fixed course page for every golfer. An outside product review scored
the concept high and the information architecture low, for that reason.

## Decision

1. **Three tabs, one per intent.** Explore (discover and research), Trips (plan and travel), My
   Golf (collect and remember). My courses and Lists merge into My Golf, which also takes the
   personal stats. Profile and settings move behind an account button in the header.
2. **Explore has two equal modes,** Discover and Map, and remembers the last one. Discover is
   built only from data we can stand behind: derived style tags, golfer ratings, editor's lists,
   stored green-fee bands. No invented "ocean view" claims, no prices, no third-party photos.
3. **Guests can browse.** Course data is already public-read; only actions that write the
   golfer's own data ask them to sign in, and the sign-in sheet returns them to where they were.
4. **One Save sheet.** Want to play is the default collection; lists are checkboxes in the same
   sheet.
5. **The course page reorders by relationship:** new, saved, upcoming round, played.

## Not in this step (needs a schema change or a product call)

- A `rounds` table, so playing a course doesn't take it off Want to play and repeat plays are
  counted. `place_logs` stays one row per golfer per course until then.
- Turning "How did it go?" after a trip into round logging (depends on `rounds`).
- One-tap trip refinements (budget, less driving) and simple edits that don't use the monthly AI
  allowance.
- A flat "atlas" map of each hole and a photo-coverage strip per course.
- Pricing: free accounts still get 3 lists. The review argues lists shouldn't be a paid feature;
  that is Gavin's call.

## Out of scope (constitution)

Distance and landing-zone measurement or club-based strategy (no rangefinder), a copied
"Scorecard" tab (no licensed scorecards), and price filters other than stored green-fee bands.
