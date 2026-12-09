import {
  exactCities,
  nearestWithin,
  pins,
  searchAll,
  stateName,
  type Pin,
  type SearchResult,
} from "./pins";
import {
  isTripCourseEligible,
  reviewedCourseAccess,
} from "../../../../supabase/functions/_shared/trip-course-access";

export { isTripCourseEligible };

export const maxTripStartCourses = 28;

export function toggleTripStartCourse(courses: Pin[], course: Pin): Pin[] {
  if (courses.some(({ slug }) => slug === course.slug)) {
    return courses.filter(({ slug }) => slug !== course.slug);
  }
  return courses.length < maxTripStartCourses ? [...courses, course] : courses;
}

type Destination = Extract<SearchResult, { kind: "city" | "region" }>;
type State = Extract<Destination, { kind: "region" }>;

export function tripDestinationLabel(destination: Destination): string {
  return destination.kind === "city"
    ? `${destination.city}, ${destination.region}`
    : stateName(destination.region);
}

/** Use the region code for states and keep a selected city's state in the brief. */
export function tripDestinationValue(destination: Destination): string {
  return destination.kind === "city"
    ? tripDestinationLabel(destination)
    : destination.region;
}

function preferredCourses(
  courses: Pin[],
  preferredSlugs: readonly string[],
): Pin[] {
  const visitorCourses = courses.filter(isTripVisitorCourse);
  const bySlug = new Map(visitorCourses.map((course) => [course.slug, course]));
  const preferred = preferredSlugs.flatMap((slug) => {
    const course = bySlug.get(slug);
    if (!course) return [];
    bySlug.delete(slug);
    return [course];
  });
  const ordered = [...preferred, ...bySlug.values()];
  return [
    ...ordered.filter(
      (course) => reviewedCourseAccess(course.slug)?.access === "public",
    ),
    ...ordered.filter(
      (course) => reviewedCourseAccess(course.slug)?.access !== "public",
    ),
  ].slice(0, 10);
}

export function isTripVisitorCourse(course: Pin): boolean {
  const access = reviewedCourseAccess(course.slug)?.access;
  const isPrivate = access ? access === "private" : course.tags.includes("private");
  return !isPrivate && isTripCourseEligible(course);
}

export function tripCourseAccessLabel(course: Pin): string | undefined {
  const checked = reviewedCourseAccess(course.slug);
  if (checked?.booking) return checked.booking;
  if (checked?.access === "public") return "Public course";
  if (checked?.access === "private" || (!checked && course.tags.includes("private")))
    return "Private club";
  return undefined;
}

export function searchTripStarts(
  term: string,
  preferredSlugs: readonly string[],
) {
  const query = term.trim().toLowerCase().replace(/\s+/g, " ");
  const matches = searchAll(query, { limit: 40 });
  const state = matches.find(
    (item): item is State =>
      item.kind === "region" &&
      (item.region.toLowerCase() === query ||
        item.regionName.toLowerCase() === query),
  );
  const cities = exactCities(query).filter(
    (city) => !state || city.region === state.region,
  );
  const [city] = cities;
  if (city) {
    return {
      destinations: state ? [...cities, state] : cities,
      courseHeading: `Courses near ${tripDestinationLabel(city)}`,
      courses: preferredCourses(
        nearestWithin(city.lat, city.lng, 35, 40),
        preferredSlugs,
      ),
    };
  }
  if (state?.kind === "region") {
    return {
      destinations: [state],
      courseHeading: `Courses in ${state.regionName}`,
      courses: preferredCourses(
        pins.filter((pin) => pin.region === state.region),
        preferredSlugs,
      ),
    };
  }

  return {
    destinations: matches
      .filter(
        (item): item is Destination =>
          item.kind === "city" || item.kind === "region",
      )
      .slice(0, 4),
    courseHeading: "Courses",
    courses: matches
      .flatMap((item) =>
        item.kind === "place" && isTripCourseEligible(item.pin)
          ? [item.pin]
          : [],
      )
      .slice(0, 10),
  };
}
