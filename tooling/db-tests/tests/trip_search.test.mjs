import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";

const mobile = new URL("../../../apps/mobile/", import.meta.url);
const search = new URL("src/lib/trip-search.ts", mobile);
const recommendations = new URL("src/lib/trip-recommendations.ts", mobile);
const discovery = new URL("src/lib/course-discovery.ts", mobile);
const pins = new URL("src/lib/pins.ts", mobile);
const experienceModule = new URL("src/lib/course-experiences.ts", mobile);
const experienceAsset = new URL("assets/data/course-experience-matches.json", mobile);
const catalogue = new URL("assets/data/pins.json", mobile);
const access = new URL("../../../supabase/functions/_shared/trip-course-access.ts", import.meta.url);
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if ([search.href, recommendations.href, discovery.href].includes(context.parentURL) && specifier === "./pins") {
      return { url: pins.href, shortCircuit: true };
    }
    if ([pins.href, discovery.href].includes(context.parentURL) && specifier === "./course-experiences") {
      return { url: experienceModule.href, shortCircuit: true };
    }
    if ([recommendations.href, discovery.href, pins.href].includes(context.parentURL) && ["./course-history", "./editorial-guides"].includes(specifier)) {
      return { url: new URL(`src/lib/${specifier.slice(2)}.ts`, mobile).href, shortCircuit: true };
    }
    if ([recommendations.href, discovery.href].includes(context.parentURL) && specifier === "./trip-search") {
      return { url: search.href, shortCircuit: true };
    }
    if ([search.href, recommendations.href, discovery.href].includes(context.parentURL) && specifier.endsWith("/trip-course-access")) {
      return { url: access.href, shortCircuit: true };
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === catalogue.href || url === experienceAsset.href) {
      return { format: "module", source: `export default ${readFileSync(new URL(url), "utf8")}`, shortCircuit: true };
    }
    return next(url, context);
  },
});
const { searchTripStarts, tripCourseAccessLabel, tripDestinationLabel, tripDestinationValue } = await import(search.href);
const { recommendTripCourses, tripCourseFacts } = await import(recommendations.href);
const { discoverCourses, courseDiscoveryAccess, discoveryDistanceLabel } = await import(discovery.href);
const { pins: coursePins, rankPlaces } = await import(pins.href);
const { matchesCourseExperience, courseExperienceReview, courseExperienceProfile, courseCoastalLabel, coastalDiscoveryPriority } = await import(experienceModule.href);
const { landscapeMatches, hasShoreHoleEvidence } = await import("../../../tooling/etl/src/experience/rules.ts");
hooks.deregister();

const searchFor = (query) => searchTripStarts(query, [
  "pebble-beach-golf-course-ca", "bandon-dunes-golf-resort-or",
]);

test("state names and postal codes only show courses in that state", () => {
  for (const [query, code, name] of [
    ["Oregon", "OR", "Oregon"],
    [" or ", "OR", "Oregon"],
    ["SC", "SC", "South Carolina"],
    ["north carolina", "NC", "North Carolina"],
    ["District of Columbia", "DC", "District of Columbia"],
  ]) {
    const result = searchFor(query);
    assert.deepEqual(result.destinations.map(tripDestinationValue), [code], query);
    assert.equal(result.courseHeading, `Courses in ${name}`, query);
    assert.ok(result.courses.length > 0 && result.courses.every((course) => course.region === code), query);
  }
});

test("exact and qualified cities show the correct location context", () => {
  for (const [query, city] of [
    ["Monterey", "Monterey, CA"],
    ["Monterey California", "Monterey, CA"],
    ["Scottsdale, AZ", "Scottsdale, AZ"],
    ["Portland, ME", "Portland, ME"],
    ["Portland Maine", "Portland, ME"],
    ["Springfield, IL", "Springfield, IL"],
    ["Springfield Missouri", "Springfield, MO"],
    ["St. George, UT", "St. George, UT"],
    ["  BANDON  ", "Bandon, OR"],
  ]) {
    const result = searchFor(query);
    assert.equal(tripDestinationValue(result.destinations[0]), city, query);
    assert.equal(result.courseHeading, `Courses near ${city}`, query);
    assert.ok(result.courses.length > 0, query);
  }
  assert.ok(!searchFor("Monterey California").courses.some((course) => course.city === "Palm Desert"));
  assert.equal(searchFor("Monterey").courses[0].slug, "poppy-hills-golf-course-ca");
  assert.ok(searchFor("Monterey").courses.some((course) => course.slug === "pebble-beach-golf-course-ca"));
});

test("same-name cities and city/state name collisions keep distinct choices", () => {
  const portland = searchFor("Portland").destinations.map(tripDestinationValue);
  assert.ok(portland.includes("Portland, OR"));
  assert.ok(portland.includes("Portland, ME"));
  const springfield = searchFor("Springfield").destinations.map(tripDestinationValue);
  assert.ok(springfield.includes("Springfield, IL"));
  assert.ok(springfield.includes("Springfield, MO"));
  assert.deepEqual(searchFor("New York").destinations.map(tripDestinationValue), ["New York, NY", "NY"]);
});

test("course names, typos and unavailable destinations keep their separate paths", () => {
  for (const [query, slug] of [
    ["Poppy Hills", "poppy-hills-golf-course-ca"],
    ["Torrey Pines", "torrey-pines-north-course-ca"],
    ["Pebel Beech", "pebble-beach-golf-course-ca"],
  ]) {
    assert.ok(searchFor(query).courses.some((course) => course.slug === slug), query);
  }
  assert.equal(tripDestinationLabel(searchFor("Myrtle Bech").destinations[0]), "Myrtle Beach, SC");
  for (const query of ["", "zzqxxxx", "Toronto, ON", "St Andrews, Scotland"]) {
    const result = searchFor(query);
    assert.deepEqual(result.destinations, [], query);
    assert.deepEqual(result.courses, [], query);
  }
});

test("reviewed destinations surface visitor courses and preserve access caveats", () => {
  for (const [query, slugs] of [
    ["Portland, ME", ["riverside-golf-course-me", "south-portland-municipal-golf-course-me"]],
    ["Portland, OR", ["heron-lakes-great-blue-or", "heron-lakes-greenback-or"]],
    ["Scottsdale", ["tpc-scottsdale-stadium-course-az", "grayhawk-golf-club-talon-course-az"]],
    ["Bandon", ["bandon-dunes-golf-resort-or", "pacific-dunes-or"]],
    ["Myrtle Beach", ["tpc-of-myrtle-beach-sc"]],
  ]) {
    const courses = searchFor(query).courses.slice(0, 6).map((course) => course.slug);
    for (const slug of slugs) assert.ok(courses.includes(slug), `${query}: ${slug}`);
  }
  const maine = searchFor("Portland, ME").courses.map((course) => course.slug);
  for (const slug of [
    "portland-country-club-me",
    "the-woodlands-club-me",
    "purpoodock-golf-club-me",
    "prouts-neck-country-club-me",
    "gorham-country-club-me",
  ]) {
    assert.ok(!maine.includes(slug), slug);
  }
  const club = searchFor("Portland Country Club Maine").courses.find((course) => course.slug === "portland-country-club-me");
  assert.ok(club);
  assert.equal(tripCourseAccessLabel(club), "Private club");
  const pebble = searchFor("Monterey").courses.find((course) => course.slug === "pebble-beach-golf-course-ca");
  assert.match(tripCourseAccessLabel(pebble), /resort-stay rules/);
});

test("a golf trip omits closed courses and non-golf attractions while keeping legitimate short courses", () => {
  const myrtle = searchFor("Myrtle Beach").courses;
  assert.ok(!myrtle.some((course) => course.name.includes("Mount Atlanticus")));
  assert.ok(!myrtle.some((course) => course.slug === "river-oaks-golf-plantation-sc"));
  assert.ok(!searchFor("River Oaks Golf Plantation").courses.some(
    (course) => course.slug === "river-oaks-golf-plantation-sc",
  ));
  assert.ok(myrtle.some((course) => course.name.includes("Aero Club")));
  assert.ok(!searchFor("Mount Atlanticus Miniature Golf").courses.some((course) => course.name.includes("Mount Atlanticus")));
  assert.ok(!searchFor("Pleasant Hill Disc Golf").courses.some(
    (course) => course.name.includes("Disc Golf"),
  ));
});

test("recommendations identify their reasons and use exact geographic scope", () => {
  const { heading, suggestions } = recommendTripCourses("Monterey, CA", "2026-12-02");
  assert.equal(heading, "Courses near Monterey");
  assert.equal(suggestions[0].pin.slug, "pebble-beach-golf-course-ca");
  assert.match(suggestions[0].rank.label, /No. 15 · GOLF World Top 100/);
  assert.match(suggestions[0].rank.url, /^https:\/\/golf.com\//);
  assert.match(suggestions[0].access.label, /one day ahead/);
  assert.match(suggestions.find(({ pin }) => pin.slug === "poppy-hills-golf-course-ca").reason, /Del Monte Forest/);
  assert.ok(!suggestions.some(({ pin }) => pin.slug === "the-links-at-spanish-bay-ca"));

  const portland = recommendTripCourses("Portland, ME").suggestions;
  assert.ok(portland.some(({ pin }) => pin.slug === "riverside-golf-course-me"));
  assert.ok(portland.every(({ pin, reason, rank }) => pin.region === "ME" && reason && !rank));
  assert.ok(!portland.some(({ pin }) => pin.slug === "portland-country-club-me"));
  assert.equal(recommendTripCourses("Toronto, ON").suggestions.length, 0);
});

test("Phoenix recommendations exclude practice venues and private clubs and identify the executive course", () => {
  const { suggestions } = recommendTripCourses("Phoenix, AZ");
  const slugs = suggestions.map(({ pin }) => pin.slug);
  assert.ok(!slugs.includes("par-lab-golf-az"));
  assert.ok(!slugs.includes("phoenix-country-club-az"));
  assert.ok(!searchFor("Par Lab Golf").courses.some((course) => course.slug === "par-lab-golf-az"));
  const executive = suggestions.find(({ pin }) => pin.slug === "encanto-9-hole-executive-golf-course-az");
  assert.ok(executive);
  assert.equal(tripCourseFacts(executive.pin), "Phoenix, AZ · 9 holes · Public course");
  assert.match(executive.source.url, /^https:\/\/www\.phoenix\.gov\//);
});

test("course facts use verified access when directory tags omit it", () => {
  const chambersBay = coursePins.find(({ slug }) => slug === "chambers-bay-golf-course-wa");
  const whistlingStraits = coursePins.find(({ slug }) => slug === "whistling-straits-wi");
  assert.match(tripCourseFacts(chambersBay), /Public course$/);
  assert.match(tripCourseFacts(whistlingStraits), /Resort access$/);
});

test("discovery starts with curated nationwide courses and keeps experiences nationwide", () => {
  const bandon = "bandon-dunes-golf-resort-or";
  const kiawah = "kiawah-island-golf-resort-the-ocean-course-sc";
  const result = discoverCourses(undefined, {});
  assert.deepEqual(result.recommended.slice(0, 2).map(({ pin }) => pin.slug), [bandon, kiawah]);
  assert.deepEqual(result.more, []);
  for (const experience of ["near-coast", "arid", "wooded", "mountain", "links", "open"]) {
    const category = discoverCourses(undefined, { experience });
    assert.ok(category.recommended.length > 0, experience);
    const courses = [...category.recommended.map(({ pin }) => pin), ...category.more];
    assert.ok(new Set(courses.map(({ region }) => region)).size > 2, experience);
    assert.ok(courses.every((pin) => matchesCourseExperience(pin.slug, experience)), experience);
  }
  const southCarolina = searchTripStarts("South Carolina", []).destinations[0];
  const coast = discoverCourses(southCarolina, { experience: "near-coast" });
  assert.equal(coast.recommended[0].pin.slug, kiawah);
  assert.ok(coast.more.every(({ region }) => region === "SC"));
  const publicCoast = discoverCourses(southCarolina, { experience: "near-coast", access: "public" });
  assert.ok(!publicCoast.recommended.some(({ pin }) => pin.slug === kiawah));
});

test("experience browsing uses landscape evidence and course-specific Links reviews", () => {
  const mountains = discoverCourses(undefined, { experience: "mountain" });
  assert.ok(mountains.more.length > 100);
  assert.ok(mountains.more.some(({ slug }) => slug === "tahoe-donner-golf-course-ca"));
  assert.ok(!mountains.more.some(({ slug }) => slug === "lost-canyons-golf-course-ca"));
  assert.ok(mountains.recommended.some(({ pin }) => pin.slug === "big-sky-golf-course-mt"));
  assert.equal(courseExperienceReview("arcadia-bluffs-golf-club-mi")?.linksStyle, "Links-style");
  assert.ok(matchesCourseExperience("royal-new-kent-golf-club-va", "links"));
  assert.ok(matchesCourseExperience("sand-valley-golf-resort-wi", "links"));
  assert.ok(!matchesCourseExperience("arcadia-bluffs-golf-club-mi", "near-coast"));
  for (const { slug } of coursePins) {
    if (matchesCourseExperience(slug, "links")) assert.ok(courseExperienceReview(slug)?.linksStyle);
  }
  const noncoastal = coursePins.find(({ tags, slug }) => tags.includes("near-coast") && !matchesCourseExperience(slug, "near-coast"));
  assert.ok(noncoastal, "the older 3 km pin tag cannot qualify a course for Coastal");
});

test("landscape thresholds use routed distance, terrain evidence and observed hole coverage", () => {
  const open = { trees: 0.15, desertGround: 0.3, openGround: 0.6 };
  const wooded = { trees: 0.4, desertGround: 0, openGround: 0.6 };
  const holes = [
    { lengthM: 200, coast: 1, land: open },
    { lengthM: 400, coast: 0, land: open },
    { lengthM: 400, coast: 0, land: wooded },
  ];
  assert.deepEqual(landscapeMatches({ holes, desertRegion: true, mountainReliefM: 200 }),
    ["mountain", "near-coast", "open", "arid"]);
  assert.deepEqual(landscapeMatches({ holes, desertRegion: false, mountainReliefM: 199.9 }), ["near-coast", "open"]);
  assert.deepEqual(landscapeMatches({
    holes: [{ lengthM: 100, coast: 1 }, { lengthM: 900, coast: 0, land: wooded }],
    desertRegion: true,
  }), ["wooded"]);
  assert.deepEqual(landscapeMatches({
    holes: [{ lengthM: 100, coast: 0, land: open }, { lengthM: 100, coast: 0 }],
    desertRegion: false,
  }), []);
});

test("Irvine Coastal includes shoreline, ocean-view and nearby courses in distance order", () => {
  const irvine = searchTripStarts("Irvine, CA", []).destinations[0];
  const expected = [
    ["pelican-hill-golf-club-ca", "5 mi", "Shoreline course"],
    ["the-ranch-at-laguna-beachgolf-course-ca", "10 mi", "Near the coast"],
    ["monarch-beach-golf-links-ca", "13 mi", "Shoreline course"],
    ["shorecliffs-golf-club-ca", "17 mi", "Ocean views"],
    ["san-clemente-municipal-golf-course-ca", "21 mi", "Ocean views"],
    ["trump-national-golf-club-los-angeles-ca", "32 mi", "Shoreline course"],
  ];
  const filtered = discoverCourses(irvine, { experience: "near-coast", access: "public" }).more;
  assert.deepEqual(filtered.map((pin) => [pin.slug, discoveryDistanceLabel(irvine, pin), courseCoastalLabel(pin.slug)]), expected);
  assert.ok(filtered.every((pin) => ["public", "municipal"].includes(courseDiscoveryAccess(pin).value)));
  assert.deepEqual(discoverCourses(irvine, { experience: "near-coast" }).more.map(({ slug }) => slug), expected.map(([slug]) => slug));
  assert.ok(!filtered.some(({ slug }) => slug === "the-links-at-terranea-ca"), "outside Irvine's local radius");
  assert.ok(matchesCourseExperience("the-links-at-terranea-ca", "near-coast"));
  assert.ok(!matchesCourseExperience("newport-beach-golf-course-ca", "near-coast"));
  assert.ok(!matchesCourseExperience("strawberry-farms-golf-club-ca", "near-coast"));
});

test("substantial shoreline play can qualify with incomplete routing evidence", () => {
  assert.ok(hasShoreHoleEvidence([{ coast: 0.8, lengthM: 200 }, { coast: 0.6, lengthM: 150 }]));
  assert.ok(!hasShoreHoleEvidence([{ coast: 1, lengthM: 350 }]));
  assert.ok(!hasShoreHoleEvidence([{ coast: 1, lengthM: 150 }, { coast: 0.4, lengthM: 400 }]));
  assert.ok(!hasShoreHoleEvidence([{ coast: 0.5, lengthM: 249 }, { coast: 0.5, lengthM: 250 }]));
});

test("each classified course has one primary type and still appears in every matching category", () => {
  const bandon = "bandon-dunes-golf-resort-or";
  const pelican = "pelican-hill-golf-club-ca";
  const troon = "troon-north-golf-club-az";
  assert.deepEqual(courseExperienceProfile(bandon), { primary: "links", secondary: ["near-coast", "open"] });
  assert.equal(courseExperienceProfile(pelican).primary, "near-coast");
  assert.ok(courseExperienceProfile(pelican).secondary.includes("wooded"));
  assert.equal(courseExperienceProfile(troon).primary, "arid");
  for (const experience of ["links", "near-coast", "open"]) {
    const result = discoverCourses(undefined, { experience });
    assert.ok([...result.recommended.map(({ pin }) => pin), ...result.more].some(({ slug }) => slug === bandon));
  }
  const classified = ["near-coast", "arid", "wooded", "mountain", "links", "open"];
  for (const { slug } of coursePins) {
    const { primary, secondary } = courseExperienceProfile(slug);
    const matched = classified.filter((tag) => matchesCourseExperience(slug, tag));
    assert.deepEqual([primary, ...secondary].filter(Boolean).sort(), matched.sort(), slug);
  }
});

test("independent course references identify losses at the directory and classification stages", () => {
  const references = [
    ["monarch-beach-golf-links-ca", "near-coast", "https://www.monarchbeachgolf.com/"],
    ["pelican-hill-golf-club-ca", "near-coast", "https://www.pelicanhillgolfclub.com/courses"],
    ["torrey-pines-north-course-ca", "near-coast", "https://docs.sandiego.gov/reportstocouncil/attachments/2006/06-079att.3.pdf#page=67"],
    ["torrey-pines-south-course-ca", "near-coast", "https://www.sandiego.gov/torrey-pines"],
    ["troon-north-golf-club-az", "arid", "https://www.troonnorthgolf.com/"],
    ["grayhawk-golf-club-talon-course-az", "arid", "https://grayhawkgolf.com/golf-overview/talon-course/"],
    ["pacific-dunes-or", "links", "https://bandondunesgolf.com/golf/golf-courses/pacific-dunes-golf-course/"],
    ["keystone-ranch-course-co", "mountain", "https://www.keystoneresort.com/travel-guide/golf-courses-near-keystone-co.aspx"],
  ];
  for (const [slug, experience, source] of references) {
    assert.ok(coursePins.some((pin) => pin.slug === slug), `Directory missing ${slug} · ${source}`);
    assert.ok(matchesCourseExperience(slug, experience), `Classification missing ${slug} from ${experience} · ${source}`);
    const { recommended, more } = discoverCourses(undefined, { experience });
    assert.ok([...recommended.map(({ pin }) => pin), ...more].some((pin) => pin.slug === slug),
      `Search rules hid ${slug} · ${source}`);
  }
});

test("layout names resolve to the right facility and name searches can recover courses outside a type", () => {
  assert.equal(rankPlaces("Ocean South", 1)[0]?.pin.slug, "pelican-hill-golf-club-ca");
  assert.equal(rankPlaces("Troon North Monument", 1)[0]?.pin.slug, "troon-north-golf-club-az");
  const irvine = searchTripStarts("Irvine, CA", []).destinations[0];
  const pelican = discoverCourses(irvine, { experience: "near-coast", search: "Pelican Hill Ocean South" });
  assert.equal(pelican.more[0]?.slug, "pelican-hill-golf-club-ca");
  const local = discoverCourses(irvine, { experience: "near-coast", search: "Strawberry Farms" });
  assert.ok(local.other.some(({ slug }) => slug === "strawberry-farms-golf-club-ca"));
  assert.ok(!local.more.some(({ slug }) => slug === "strawberry-farms-golf-club-ca"));
  assert.deepEqual(discoverCourses(irvine, { experience: "near-coast" }).other, []);
});

test("the bundled Experience snapshot has coverage across its inputs and references real directory identities", () => {
  const snapshot = JSON.parse(readFileSync(experienceAsset, "utf8"));
  const slugs = new Set(coursePins.map(({ slug }) => slug));
  assert.equal(snapshot.version, 5);
  assert.equal(snapshot.coverage.failed + snapshot.coverage.footprints.failed, 0);
  assert.equal(snapshot.coverage.courses, slugs.size);
  assert.ok(snapshot.coverage.footprints.mapped >= 1_000);
  assert.ok(snapshot.coastalSettings.length > 100);
  assert.equal(snapshot.coverage.coastalSettings, snapshot.coastalSettings.length);
  assert.ok(snapshot.coastalSettings.every((slug) => snapshot.matches[slug]?.includes("near-coast")));
  assert.ok(!snapshot.coastalSettings.includes("the-links-at-terranea-ca"));
  const coastalStates = new Set(coursePins.filter(({ slug }) => snapshot.coastalSettings.includes(slug)).map(({ region }) => region));
  assert.ok(coastalStates.size > 12, "proximity evidence is applied across regions");
  // Covered by the boundary layer even when the numbered routing was missing.
  assert.ok(snapshot.matches["monarch-beach-golf-links-ca"].includes("near-coast"));
  assert.ok(snapshot.matches["torrey-pines-north-course-ca"].includes("near-coast"));
  assert.ok(Object.keys(snapshot.matches).every((slug) => slugs.has(slug)));
  const badlands = discoverCourses(undefined, { experience: "arid", search: "Badlands Golf Club" });
  assert.ok(![...badlands.recommended.map(({ pin }) => pin), ...badlands.more, ...badlands.other]
    .some(({ slug }) => slug === "badlands-golf-club-nv"));
  const cypress = discoverCourses(undefined, { experience: "near-coast", search: "Cypress Point" });
  assert.ok(![...cypress.more, ...cypress.other].some(({ slug }) => slug === "cypress-point-golf-course-ca"));
});

test("coastal setting evidence is nationwide and does not claim ocean views or replace a stronger primary type", () => {
  for (const slug of ["bayonet-golf-course-ca", "ala-wai-golf-course-hi", "agate-beach-golf-course-or"]) {
    assert.ok(matchesCourseExperience(slug, "near-coast"), slug);
    assert.equal(courseCoastalLabel(slug), "Near the coast", slug);
  }
  const trails = courseExperienceProfile("bandon-trails-or");
  assert.equal(trails.primary, "wooded");
  assert.ok(trails.secondary.includes("near-coast"));
  const { recommended, more } = discoverCourses(undefined, { experience: "near-coast" });
  for (const section of [recommended.map(({ pin }) => pin), more]) {
    const priorities = section.map(({ slug }) => coastalDiscoveryPriority(slug));
    assert.deepEqual(priorities, [...priorities].sort((a, b) => a - b));
  }
});
