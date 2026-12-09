import type { TripTemplate } from "@marker/core";

/**
 * Precomputed trip inspiration — zero AI cost, pure editorial. Slugs are
 * verified against the seeded places DB (same set the curated lists use).
 */
export const tripTemplates: TripTemplate[] = [
  {
    slug: "bandon-pilgrimage",
    title: "The Bandon Pilgrimage",
    description: "Play the original Bandon Dunes first, follow the ocean at Pacific Dunes, then head inland at Bandon Trails. Leave the fourth day free for travel. Check the resort’s golf-only and lodging reservation windows.",
    days: 4,
    booking: { label: "Bandon Dunes reservations", url: "https://bandondunesgolf.com/bandon-dunes-reservations/" },
    placeSlugs: [
      "bandon-dunes-golf-resort-or",
      "pacific-dunes-or",
      "bandon-trails-or",
    ],
  },
  {
    slug: "monterey-weekend",
    title: "Monterey Peninsula Weekend",
    description: "Start among the pines at Poppy Hills, make Pebble Beach your anchor round, and finish at Spyglass Hill. Secure Pebble first and arrange the other rounds around it.",
    days: 3,
    booking: { label: "Pebble Beach booking guidelines", url: "https://www.pebblebeach.com/plan-my-trip/booking-guidelines/" },
    placeSlugs: [
      "poppy-hills-golf-course-ca",
      "pebble-beach-golf-course-ca",
      "spyglass-hill-golf-course-ca",
    ],
  },
  {
    slug: "scottsdale-winter",
    title: "Scottsdale in Winter",
    description: "Pair the tournament setting at TPC Scottsdale Stadium with Grayhawk’s Talon, the boulders at Troon North, and a round at We-Ko-Pa. Check the Stadium Course calendar before choosing dates around the Phoenix Open.",
    days: 4,
    booking: { label: "TPC Scottsdale tee times", url: "https://tpc.com/scottsdale/" },
    placeSlugs: [
      "tpc-scottsdale-stadium-course-az",
      "grayhawk-golf-club-talon-course-az",
      "troon-north-golf-club-az",
      "we-ko-pa-golf-club-az",
    ],
  },
  {
    slug: "wisconsin-loop",
    title: "The Wisconsin Loop",
    description: "Start by Lake Michigan at Whistling Straits, then play Blackwolf Run and Erin Hills before heading inland to Lawsonia and Sand Valley. Check lodging and tee-time policies for the resort rounds.",
    days: 5,
    booking: { label: "Kohler golf policies", url: "https://www.kohlerwisconsin.com/faq" },
    placeSlugs: [
      "whistling-straits-wi",
      "blackwolf-run-wi",
      "erin-hills-wi",
      "golf-courses-of-lawsonia-wi",
      "sand-valley-golf-resort-wi",
    ],
  },
  {
    slug: "pinehurst-sandhills",
    title: "A Pinehurst Sandhills Weekend",
    description: "Open with nine holes at The Cradle, then give Donald Ross’s No. 2 and Gil Hanse’s No. 4 a day each. Nos. 2 and 4 are reserved for members and resort guests, so check a golf stay before setting dates.",
    days: 3,
    booking: { label: "Pinehurst golf access", url: "https://www.pinehurst.com/faqs/" },
    placeSlugs: [
      "the-cradle-nc",
      "pinehurst-no-2-nc",
      "pinehurst-no-4-nc",
    ],
  },
  {
    slug: "puget-sound-weekend",
    title: "A Puget Sound Golf Weekend",
    description: "Walk the shoreline at Chambers Bay, then head across the sound for Gold Mountain’s Olympic Course. Finish on the open fairways of The Home Course. Choose Olympic when checking Gold Mountain tee times.",
    days: 3,
    booking: { label: "Chambers Bay trip and booking guide", url: "https://chambersbaygolf.com/golf/" },
    placeSlugs: [
      "chambers-bay-golf-course-wa",
      "gold-mountain-golf-course-wa",
      "the-home-course-wa",
    ],
  },
];
