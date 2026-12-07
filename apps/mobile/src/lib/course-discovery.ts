import { coastalDiscoveryPriority, courseExperienceReview, matchesCourseExperience, type CourseExperienceTag } from "./course-experiences";
import { courseHistoryFor } from "./course-history";
import { editorialGuides } from "./editorial-guides";
import { kmBetween, pins, rankPlaces, type Pin, type SearchResult } from "./pins";
import { isTripVisitorCourse } from "./trip-search";
import { reviewedCourseAccess } from "../../../../supabase/functions/_shared/trip-course-access";

export type DiscoveryDestination = Extract<SearchResult, { kind: "city" | "region" }>;
export type DiscoveryFilters = {
  experience?: CourseExperienceTag;
  access?: "public" | "resort";
  walking?: boolean;
  search?: string;
};

const editorialCourses = new Map(editorialGuides.flatMap((guide) => guide.courses.map((course) => [course.slug, course] as const)));
const picks: Record<CourseExperienceTag, readonly string[]> = {
  "near-coast": ["bandon-dunes-golf-resort-or", "kiawah-island-golf-resort-the-ocean-course-sc", "pebble-beach-golf-course-ca", "chambers-bay-golf-course-wa"],
  arid: ["tpc-scottsdale-stadium-course-az", "black-desert-golf-course-ut", "conestoga-golf-club-nv", "grayhawk-golf-club-raptor-course-az"],
  wooded: ["poppy-hills-golf-course-ca", "bethpage-black-ny", "forest-dunes-golf-resort-mi", "bandon-trails-or"],
  mountain: ["big-sky-golf-course-mt", "keystone-river-course-co", "incline-village-golf-courses-mountain-course-nv", "red-sky-ranch-golf-club-tom-fazio-course-co", "keystone-ranch-course-co", "kapalua-plantation-course-hi"],
  links: ["bandon-dunes-golf-resort-or", "chambers-bay-golf-course-wa", "whistling-straits-wi", "pacific-dunes-or", "bandon-sheep-ranch-or", "arcadia-bluffs-golf-club-mi", "royal-new-kent-golf-club-va", "the-sea-ranch-golf-links-ca", "sand-valley-golf-resort-wi", "highland-links-ma"],
  open: ["sand-valley-golf-resort-wi", "the-prairie-club-ne", "sand-hollow-resort-ut", "tpc-scottsdale-champions-course-az"],
};

const bandon = "bandon-dunes-golf-resort-or";
const kiawah = "kiawah-island-golf-resort-the-ocean-course-sc";
const featured = [...new Set([
  bandon, kiawah, "pebble-beach-golf-course-ca", "tpc-scottsdale-stadium-course-az",
  "chambers-bay-golf-course-wa", ...Object.values(picks).flat(),
])];

const confirmedWalking = new Set([
  bandon, "pacific-dunes-or", "bandon-trails-or", "chambers-bay-golf-course-wa", kiawah, "sand-valley-golf-resort-wi",
]);

export function courseDiscoveryAccess(pin: Pin) {
  const verified = reviewedCourseAccess(pin.slug)?.access ?? courseHistoryFor(pin.slug)?.access?.value.toLowerCase();
  const value = verified ?? ["public", "municipal", "resort", "semi-private"].find((tag) => pin.tags.includes(tag));
  switch (value) {
    case "public": return { value, label: "Public course" };
    case "municipal": return { value, label: "Municipal course" };
    case "resort": return { value, label: "Resort access" };
    case "semi-private": return { value, label: "Semi-private" };
    default: return { value, label: "Access unverified" };
  }
}

function recommendation(pin: Pin) {
  if (pin.slug === bandon) return { pin, title: "Bandon Dunes", reason: "Oceanfront links on the Oregon coast." };
  if (pin.slug === kiawah) return { pin, title: "Kiawah Island · Ocean Course", reason: "Hosted the 2021 PGA Championship." };
  const editorial = editorialCourses.get(pin.slug);
  const event = courseHistoryFor(pin.slug)?.tournaments?.[0];
  const reason = editorial?.reason ?? courseExperienceReview(pin.slug)?.reason ?? reviewedCourseAccess(pin.slug)?.reason
    ?? (event ? [event.value, event.detail].filter(Boolean).join(" · ") : undefined);
  return { pin, title: editorial?.title ?? pin.name, reason };
}

const CITY_RADIUS_KM = 55;
const KILOMETRES_PER_MILE = 1.609344;

export function discoveryDistanceLabel(destination: DiscoveryDestination | undefined, pin: Pin) {
  if (destination?.kind !== "city") return undefined;
  const miles = kmBetween(destination.lat, destination.lng, pin.lat, pin.lng) / KILOMETRES_PER_MILE;
  return miles < 1 ? "<1 mi" : `${Math.round(miles)} mi`;
}

export function discoverCourses(destination: DiscoveryDestination | undefined, filters: DiscoveryFilters) {
  const today = new Date().toISOString().slice(0, 10);
  const orderedPicks = filters.experience ? [...new Set([...picks[filters.experience], ...featured])] : featured;
  const priority = new Map(orderedPicks.map((slug, index) => [slug, index] as const));
  const search = filters.search?.trim();
  const byName = search ? new Map(rankPlaces(search, pins.length).map(({ pin, score }) => [pin.slug, score])) : undefined;
  const showDirectory = !!(destination || filters.experience || byName);
  const city = destination?.kind === "city" ? destination : undefined;
  const distances = new Map<string, number>();
  const eligible = pins.filter((pin) => {
    if (!showDirectory && !priority.has(pin.slug)) return false;
    if (byName && !byName.has(pin.slug)) return false;
    if (destination?.kind === "region" && destination.region !== pin.region) return false;
    if (filters.experience && /\b(?:abandoned|permanently closed|former golf course)\b/i.test(pin.name)) return false;
    const access = courseHistoryFor(pin.slug)?.access?.value;
    if (!isTripVisitorCourse(pin) || access === "Private" || access === "Closed") return false;
    if (pin.slug === "the-links-at-spanish-bay-ca" && today < "2027-04-17") return false;
    if (filters.walking && !confirmedWalking.has(pin.slug)) return false;
    if (filters.access) {
      const { value } = courseDiscoveryAccess(pin);
      if (value !== filters.access && !(value === "municipal" && filters.access === "public")) return false;
    }
    if (city) {
      const distance = kmBetween(city.lat, city.lng, pin.lat, pin.lng);
      if (distance > CITY_RADIUS_KM) return false;
      distances.set(pin.slug, distance);
    }
    return true;
  });
  const experience = filters.experience;
  const isExperienceMatch = (pin: Pin) => !experience || matchesCourseExperience(pin.slug, experience);
  const matches = eligible.filter(isExperienceMatch);
  const other = byName && experience
    ? eligible.filter((pin) => !isExperienceMatch(pin)).sort((a, b) => byName.get(b.slug)! - byName.get(a.slug)!)
    : [];

  if (city) {
    const more = matches.sort((a, b) =>
      distances.get(a.slug)! - distances.get(b.slug)! || a.name.localeCompare(b.name));
    return { recommended: [], more, other };
  }

  const compareCoastal = (a: Pin, b: Pin) => experience === "near-coast"
    ? coastalDiscoveryPriority(a.slug) - coastalDiscoveryPriority(b.slug) : 0;
  const recommended = matches
    .filter((pin) => priority.has(pin.slug) || editorialCourses.has(pin.slug) || !!courseHistoryFor(pin.slug)?.tournaments?.length)
    .sort((a, b) => compareCoastal(a, b) || (priority.get(a.slug) ?? Infinity) - (priority.get(b.slug) ?? Infinity) || a.name.localeCompare(b.name))
    .map(recommendation).filter((entry) => !!entry.reason);
  const featuredSlugs = new Set(recommended.map((entry) => entry.pin.slug));
  const more = showDirectory
    ? matches.filter((pin) => !featuredSlugs.has(pin.slug)).sort((a, b) => compareCoastal(a, b) || a.region.localeCompare(b.region) || a.name.localeCompare(b.name))
    : [];
  return { recommended, more, other };
}
