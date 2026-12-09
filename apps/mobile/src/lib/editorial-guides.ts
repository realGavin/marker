export interface GuideLink {
  label: string;
  url: string;
}

export interface GuideCourse {
  slug: string;
  title: string;
  reason: string;
  source: GuideLink;
}

export interface EditorialGuide {
  slug: string;
  title: string;
  region: string;
  area: string;
  teaser: string;
  intro: string;
  anchor: string;
  courses: readonly GuideCourse[];
  planning?: { text: string; links: readonly GuideLink[] };
}

export const editorialGuides: readonly EditorialGuide[] = [
  {
    slug: "monterey-coast",
    title: "Golf on the Monterey coast",
    region: "CA",
    area: "Monterey Peninsula, CA",
    teaser: "Pines, dunes and ocean holes",
    intro:
      "Three rounds in the same part of the peninsula give you very different days. Start under the pines, play from dunes into forest, or build the trip around Pebble Beach’s ocean holes.",
    anchor: "pebble-beach-golf-course-ca",
    courses: [
      {
        slug: "poppy-hills-golf-course-ca",
        title: "Poppy Hills Golf Course",
        reason: "Start here for public golf through the rolling Del Monte Forest.",
        source: { label: "Poppy Hills tee times", url: "https://poppyhillsgolf.ncga.org/reserve-tee-time" },
      },
      {
        slug: "spyglass-hill-golf-course-ca",
        title: "Spyglass Hill Golf Course",
        reason: "Play the opening holes through coastal sand before the routing turns into the forest.",
        source: { label: "Spyglass Hill course guide", url: "https://www.pebblebeach.com/golf/spyglass-hill-golf-course/" },
      },
      {
        slug: "pebble-beach-golf-course-ca",
        title: "Pebble Beach Golf Links",
        reason: "Make this the anchor round if you’re traveling for the Pacific coastline.",
        source: { label: "Pebble Beach course guide", url: "https://www.pebblebeach.com/golf/pebble-beach-golf-links/" },
      },
    ],
    planning: {
      text: "Check Pebble Beach Resorts’ advance reservation rules before planning around a round. Booking windows differ for resort and non-resort guests.",
      links: [{ label: "Pebble Beach Resorts booking guidelines", url: "https://www.pebblebeach.com/plan-my-trip/booking-guidelines/" }],
    },
  },
  {
    slug: "bandon-first-visit",
    title: "Bandon for first-timers",
    region: "OR",
    area: "Bandon, OR",
    teaser: "Ocean links and inland golf",
    intro:
      "Start with the original Bandon Dunes course. If you’re adding another round, choose Pacific Dunes for more time by the ocean or Bandon Trails for a change of scenery.",
    anchor: "bandon-dunes-golf-resort-or",
    courses: [
      {
        slug: "bandon-dunes-golf-resort-or",
        title: "Bandon Dunes",
        reason: "Start on the resort’s original links, where the routing takes you through dunes to the Oregon coast.",
        source: { label: "Bandon Dunes course guide", url: "https://bandondunesgolf.com/golf/golf-courses/bandon-dunes/" },
      },
      {
        slug: "pacific-dunes-or",
        title: "Pacific Dunes",
        reason: "Pick this for a second coastal round between exposed shoreline and sand dunes.",
        source: { label: "Pacific Dunes course guide", url: "https://bandondunesgolf.com/golf/golf-courses/pacific-dunes-golf-course/" },
      },
      {
        slug: "bandon-trails-or",
        title: "Bandon Trails",
        reason: "Follow the course from dunes through open meadow and into coastal forest.",
        source: { label: "Bandon Trails course guide", url: "https://bandondunesgolf.com/golf/golf-courses/bandon-trails-golf-course/" },
      },
    ],
    planning: {
      text: "The resort has different reservation rules for lodging guests and golf-only visitors. Check the rules for your dates before you build an itinerary.",
      links: [{ label: "Bandon Dunes reservations", url: "https://bandondunesgolf.com/bandon-dunes-reservations/" }],
    },
  },
  {
    slug: "scottsdale-desert-golf",
    title: "Scottsdale desert golf",
    region: "AZ",
    area: "Scottsdale, AZ",
    teaser: "Three ways to play the desert",
    intro:
      "Choose the familiar tournament layout, a round through natural desert ravines, or a course that asks how much risk you’ll take on.",
    anchor: "tpc-scottsdale-stadium-course-az",
    courses: [
      {
        slug: "tpc-scottsdale-stadium-course-az",
        title: "TPC Scottsdale Stadium Course",
        reason: "Play the WM Phoenix Open layout, including the famous 16th.",
        source: { label: "TPC Scottsdale Stadium Course", url: "https://tpc.com/scottsdale/stadium-course/" },
      },
      {
        slug: "tpc-scottsdale-champions-course-az",
        title: "TPC Scottsdale Champions Course",
        reason: "Choose Champions for its route through the natural ravines and foothills.",
        source: { label: "TPC Scottsdale Champions Course", url: "https://tpc.com/scottsdale/champions-course/" },
      },
      {
        slug: "grayhawk-golf-club-raptor-course-az",
        title: "Grayhawk Raptor",
        reason: "Pick Tom Fazio’s risk-reward design through rolling terrain and arroyos.",
        source: { label: "Grayhawk Raptor course guide", url: "https://grayhawkgolf.com/golf-overview/raptor-course/" },
      },
    ],
  },
  {
    slug: "portland-maine-public-golf",
    title: "Public golf near Portland, Maine",
    region: "ME",
    area: "Portland, ME",
    teaser: "Three public courses to start with",
    intro:
      "Start at Riverside if you want a city-owned course with nine- and 18-hole options. For a round in Scarborough, look at Nonesuch River and Willowdale.",
    anchor: "riverside-golf-course-me",
    courses: [
      {
        slug: "riverside-golf-course-me",
        title: "Riverside Golf Course",
        reason: "Choose the North Course for 18 holes or the South Course for nine at this city-owned facility.",
        source: { label: "Riverside course information", url: "https://www.riversidegolfcourseme.com/home/" },
      },
      {
        slug: "nonesuch-river-golf-club-me",
        title: "Nonesuch River Golf Club",
        reason: "Play a full public round in Scarborough, with a range and two putting greens if you arrive early.",
        source: { label: "Nonesuch River Golf Club", url: "https://nonesuchgolf.com/" },
      },
      {
        slug: "willowdale-golf-club-me",
        title: "Willowdale Golf Club",
        reason: "Keep Willowdale on your Scarborough shortlist. The course posts rates and a public booking link.",
        source: { label: "Willowdale Golf Club", url: "https://willowdalegolf.com/" },
      },
    ],
  },
];
