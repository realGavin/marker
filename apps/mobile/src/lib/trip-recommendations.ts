import { courseHistoryFor } from "./course-history";
import { editorialGuides, type GuideLink } from "./editorial-guides";
import { stateName, type Pin } from "./pins";
import { searchTripStarts, tripDestinationValue } from "./trip-search";
import { reviewedCourseAccess } from "../../../../supabase/functions/_shared/trip-course-access";

const pebbleSlug = "pebble-beach-golf-course-ca";
const bookingGuidelines = "https://www.pebblebeach.com/plan-my-trip/booking-guidelines/";
const ranking: GuideLink = {
  label: "No. 15 · GOLF World Top 100 (2025–26)",
  url: "https://golf.com/travel/courses/top-100-courses-world-2025-26/",
};
const nearbyStyles: ReadonlyArray<[string, string]> = [
  ["links", "Links-style"],
  ["near-coast", "Near the coast"],
  ["wooded", "Wooded setting"],
  ["arid", "Desert setting"],
  ["hilly", "Hilly terrain"],
  ["9", "Nine-hole course"],
];

export type CourseRecommendation = {
  pin: Pin;
  title: string;
  reason: string;
  rank?: GuideLink;
  access?: GuideLink;
  source?: GuideLink;
};

export function tripCourseFacts(pin: Pin) {
  const checked = reviewedCourseAccess(pin.slug);
  const holes = checked?.holes ?? pin.tags.find((tag) => /^(9|18|27|36)$/.test(tag));
  const access = checked?.access ?? courseHistoryFor(pin.slug)?.access?.value.toLowerCase()
    ?? ["public", "resort", "private", "semi-private"].find((tag) => pin.tags.includes(tag));
  return [
    [pin.city, pin.region].filter(Boolean).join(", "),
    holes ? `${holes} holes` : undefined,
    access === "public" ? "Public course" : access === "resort" ? "Resort access"
      : access === "municipal" ? "Municipal course" : access === "semi-private" ? "Semi-private"
      : access === "private" ? "Private club" : "Access unverified",
  ].filter(Boolean).join(" · ");
}

export function recommendTripCourses(region: string, today = new Date().toISOString().slice(0, 10)) {
  const picks = editorialGuides.flatMap((guide) => guide.courses);
  const preferred = picks.map((course) => course.slug);
  const { destinations } = searchTripStarts(region, preferred);
  const destination = destinations.find((entry) => tripDestinationValue(entry).toLowerCase() === region.trim().toLowerCase())
    ?? destinations[0];
  const courses = destination ? searchTripStarts(tripDestinationValue(destination), preferred).courses : [];
  const isMonterey = destination?.kind === "city" && destination.region === "CA" && destination.city === "Monterey";
  const area = isMonterey ? "Monterey Peninsula, CA"
    : destination?.kind === "city" ? `${destination.city}, ${destination.region}`
    : destination?.kind === "region" ? destination.regionName : region;
  const heading = destination?.kind === "city" ? `Courses near ${destination.city}`
    : destination?.kind === "region" ? `Courses in ${destination.regionName}` : "Courses to consider";
  const label = destination?.kind === "city" ? `${destination.city}, ${destination.region}`
    : destination?.kind === "region" ? destination.regionName : region;
  // The resort lists a scheduled renovation reopening. The course remains in directory search.
  // https://www.pebblebeach.com/golf/the-links-at-spanish-bay/
  const eligible = destination ? courses.filter((pin) =>
    pin.slug !== "the-links-at-spanish-bay-ca" || today >= "2027-04-17") : [];
  const signature = isMonterey ? eligible.find((pin) => pin.slug === pebbleSlug) : undefined;
  const ordered = signature ? [signature, ...eligible.filter((pin) => pin.slug !== signature.slug)] : eligible;
  const suggestions = ordered.map((pin): CourseRecommendation => {
    const edited = picks.find((course) => course.slug === pin.slug);
    const reviewed = reviewedCourseAccess(pin.slug);
    if (pin.slug === pebbleSlug) {
      return {
        pin,
        title: "Pebble Beach Golf Links",
        reason: "The signature coastal round.",
        rank: ranking,
        access: { label: "Non-resort booking opens one day ahead", url: bookingGuidelines },
        source: edited?.source,
      };
    }
    const style = nearbyStyles.find(([tag]) => pin.tags.includes(tag))?.[1];
    const location = pin.city ? `in ${pin.city}` : `in ${stateName(pin.region)}`;
    const description = reviewed?.access === "public" ? `Public golf ${location}`
      : style ? `${style} ${location}` : `Course ${location} · Check access before booking`;
    return {
      pin,
      title: pin.slug === "poppy-hills-golf-course-ca" ? "Poppy Hills" : edited?.title ?? pin.name,
      reason: pin.slug === "poppy-hills-golf-course-ca" ? "Public golf through the Del Monte Forest."
        : edited?.reason ?? reviewed?.reason ?? description,
      source: edited?.source ?? (reviewed?.access === "public" ? { label: "Official booking info", url: reviewed.source } : undefined),
      access: reviewed?.booking ? { label: reviewed.booking, url: reviewed.source } : undefined,
    };
  });
  return { suggestions, heading, area, label };
}
