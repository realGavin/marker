import generated from "../../assets/data/course-experience-matches.json";

export const courseExperiences = [
  { tag: "near-coast", title: "Coastal" },
  { tag: "arid", title: "Desert" },
  { tag: "wooded", title: "Woodland" },
  { tag: "mountain", title: "Mountain" },
  { tag: "links", title: "Links" },
  { tag: "open", title: "Wide Open" },
] as const;

export type CourseExperienceTag = (typeof courseExperiences)[number]["tag"];

type CoastalEvidence = "shoreline" | "ocean-view" | "setting";

type ExperienceReview = {
  tags: readonly CourseExperienceTag[];
  source: string;
  reason?: string;
  primary?: CourseExperienceTag;
  layouts?: readonly string[];
  coastalEvidence?: CoastalEvidence;
  linksStyle?: "Links" | "Links-style";
};

const reviews: Readonly<Partial<Record<string, ExperienceReview>>> = {
  "bandon-dunes-golf-resort-or": {
    tags: ["near-coast", "links", "open"],
    primary: "links",
    linksStyle: "Links",
    source: "https://bandondunesgolf.com/golf/golf-courses/bandon-dunes/",
  },
  "pacific-dunes-or": {
    tags: ["near-coast", "links", "open"],
    primary: "links",
    linksStyle: "Links",
    source: "https://bandondunesgolf.com/golf/golf-courses/pacific-dunes-golf-course/",
  },
  "old-macdonald-or": {
    tags: ["links", "near-coast", "open"],
    primary: "links",
    linksStyle: "Links",
    reason: "Tom Doak and Jim Urbina’s coastal course uses classic Macdonald holes.",
    source: "https://bandondunesgolf.com/golf/golf-courses/old-macdonald-golf-course/",
  },
  "bandon-sheep-ranch-or": {
    tags: ["near-coast", "links", "open"],
    primary: "links",
    linksStyle: "Links",
    reason: "Nine greens sit next to the Pacific on this exposed, bunker-free layout.",
    source: "https://bandondunesgolf.com/golf/golf-courses/sheep-ranch-golf-course/",
  },
  "bandon-trails-or": {
    tags: ["wooded"],
    source: "https://bandondunesgolf.com/golf-resort-info/our-story/",
  },
  "chambers-bay-golf-course-wa": {
    tags: ["near-coast", "links", "open"],
    primary: "links",
    linksStyle: "Links",
    source: "https://chambersbaygolf.com/golf/",
  },
  "whistling-straits-wi": {
    tags: ["links", "open"],
    linksStyle: "Links-style",
    source: "https://www.kohlerwisconsin.com/golf/whistling-straits/the-straits",
  },
  "kiawah-island-golf-resort-the-ocean-course-sc": {
    tags: ["near-coast", "links", "open"],
    linksStyle: "Links-style",
    source: "https://www.pgatour.com/article/news/latest/2021/05/17/draftkings-dfs-preview-2021-pga-championship-kiawah-island",
  },
  "pebble-beach-golf-course-ca": {
    tags: ["near-coast", "links"],
    linksStyle: "Links-style",
    source: "https://www.pebblebeach.com/insidepebblebeach/revving-up-for-the-best-finish-in-golf/",
  },
  "the-links-at-spanish-bay-ca": {
    tags: ["near-coast", "links"],
    linksStyle: "Links-style",
    source: "https://www.pebblebeach.com/golf/the-links-at-spanish-bay/history/",
  },
  "pelican-hill-golf-club-ca": {
    tags: ["near-coast"],
    primary: "near-coast",
    layouts: ["Ocean North", "Ocean South"],
    reason: "Ocean South has several holes along the Pacific above Crystal Cove.",
    source: "https://www.pelicanhillgolfclub.com/courses",
  },
  "monarch-beach-golf-links-ca": {
    tags: ["near-coast"],
    primary: "near-coast",
    reason: "Robert Trent Jones Jr.’s layout plays above the Pacific breaks at Salt Creek Beach.",
    source: "https://www.monarchbeachgolf.com/",
  },
  "shorecliffs-golf-club-ca": {
    tags: ["near-coast"],
    coastalEvidence: "ocean-view",
    source: "https://www.shorecliffsgolfclub.com/course-details/",
  },
  "san-clemente-municipal-golf-course-ca": {
    tags: ["near-coast"],
    coastalEvidence: "ocean-view",
    source: "https://www.sanclemente.gov/facilities/facility/details/San-Clemente-Municipal-Golf-Course-74",
  },
  "los-verdes-golf-course-ca": {
    tags: ["near-coast"],
    coastalEvidence: "ocean-view",
    source: "https://parks.lacounty.gov/los-verdes-golf-course/",
  },
  "torrey-pines-north-course-ca": {
    tags: ["near-coast"],
    primary: "near-coast",
    source: "https://docs.sandiego.gov/reportstocouncil/attachments/2006/06-079att.3.pdf#page=67",
  },
  "torrey-pines-south-course-ca": {
    tags: ["near-coast"],
    primary: "near-coast",
    source: "https://www.sandiego.gov/torrey-pines",
  },
  "highland-links-ma": {
    tags: ["near-coast", "links"],
    linksStyle: "Links",
    reason: "Historic nine-hole links in the dunes above Cape Cod’s Atlantic shore.",
    source: "https://www.nps.gov/caco/learn/historyculture/truro-highlands-historic-district.htm",
  },
  "poppy-hills-golf-course-ca": {
    tags: ["wooded"],
    source: "https://poppyhillsgolf.ncga.org/course-information",
  },
  "bethpage-black-ny": {
    tags: ["wooded"],
    source: "https://www.rydercup.com/course-flyover",
  },
  "forest-dunes-golf-resort-mi": {
    tags: ["wooded"],
    reason: "Tom Weiskopf’s Forest Dunes course opens with nine holes through red and jack pines.",
    source: "https://forestdunesgolf.com/play-forest-dunes",
  },
  "conestoga-golf-club-nv": {
    tags: ["arid"],
    reason: "Gary Panks routes the course through desert washes and rock outcrops in Mesquite.",
    source: "https://conestogagolf.com/about-the-club/",
  },
  "sand-hollow-resort-ut": {
    tags: ["arid", "open"],
    primary: "arid",
    reason: "The Championship Course follows exposed red-rock ridges above a canyon.",
    source: "https://sandhollowresort.com/golf-courses/",
  },
  "tpc-scottsdale-stadium-course-az": {
    tags: ["arid"],
    source: "https://tpc.com/scottsdale/golf/",
  },
  "tpc-scottsdale-champions-course-az": {
    tags: ["arid", "open"],
    primary: "arid",
    source: "https://tpc.com/scottsdale/champions-course/",
  },
  "black-desert-golf-course-ut": {
    tags: ["arid", "open"],
    primary: "arid",
    reason: "Tom Weiskopf’s final design winds through black lava fields.",
    source: "https://www.blackdesertresort.com/golf/black-desert-course",
  },
  "troon-north-golf-club-az": {
    tags: ["arid"],
    primary: "arid",
    layouts: ["Monument Course", "Pinnacle Course"],
    reason: "Two courses play through granite outcrops in the Sonoran Desert.",
    source: "https://www.troonnorthgolf.com/",
  },
  "grayhawk-golf-club-talon-course-az": {
    tags: ["arid"],
    primary: "arid",
    source: "https://grayhawkgolf.com/golf-overview/talon-course/",
  },
  "grayhawk-golf-club-raptor-course-az": {
    tags: ["arid"],
    source: "https://grayhawkgolf.com/golf-overview/raptor-course/",
  },
  "sand-valley-golf-resort-wi": {
    tags: ["links", "open"],
    linksStyle: "Links-style",
    reason: "The original Coore and Crenshaw course brings the ground game to Wisconsin’s sand dunes.",
    source: "https://www.sandvalley.com/wi-golf-resort/faq",
  },
  "the-prairie-club-ne": {
    tags: ["open"],
    reason: "Play the Dunes Course through Nebraska’s Sandhills.",
    source: "https://theprairieclub.com/golf/dunes-course/",
  },
  "arcadia-bluffs-golf-club-mi": {
    tags: ["links", "open"],
    linksStyle: "Links-style",
    reason: "Exposed fairways and sod-walled bunkers above Lake Michigan.",
    source: "https://www.arcadiabluffs.com/the-bluffs",
  },
  "royal-new-kent-golf-club-va": {
    tags: ["links"],
    linksStyle: "Links-style",
    reason: "Mike Strantz brought Irish links design to Virginia.",
    source: "https://www.royalnewkent.com/",
  },
  "the-sea-ranch-golf-links-ca": {
    tags: ["near-coast", "links"],
    linksStyle: "Links-style",
    reason: "Robert Muir Graves routed this Scottish-inspired course through coastal grass and ocean wind.",
    source: "https://searanchgolf.com/about-the-course/",
  },
  "big-sky-golf-course-mt": {
    tags: ["mountain", "links"],
    primary: "mountain",
    linksStyle: "Links-style",
    reason: "Arnold Palmer’s layout at 6,500 feet, with views of Lone Peak.",
    source: "https://www.bigskyresort.com/summer-activities/golf",
  },
  "keystone-river-course-co": {
    tags: ["mountain"],
    reason: "A Rocky Mountain round along the Snake River.",
    source: "https://www.keystoneresort.com/travel-guide/golf-courses-near-keystone-co.aspx",
  },
  "keystone-ranch-course-co": {
    tags: ["mountain", "links"],
    primary: "mountain",
    linksStyle: "Links-style",
    reason: "Scottish-inspired front nine and a mountain-valley back nine in Colorado.",
    source: "https://www.keystoneresort.com/travel-guide/golf-courses-near-keystone-co.aspx",
  },
  "incline-village-golf-courses-mountain-course-nv": {
    tags: ["mountain", "wooded"],
    reason: "An executive layout through the pines near Lake Tahoe.",
    source: "https://www.yourtahoeplace.com/golf/Mountain%20Course/",
  },
  "red-sky-ranch-golf-club-tom-fazio-course-co": {
    tags: ["mountain"],
    reason: "Tom Fazio’s layout through aspen groves and around a mountain lake.",
    source: "https://www.redskygolfclub.com/Golf/Fazio_Course",
  },
  "kapalua-plantation-course-hi": {
    tags: ["mountain", "near-coast"],
    primary: "mountain",
    coastalEvidence: "ocean-view",
    reason: "The Plantation Course uses West Maui’s slopes and ocean views across the round.",
    source: "https://www.pgatour.com/article/news/needtoknow/2023/01/01/five-things-about-the-plantation-course-at-kapalua",
  },
};

const landscape = generated.matches as Readonly<Partial<Record<string, readonly CourseExperienceTag[]>>>;

const coastalSettings = new Set<string>(generated.coastalSettings);

function courseCoastalEvidence(slug: string): CoastalEvidence | undefined {
  if (!matchesCourseExperience(slug, "near-coast")) return undefined;
  return reviews[slug]?.coastalEvidence ??
    (coastalSettings.has(slug) && !reviews[slug]?.tags.includes("near-coast") ? "setting" : "shoreline");
}

const coastalEvidenceOrder: readonly CoastalEvidence[] = ["shoreline", "ocean-view", "setting"];

export function coastalDiscoveryPriority(slug: string) {
  const evidence = courseCoastalEvidence(slug);
  return evidence ? coastalEvidenceOrder.indexOf(evidence) : coastalEvidenceOrder.length;
}

export function courseCoastalLabel(slug: string) {
  switch (courseCoastalEvidence(slug)) {
    case "shoreline": return "Shoreline course";
    case "ocean-view": return "Ocean views";
    case "setting": return "Near the coast";
    default: return undefined;
  }
}

// A more specific playing setting takes precedence over general vegetation.
const primaryOrder: readonly CourseExperienceTag[] = ["links", "near-coast", "arid", "mountain", "wooded", "open"];

export function courseExperienceProfile(slug: string) {
  const tags = primaryOrder.filter((tag) => matchesCourseExperience(slug, tag));
  const reviewedPrimary = reviews[slug]?.primary;
  const defaultPrimary = courseCoastalEvidence(slug) === "setting"
    ? tags.find((tag) => tag !== "near-coast") ?? tags[0]
    : tags[0];
  const primary = reviewedPrimary && tags.includes(reviewedPrimary) ? reviewedPrimary : defaultPrimary;
  const secondary = tags.filter((tag) => tag !== primary);
  return { primary, secondary };
}

export function experienceTitle(tag: CourseExperienceTag) {
  return courseExperiences.find((experience) => experience.tag === tag)?.title ?? tag;
}

export function courseLayoutNames(slug: string): readonly string[] {
  return reviews[slug]?.layouts ?? [];
}

/** The older Map filters still show reviewed style tags with their original pin data. */
export function reviewedExperienceStyleTags(slug: string) {
  return reviews[slug]?.tags.filter((tag) => tag === "links" || tag === "mountain") ?? [];
}

export function courseExperienceReview(slug: string) {
  return reviews[slug];
}

export function matchesCourseExperience(slug: string, tag: CourseExperienceTag): boolean {
  return reviews[slug]?.tags.includes(tag) === true || landscape[slug]?.includes(tag) === true;
}
