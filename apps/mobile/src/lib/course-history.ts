export interface CourseHistoryValue {
  value: string;
  source: string;
  detail?: string;
}

interface CourseHistory {
  displayName?: string;
  designer?: CourseHistoryValue;
  website?: string;
  access?: CourseHistoryValue;
  tournaments?: readonly CourseHistoryValue[];
}

const sourced = (value: string, source: string, detail?: string): CourseHistoryValue => ({ value, source, detail });

const pebble = "https://www.pebblebeach.com/golf/pebble-beach-golf-links/";
const pebbleBookings = "https://www.pebblebeach.com/plan-my-trip/booking-guidelines/";
const pebbleAccess = sourced("Resort", pebbleBookings, "Non-resort guests can book");
const pebbleEvents = pebble + "course-history/championships/";
const spyglass = "https://www.pebblebeach.com/golf/spyglass-hill-golf-course/";
const spyglassEvents = spyglass + "history/championships/";
const poppy = "https://poppyhillsgolf.ncga.org/about";
const bandon = "https://bandondunesgolf.com/golf-resort-info/our-story/";
const bandonAccess = sourced("Resort", "https://bandondunesgolf.com/golf/bandon-dunes-green-fees/", "Day-guest tee times available");
const bandonAmateur = "https://www.usga.org/content/usga/home-page/championships/2020/2019-u-s--amateur-fast-facts.html";
const bandonJunior = "https://www.usga.org/content/usga/home-page/championships/2022/2022-us-junior-amateur-fast-facts-bandon-dunes-oregon.html";
const torrey = "https://www.sandiego.gov/park-and-recreation/golf/torreypines";
const torreyAccess = sourced("Municipal", torrey, "Public tee times");
const farmers = sourced("Farmers Insurance Open", torrey + "/tournamentsevents/farmers", "North and South courses");
const torreyRenovation = "https://www.sandiego.gov/park-and-recreation/golf/undertowclassic";
const scottsdale = "https://tpc.com/scottsdale/";
const sawgrass = "https://tpc.com/sawgrass/";
const harding = "https://tpc.com/hardingpark/";
const pinehurst = "https://www.pinehurst.com/golf/courses/no-2/";
const pinehurstEvents = "https://www.pinehurst.com/golf/pinehurst-tournament-history/";
const kiawah = "https://kiawahresort.com/golf/the-ocean-course/";
const kiawahEvents = kiawah + "tournament-history/";
const whistling = "https://www.kohlerwisconsin.com/golf/whistling-straits/the-straits";
const bethpage = "https://www.bethpagegolfcourse.com/about/";
const oakHill = "https://www.pgachampionship.com/oak-hill";
const chambers = "https://chambersbaygolf.com/";
const riviera = "https://www.pgatour.com/article/news/needtoknow/2024/02/12/five-things-to-know-the-riviera-country-club-genesis-invitational";
const pasatiempo = "https://www.pasatiempo.com/";
const grayhawk = "https://grayhawkgolf.com/golf-overview/raptor-course/";
const oakmont = "https://mediacenter.usga.org/2016-06-18-Usga-Announces-Sites-For-2025-And-2026-U-S-Open-Championships";

// Key facts to exact directory slugs. Keep tournament credit specific to the
// layout and distinguish co-host rounds from the championship venue.
const courseHistory: Readonly<Partial<Record<string, CourseHistory>>> = {
  "pebble-beach-golf-course-ca": {
    website: pebble,
    designer: sourced("Jack Neville and Douglas Grant", pebble + "course-history/course-architects/"),
    access: pebbleAccess,
    tournaments: [
      sourced("U.S. Open", pebbleEvents, "Six times through 2019"),
      sourced("U.S. Women’s Open", "https://www.usga.org/content/usga/home-page/championships/2023/2023-us-womens-open-fast-facts-pebble-beach-california.html", "2023"),
      sourced("PGA Championship", "https://www.pgachampionship.com/history", "1977"),
      sourced("AT&T Pebble Beach Pro-Am", pebbleEvents, "PGA Tour"),
    ],
  },
  "spyglass-hill-golf-course-ca": {
    website: spyglass,
    designer: sourced("Robert Trent Jones Sr.", spyglass + "history/course-architects/"),
    access: pebbleAccess,
    tournaments: [
      sourced("AT&T Pebble Beach Pro-Am", spyglassEvents, "Co-host"),
      sourced("U.S. Amateur", spyglassEvents, "Stroke-play co-host"),
    ],
  },
  "the-links-at-spanish-bay-ca": {
    website: "https://www.pebblebeach.com/golf/the-links-at-spanish-bay/",
    designer: sourced("Robert Trent Jones Jr., Tom Watson and Sandy Tatum", "https://www.pebblebeach.com/golf/the-links-at-spanish-bay/history/course-architects/"),
    access: pebbleAccess,
  },
  "pelican-hill-golf-club-ca": {
    website: "https://www.pelicanhillgolfclub.com/",
    designer: sourced("Tom Fazio", "https://www.pelicanhillgolfclub.com/courses"),
    access: sourced("Public", "https://www.pelicanhillgolfclub.com/golf-booking", "Public tee times at Ocean North and Ocean South"),
  },
  "monarch-beach-golf-links-ca": {
    website: "https://www.monarchbeachgolf.com/",
    designer: sourced("Robert Trent Jones Jr.", "https://www.monarchbeachgolf.com/"),
    access: sourced("Public", "https://www.monarchbeachgolf.com/book-tee-times/"),
  },
  "shorecliffs-golf-club-ca": {
    website: "https://www.shorecliffsgolfclub.com/",
    access: sourced("Public", "https://www.shorecliffsgolfclub.com/course-details/"),
  },
  "san-clemente-municipal-golf-course-ca": {
    website: "https://www.sanclemente.gov/191/Golf",
    access: sourced("Municipal", "https://www.sanclemente.gov/191/Golf"),
  },
  "los-verdes-golf-course-ca": {
    website: "https://parks.lacounty.gov/los-verdes-golf-course/",
    access: sourced("Public", "https://parks.lacounty.gov/los-verdes-golf-course/"),
  },
  "the-ranch-at-laguna-beachgolf-course-ca": {
    displayName: "The Ranch at Laguna Beach Golf Course",
    website: "https://www.theranchlb.com/golf/overview",
    access: sourced("Public", "https://www.theranchlb.com/faqs", "Public tee times on the 9-hole canyon course"),
  },
  "newport-beach-country-club-ca": {
    website: "https://www.newportbeachcc.com/",
    access: sourced("Private", "https://www.newportbeachcc.com/membership.aspx"),
  },
  "palos-verdes-golf-club-ca": {
    access: sourced("Private", "https://www.pvgc.com/default.aspx?p=dynamicmodule&pageid=401467&ssid=328050&vnf=1", "Member guests and verified residents can play"),
  },
  "palos-verdes-shores-golf-course-ca": {
    access: sourced("Private", "https://www.suncommunities.com/california/palos-verdes-shores-mh-golf-community", "Residential community course"),
  },
  "trump-national-golf-club-los-angeles-ca": {
    website: "https://www.trumpnationallosangeles.com/golf/tee-times",
    access: sourced("Public", "https://www.trumpnationallosangeles.com/golf/tee-times"),
  },
  "the-links-at-terranea-ca": {
    website: "https://www.terranea.com/golf",
    access: sourced("Public", "https://www.terranea.com/golf/tee-times-and-rates"),
  },
  "poppy-hills-golf-course-ca": {
    website: "https://poppyhillsgolf.ncga.org/",
    designer: sourced("Robert Trent Jones Jr.", poppy),
    access: sourced("Public", "https://poppyhillsgolf.ncga.org/reserve-tee-time"),
    tournaments: [
      sourced("AT&T Pebble Beach National Pro-Am", poppy, "Co-host · 1991–2009"),
      sourced("NCAA Men’s Golf Championship", poppy, "1991"),
    ],
  },
  "badlands-golf-club-nv": {
    access: sourced("Closed", "https://www.lasvegasnevada.gov/News/Blog/Detail/badlands-settlement-payment-structure"),
  },
  "bloody-point-sc": {
    access: sourced("Closed", "https://hhi.com/daufuskie-island/golf/"),
  },
  "great-southern-golf-club-ms": {
    access: sourced("Closed", "https://www.wlox.com/2022/04/25/front-nine-great-southern-golf-club-closing-this-week/"),
  },
  "cypress-point-golf-course-ca": {
    access: sourced("Private", "https://championships.usga.org/curtiscup/future-sites-curtis-cup.html"),
  },
  "troon-north-golf-club-az": {
    website: "https://www.troonnorthgolf.com/",
    access: sourced("Public", "https://www.troonnorthgolf.com/book_tt/"),
  },
  "old-macdonald-or": {
    website: "https://bandondunesgolf.com/golf/golf-courses/old-macdonald-golf-course/",
    designer: sourced("Tom Doak and Jim Urbina", "https://bandondunesgolf.com/golf/golf-courses/old-macdonald-golf-course/"),
    access: bandonAccess,
  },
  "torrey-pines-north-course-ca": {
    website: torrey,
    designer: sourced("William P. Bell and William F. Bell", torreyRenovation, "Renovated by Tom Weiskopf"),
    access: torreyAccess,
    tournaments: [farmers],
  },
  "torrey-pines-south-course-ca": {
    website: torrey,
    designer: sourced("William P. Bell and William F. Bell", torrey),
    access: torreyAccess,
    tournaments: [
      sourced("U.S. Open", "https://www.sandiego.gov/sites/default/files/prdivisionprofile-golf.pdf#page=4", "2008, 2021"),
      farmers,
    ],
  },
  "tpc-harding-park-ca": {
    website: harding,
    designer: sourced("Willie Watson and Sam Whiting", harding + "timeline/"),
    access: sourced("Municipal", harding, "Public tee times"),
    tournaments: [
      sourced("PGA Championship", harding + "timeline/", "2020"),
      sourced("Presidents Cup", harding + "timeline/", "2009"),
    ],
  },
  "pasatiempo-golf-course-ca": {
    website: pasatiempo,
    designer: sourced("Alister MacKenzie", pasatiempo + "information/restoration"),
    access: sourced("Semi-private", pasatiempo, "Select tee times open to the public"),
    tournaments: [sourced("Western Intercollegiate", pasatiempo, "College golf")],
  },
  "bandon-dunes-golf-resort-or": {
    website: "https://bandondunesgolf.com/golf/golf-courses/bandon-dunes/",
    designer: sourced("David McLay Kidd", bandon),
    access: bandonAccess,
    tournaments: [
      sourced("U.S. Amateur", bandonAmateur, "2020"),
      sourced("U.S. Junior Amateur", bandonJunior, "2022"),
      sourced("U.S. Women’s Amateur", "https://championships.usga.org/uswomensamateur/2025/articles/fast-facts-for-2025-us-womens-amateur.html", "2025"),
    ],
  },
  "pacific-dunes-or": {
    website: "https://bandondunesgolf.com/golf/golf-courses/pacific-dunes/",
    designer: sourced("Tom Doak", bandon),
    access: bandonAccess,
    tournaments: [sourced("Curtis Cup", "https://www.usga.org/championships/2015/overview-pacific-dunes-21474870300.html", "2006")],
  },
  "bandon-trails-or": {
    website: "https://bandondunesgolf.com/golf/golf-courses/bandon-trails/",
    designer: sourced("Bill Coore and Ben Crenshaw", bandon),
    access: bandonAccess,
    tournaments: [
      sourced("U.S. Amateur", bandonAmateur, "Stroke-play co-host · 2020"),
      sourced("U.S. Junior Amateur", bandonJunior, "Stroke-play co-host · 2022"),
    ],
  },
  "bandon-sheep-ranch-or": {
    website: "https://bandondunesgolf.com/golf/golf-courses/sheep-ranch/",
    designer: sourced("Bill Coore and Ben Crenshaw", "https://bandondunesgolf.com/golf/"),
    access: bandonAccess,
  },
  "tpc-scottsdale-stadium-course-az": {
    website: scottsdale + "stadium-course/",
    designer: sourced("Jay Morrish and Tom Weiskopf", scottsdale + "stadium-course/"),
    access: sourced("Public", scottsdale),
    tournaments: [sourced("WM Phoenix Open", scottsdale + "waste-management-phoenix-open/", "PGA Tour")],
  },
  "grayhawk-golf-club-raptor-course-az": {
    website: grayhawk,
    designer: sourced("Tom Fazio", grayhawk),
    tournaments: [
      sourced("NCAA Division I Golf Championships", grayhawk, "Men’s and women’s · 2021–2023"),
      sourced("Frys.com Open", "https://grayhawkgolf.com/golf-overview/ncaa-golf-championships/page/6/", "PGA Tour · 2007–2009"),
    ],
  },
  "tpc-sawgrass-fl": {
    website: sawgrass + "the-players-stadium-course/",
    designer: sourced("Pete Dye", sawgrass + "the-players-stadium-course/", "Players Stadium Course"),
    access: sourced("Public", sawgrass + "book-a-tee-time/"),
    tournaments: [sourced("The Players Championship", sawgrass + "history/", "Players Stadium Course")],
  },
  "pinehurst-no-2-nc": {
    website: pinehurst,
    designer: sourced("Donald Ross", pinehurst),
    access: sourced("Resort", "https://www.pinehurst.com/golf/", "Members and resort guests"),
    tournaments: [
      sourced("U.S. Open", pinehurstEvents, "1999, 2005, 2014, 2024"),
      sourced("U.S. Women’s Open", pinehurstEvents, "2014"),
      sourced("Ryder Cup", pinehurstEvents, "1951"),
    ],
  },
  "kiawah-island-golf-resort-the-ocean-course-sc": {
    website: kiawah,
    designer: sourced("Pete Dye", kiawah),
    access: sourced("Resort", kiawah),
    tournaments: [
      sourced("PGA Championship", kiawahEvents, "2012, 2021"),
      sourced("Ryder Cup", kiawahEvents, "1991"),
    ],
  },
  "whistling-straits-wi": {
    website: whistling,
    designer: sourced("Pete Dye", whistling, "Straits Course"),
    access: sourced("Resort", whistling),
    tournaments: [
      sourced("PGA Championship", "https://www.kohlerwisconsin.com/golf/whistling-straits", "Straits Course · 2004, 2010, 2015"),
      sourced("Ryder Cup", "https://www.rydercup.com/history/2021", "Straits Course · Played in 2021"),
    ],
  },
  "erin-hills-wi": {
    website: "https://erinhills.com/golf/",
    designer: sourced("Michael Hurdzan, Dana Fry and Ron Whitten", "https://erinhills.com/golf/"),
    access: sourced("Public", "https://erinhills.com/resources/faqs/"),
    tournaments: [
      sourced("U.S. Open", "https://erinhills.com/championships/", "2017"),
      sourced("U.S. Women’s Open", "https://erinhills.com/championships/", "2025"),
    ],
  },
  "chambers-bay-golf-course-wa": {
    website: chambers,
    designer: sourced("Robert Trent Jones Jr.", chambers + "golf/"),
    access: sourced("Public", chambers + "golf/", "Walking only"),
    tournaments: [
      sourced("U.S. Open", chambers + "2015-u-s-open-championship/", "2015"),
      sourced("U.S. Amateur", chambers, "2010"),
      sourced("U.S. Women’s Amateur", chambers, "2022"),
    ],
  },
  "bethpage-black-ny": {
    website: bethpage,
    designer: sourced("A. W. Tillinghast", bethpage),
    access: sourced("Public", bethpage),
    tournaments: [
      sourced("U.S. Open", bethpage, "2002, 2009"),
      sourced("PGA Championship", "https://www.pgachampionship.com/history", "2019"),
      sourced("Ryder Cup", "https://www.rydercup.com/news-media/sunday-singles-match-recaps-europe-united-states-bethpage", "2025"),
    ],
  },
  "oak-hill-country-club-east-course-ny": {
    website: "https://oakhillcc.com/",
    designer: sourced("Donald Ross", oakHill),
    access: sourced("Private", "https://oakhillcc.com/guests/", "Members and guests"),
    tournaments: [
      sourced("PGA Championship", oakHill, "1980, 2003, 2013, 2023"),
      sourced("U.S. Open", "https://www.usga.org/content/usga/home-page/media/online-media-center/usga-records/u-s--open-results--1895-to-present.html", "1956, 1968, 1989"),
      sourced("Ryder Cup", oakHill, "1995"),
    ],
  },
  "oakmont-country-club-pa": {
    designer: sourced("Henry C. Fownes", oakmont),
    access: sourced("Private", "https://www.oakmont-countryclub.org/files/OCC%20-%20Guest%20Information%202022.pdf", "Members and guests"),
    tournaments: [sourced("U.S. Open", oakmont, "Ten times through 2025")],
  },
  "augusta-national-golf-club-ga": {
    designer: sourced("Alister MacKenzie with Bobby Jones", "https://www.usga.org/content/usga/home-page/articles/2010/04/us-amateur-in-1929-at-pebble-beach-led-bob-jones-to-mackenzie-and-eventually-to-design-of-augusta-national-golf-club-2147486003.html"),
    tournaments: [sourced("Masters Tournament", "https://www.masters.com/")],
  },
  "riviera-country-club-ca": {
    website: "https://www.therivieracountryclub.com/",
    designer: sourced("George C. Thomas Jr. and William P. Bell", riviera),
    tournaments: [
      sourced("U.S. Open", riviera, "1948"),
      sourced("PGA Championship", riviera, "1983, 1995"),
      sourced("The Genesis Invitational", riviera, "PGA Tour"),
    ],
  },
  "winged-foot-golf-club-ny": {
    designer: sourced("A. W. Tillinghast", "https://www.usga.org/articles/2013/01/winged-foot-to-host-2020-us-open-21474853953.html"),
    tournaments: [
      sourced("U.S. Open", "https://www.usga.org/content/usga/home-page/media/online-media-center/usga-records/u-s--open-results--1895-to-present.html", "West Course · Six times through 2020"),
    ],
  },
  "merion-golf-club-east-pa": {
    designer: sourced("Hugh Wilson", "https://www.usga.org/content/usga/home-page/articles/2017/05/merion-to-host-curtis-cup-in-2022.html"),
    tournaments: [
      sourced("U.S. Open", "https://www.usga.org/content/usga/home-page/articles/2017/05/merion-to-host-curtis-cup-in-2022.html", "1934, 1950, 1971, 1981, 2013"),
    ],
  },
  "shinnecock-hills-golf-club-ny": {
    designer: sourced("William Flynn", "https://www.usga.org/content/usga/home-page/history/the-evolution-of-the-shinnecock-hills-golf-course.html", "Current layout"),
    tournaments: [
      sourced("U.S. Open", "https://www.usga.org/content/usga/home-page/media/online-media-center/usga-records/u-s--open-results--1895-to-present.html", "Six times through 2026"),
    ],
  },
  "los-angeles-country-club-ca": {
    designer: sourced("George C. Thomas Jr.", "https://www.pgatour.com/article/news/latest/2023/06/12/us-open-lacc-los-angeles-country-club-notebook-updates-major-championship-press-conferences", "North Course"),
    access: sourced("Private", "https://www.pgatour.com/article/news/latest/2023/06/12/us-open-lacc-los-angeles-country-club-notebook-updates-major-championship-press-conferences"),
    tournaments: [
      sourced("U.S. Open", "https://www.usga.org/content/usga/home-page/media/online-media-center/usga-records/u-s--open-results--1895-to-present.html", "North Course · 2023"),
    ],
  },
  "olympic-club-golf-course-ca": {
    designer: sourced("Sam Whiting", "https://www.usga.org/content/usga/home-page/articles/2016/02/2021-u-s--women-s-open-to-the-olympic-club.html", "Lake Course"),
    tournaments: [
      sourced("U.S. Open", "https://www.usga.org/content/usga/home-page/articles/2016/02/2021-u-s--women-s-open-to-the-olympic-club.html", "Lake Course · Five times through 2012"),
      sourced("U.S. Women’s Open", "https://www.usga.org/content/usga/home-page/championships/2020/u-s--women-s-open/2020-u-s--women-s-open-fast-facts.html", "Lake Course · 2021"),
    ],
  },
};

export function courseHistoryFor(slug: string) {
  return Object.hasOwn(courseHistory, slug) ? courseHistory[slug] : undefined;
}


export function courseDisplayName(slug: string, fallback: string) {
  return courseHistoryFor(slug)?.displayName ?? fallback;
}

export function courseWebsiteFor(slug: string, attributes: unknown): string | null {
  const editorial = courseHistoryFor(slug)?.website;
  if (editorial) return editorial;
  const website = (attributes as { website?: unknown } | null)?.website;
  if (typeof website !== "string") return null;
  try {
    const url = new URL(website.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}
