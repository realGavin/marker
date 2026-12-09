# User-flow audit — 2026-12-01

Three read-only audits (account and guest flows; Explore and course pages; Trips), each finding checked
against the code before fixing. `pnpm verify` passes: typecheck clean, 53 database tests (was 38).
Nothing here has run on a device yet.

## Fixed — server (needs deploying; see "Deploy order")

| Loophole | Fix |
|---|---|
| A free account got one AI refinement **per trip**, so hand-made or adopted trips meant unlimited model calls | Free refines are counted over the account's whole history from the `plan_turns` ledger (lifetime cap 1) |
| Plan/refine caps were checked, then claimed seconds later; parallel requests all passed | `claim_plan_turn()` (migration `20261202000001`) locks per user, counts and writes the receipt in one transaction; every capped claim in `plan-trip` uses it |
| The 3-list free limit existed only in the app | Insert trigger on `lists` (`20261202000002`): 4th list for a non-Pro owner fails with `list_limit`; curated lists, Pro and service role exempt |
| Trip itineraries were never validated, then spread to others via publish / "Make it my trip" | `sanitize_itinerary()` trigger (`20261202000003`): stops must be real courses (name/slug/city/region rewritten from the row), text cleaned and capped, ≤14 days, ≤8 stops/day; covers member edits, `adopt_trip`, `publish_trip`; already-published trips cleaned once |
| Community vote button always started "not voted", so a second tap removed a real vote | `published_trips.my_vote` (`20261202000004`), wired into the card, with rollback on error |

## Fixed — app

**Account and guest**
- Pro carried over after sign-out / account switch → RevenueCat configured once, `logIn`/`logOut` per account, Pro reset immediately on sign-out.
- A failed profile load let new accounts skip onboarding (and printed part of the email on the share card) → retry screen; no email fallback anywhere.
- Onboarding: Back, Sign out and Skip (home state); "handle taken" only for a real unique-violation.
- New accounts lost the course they were on → returned there after onboarding.
- No way to add a first friend → Friends row always shown ("Add friends").
- Profile could never be edited → name and handle editable.
- Account deletion: busy state, App Store subscription warning, RevenueCat logged out.
- Paywall: only real Pro features listed (removed "stats by year", "offline maps"); saving computed from store prices; "You're Pro" state; Restore reports the actual result.
- Blocking left the person in Friends → all social views refreshed.
- List for a deleted/private id said "This list is empty" → "List not found" / retry; "New list" waits for lists to load; server `list_limit` opens the paywall.
- Tee-time reminders kept firing after sign-out → cancelled on sign-out. Tee-photo banner cleared on sign-out.
- Played / Want to play empty states → "Explore courses" button.

**Explore and course pages**
- Course page and 3D screen for a bad slug or a map pin with no course row → spun forever or said "check your connection" → proper not-found / retry screens (`ui/StatusScreen`) with a way back; deep links open with the tabs underneath.
- Map card buttons disabled with no reason → explained.
- Save sheet re-added list-only courses to Want to play, and could overwrite a Played log from stale cache → auto-save only when the course is saved nowhere, after a fresh read.
- Location denied/unavailable was silent (Discover "Near me", map Near me / drive / radius, Where should I play) → messages, Open Settings, fallback to home state.
- Picking a course in map search only flew there → opens its card, zoomed past clustering; "no matches" message.
- Trip ideas in Discover opened the top of Trips → opens and scrolls to that idea.
- Log play didn't refresh the TOP n% badge or course ratings → refreshed.
- Compare de-duplicates repeated courses.

**Trips**
- "Build my trip" went dead after a guest signed in → fixed.
- Hitting the free plan / refine limit only flashed the paywall → explains why.
- Publish/Unpublish read from the top-50 feed → read from the trip itself.
- No way to leave a shared trip or reset its code → Leave (members), Reset code (owners).
- Joining by code: no feedback, wrong "6-letter" copy, all errors read "check the code" → success message, correct copy, mapped errors, "already on it" for your own trip.
- Editor couldn't reorder or move stops; hand edits left stale AI summary and "N km apart" → up/down (crosses days), stale text dropped; 8-stops-a-day limit respected (also in Add to trip).
- Deleting the trip just planned left its result card (refine then failed) → cleared. Delete errors shown.
- Add to trip: AI trips named by region, not "Untitled"; double tap can't create two trips.
- Copy: "Weighing the drive times…", "California splurge" (implied price) and "on your map now" corrected.

## Needs a product decision

1. **Guests and community trips.** The V2 contract says guests can browse community trips, but the database blocks signed-out reads (`published_trips` is authenticated-only, because block filtering keys off the user). Either add a guest-safe read or change the contract.
2. **Free AI trial vs "subscriber-gated".** CLAUDE.md says the Trip Planner is subscriber-gated; the code gives free accounts 1 plan + 1 refinement for life. A season "decline" also uses up that free plan.

## Not fixed yet (lower priority)

- Trip reminders reconcile only while the Trips tab is mounted (sign-out cancel is fixed).
- No stop preview before "Make it my trip" on community trips; no member list for trip owners.
- Friend lists show "No friends yet" on a network error.
- Sign-in replays the intro carousel each time; password reset closes the sheet before the new password is saved.
- Map card bookmark ignores list membership; Where should I play's bookmark bypasses the Save sheet.
- Removing a tee time has no confirm; star-rating accessibility label mixes /5 and /10.
- Experience tile counts cover nearby courses while the map filter is nationwide.
- The sanitiser turns line breaks in day notes into spaces.

## Deploy order

1. Apply migrations `20261202000001`–`20261202000004`.
2. Then deploy the `plan-trip` edge function. Deploying the function first makes every plan/refine return 503 (`claim_plan_turn` missing).
3. Then ship the app (it reads `published_at` and `my_vote`).
