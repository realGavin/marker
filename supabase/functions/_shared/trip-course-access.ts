interface CourseAccess {
  access: "public" | "resort" | "private" | "closed";
  source: string;
  booking?: string;
  holes?: number;
  reason?: string;
}

// Official visitor policies reviewed 2026-12-02. These describe access,
// not availability on any given date.
const pebble = "https://www.pebblebeach.com/plan-my-trip/booking-guidelines/";
const bandon = "https://bandondunesgolf.com/golf/bandon-dunes-green-fees/";
const grayhawk = "https://grayhawkgolf.com/";
const heron = "https://www.portland.gov/parks/heron-lakes-golf-course";
const phoenixGolf = "https://www.phoenix.gov/administration/departments/parks/activities-facilities/phoenix-golf-courses/book-a-tee-time.html";
const nonCourses: Readonly<Record<string, string>> = {
  "par-lab-golf-az": "https://www.parlab.golf/",
};
const reviewed: Record<string, CourseAccess> = {
  "pebble-beach-golf-course-ca": {
    access: "resort",
    source: pebble,
    booking: "Advance reservations depend on resort-stay rules.",
  },
  "spyglass-hill-golf-course-ca": {
    access: "resort",
    source: pebble,
    booking: "Non-resort guests have a separate booking window.",
  },
  "the-links-at-spanish-bay-ca": {
    access: "resort",
    source: pebble,
    booking: "Non-resort guests have a separate booking window.",
  },
  "poppy-hills-golf-course-ca": {
    access: "public",
    source: "https://poppyhillsgolf.ncga.org/reserve-tee-time",
  },
  "riverside-golf-course-me": {
    access: "public",
    source: "https://www.riversidegolfcourseme.com/home/",
  },
  "south-portland-municipal-golf-course-me": {
    access: "public",
    source:
      "https://www.southportland.gov/Facilities/Facility/Details/Golf-Course-36",
  },
  "portland-country-club-me": {
    access: "private",
    source:
      "https://www.portlandcountryclub.org/club/scripts/library/view_document.asp?DN=MEMBERSHIP&NS=PUBLIC",
  },
  "the-woodlands-club-me": {
    access: "private",
    source: "https://thewoodlands.org/Membership",
  },
  "falmouth-country-club-me": {
    access: "private",
    source: "https://www.falmouthcc.org/membership",
  },
  "purpoodock-golf-club-me": {
    access: "private",
    source: "https://www.purpoodock.com/public/private-event-policies",
  },
  "prouts-neck-country-club-me": {
    access: "private",
    source: "https://www.pga.com/play/me/scarborough/prouts-neck-country-club/0695340",
  },
  "gorham-country-club-me": {
    access: "closed",
    source: "https://www.pressherald.com/2021/12/30/gorham-country-club-closing-may-have-golfers-scrambling-to-find-new-home-courses/",
  },
  "nonesuch-river-golf-club-me": {
    access: "public",
    source: "https://nonesuchgolf.com/",
  },
  "willowdale-golf-club-me": {
    access: "public",
    source: "https://willowdalegolf.com/",
  },
  "columbia-edgewater-country-club-or": {
    access: "private",
    source: "https://www.columbiaedgewater.com/membership/categories",
  },
  "heron-lakes-great-blue-or": { access: "public", source: heron },
  "heron-lakes-greenback-or": { access: "public", source: heron },
  "bandon-dunes-golf-resort-or": {
    access: "resort",
    source: bandon,
    booking: "Check the day-guest booking rules.",
  },
  "pacific-dunes-or": {
    access: "resort",
    source: bandon,
    booking: "Check the day-guest booking rules.",
  },
  "bandon-trails-or": {
    access: "resort",
    source: bandon,
    booking: "Check the day-guest booking rules.",
  },
  "tpc-scottsdale-stadium-course-az": {
    access: "public",
    source: "https://tpc.com/scottsdale/",
  },
  "grayhawk-golf-club-talon-course-az": { access: "public", source: grayhawk },
  "grayhawk-golf-club-raptor-course-az": { access: "public", source: grayhawk },
  "phoenix-country-club-az": { access: "private", source: "https://www.phoenixcountryclub.com/golf" },
  "arizona-country-club-az": { access: "private", source: "https://www.azcountryclub.com/" },
  "encanto-golf-course-az": {
    access: "public",
    holes: 18,
    source: "https://www.phoenix.gov/administration/departments/parks/activities-facilities/phoenix-golf-courses/encanto-golf-course.html",
    reason: "Wide, level fairways near downtown Phoenix.",
  },
  "encanto-9-hole-executive-golf-course-az": {
    access: "public",
    holes: 9,
    source: "https://www.phoenix.gov/administration/departments/parks/activities-facilities/phoenix-golf-courses/encanto-9-golf-course.html",
    reason: "An executive layout for a shorter round near downtown.",
  },
  "papago-golf-club-az": {
    access: "public",
    holes: 18,
    source: "https://www.papagogolfclub.com/book-tee-time/",
    reason: "A desert round beneath the Papago Buttes.",
  },
  "aguila-golf-course-az": {
    access: "public",
    holes: 18,
    source: phoenixGolf,
    reason: "Mountain views and water hazards at the foot of South Mountain.",
  },
  "grand-canyon-university-golf-course-az": { access: "public", holes: 18, source: phoenixGolf },
  "tpc-of-myrtle-beach-sc": {
    access: "public",
    source: "https://tpc.com/booking-portals/",
  },
  "eagleglen-golf-course-elmendorf-air-force-base-ak": {
    access: "closed",
    source: "https://www.jber.jb.mil/News/News-Articles/Article/771744/eagleglen-golf-course-closed-other-jber-recreation-opportunities-available/",
  },
  "lost-canyons-golf-course-ca": {
    access: "closed",
    source: "https://www.cityofventura.ca.gov/DocumentCenter/View/49052/Addendum-2?bidId=#page=55",
  },
  "river-oaks-golf-plantation-sc": {
    access: "closed",
    source: "https://riveroaksresortvacations.com/amenities/",
  },
};

export function reviewedCourseAccess(slug: string): CourseAccess | undefined {
  return Object.hasOwn(reviewed, slug) ? reviewed[slug] : undefined;
}

/** Keep attractions and verified permanent closures out of new rounds. */
export function isTripCourseEligible({ slug, name }: { slug: string; name: string }): boolean {
  return !Object.hasOwn(nonCourses, slug) && reviewedCourseAccess(slug)?.access !== "closed" &&
    !/\b(?:mini(?:ature)?[\s-]*golf|putt[\s-]+putt|disc[\s-]+golf|golf[\s-]+simulators?)\b/i.test(name);
}
