/**
 * The bundled place-pin directory: ships inside the app binary, so the map and
 * search work offline with zero network calls (flat-cost constraint).
 */
import raw from "../../assets/data/pins.json";
import { courseLayoutNames, reviewedExperienceStyleTags } from "./course-experiences";
import { courseDisplayName } from "./course-history";

export interface Pin {
  slug: string;
  name: string;
  lat: number;
  lng: number;
  region: string;
  /** Filter tags emitted by the ETL; keys match skin.pinFilters. */
  tags: string[];
  city: string | null;
}

type Tuple = [string, string, number, number, string, string[]?, (string | null)?];

/**
 * Pin files built before decision 0005 wrote the V1 setting signals under the
 * style keys ("coastal" = within 3 km of the coast, "desert" = arid climate,
 * "mountain" = 50 m+ rise). A pin with no DNA difficulty tag can't have a DNA
 * style, so on those pins the keys are translated to the setting keys the ETL
 * now emits. Pins carrying DNA (easy/moderate/hard) are already new-format.
 */
const LEGACY_SETTING: Record<string, string | null> = { coastal: "near-coast", desert: "arid", mountain: null };
const DNA_MARKERS = ["easy", "moderate", "hard"];
function normalizeTags(tags: string[]): string[] {
  if (tags.some((t) => DNA_MARKERS.includes(t))) return tags;
  const out: string[] = [];
  for (const t of tags) {
    const mapped = t in LEGACY_SETTING ? LEGACY_SETTING[t] : t;
    if (mapped && !out.includes(mapped)) out.push(mapped);
  }
  return out;
}

export const pins: Pin[] = (raw as Tuple[]).map(([slug, name, lat, lng, region, tags, city]) => ({
  slug,
  name: courseDisplayName(slug, name),
  lat,
  lng,
  region,
  tags: [...new Set([
    ...normalizeTags(tags ?? []),
    ...reviewedExperienceStyleTags(slug),
  ])],
  city: city ?? null,
}));

/** How many pins carry each tag — lets screens hide filters that would match nothing. */
export const countByTag: Record<string, number> = (() => {
  const c: Record<string, number> = {};
  for (const p of pins) for (const t of p.tags) c[t] = (c[t] ?? 0) + 1;
  return c;
})();

/**
 * Rating stored as 0-20 (half steps); shown as 0-10, one decimal only when
 * the value isn't a whole number. Canonical conversion — index.tsx (map
 * labels + search/preview badges), log.tsx, and place/[slug].tsx all read
 * off this so the number on the map matches the number everywhere else.
 */
export const formatRating = (r: number): string => (r / 2).toFixed(r % 2 ? 1 : 0);

/**
 * Builds the map/search GeoJSON. `ratings` is an optional slug -> 0-20
 * average, merged in as a `rating` property plus a precomputed `label`
 * (name, or "name · rating" for the small set of places that clear the
 * >=3-rating floor — see useRatedPlaces). Unrated places get name-only,
 * never a placeholder, since at launch that's the overwhelmingly common
 * case and it must look intentional, not broken.
 */
export function toGeoJSON(rows: Pin[], ratings?: Map<string, number>) {
  return {
    type: "FeatureCollection" as const,
    features: rows.map((p) => {
      const rating = ratings?.get(p.slug);
      return {
        type: "Feature" as const,
        id: p.slug,
        properties: {
          slug: p.slug,
          name: p.name,
          region: p.region,
          label: rating != null ? `${p.name} · ${formatRating(rating)}` : p.name,
          ...(rating != null ? { rating } : {}),
        },
        geometry: { type: "Point" as const, coordinates: [p.lng, p.lat] },
      };
    }),
  };
}

/** No-ratings baseline, built once at import time — the common case pre-launch. */
export const pinsGeoJSON = toGeoJSON(pins);

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]/g, "");

/**
 * In-memory course search over the 12.6k bundled pins: instant and offline.
 * See `rankPlaces` for how a query is matched (word by word across name,
 * city and state, typo-tolerant, "near this town").
 */
export function searchPins(query: string, limit = 20): Pin[] {
  return rankPlaces(query, limit).map((r) => r.pin);
}

// US state/territory name -> 2-letter code. Geography, not niche vocabulary —
// used to make "California" and "CA" both resolve to places *in* CA, rather
// than places merely *named* California.
const US_STATE_LIST: [name: string, code: string][] = [
  ["Alabama", "AL"], ["Alaska", "AK"], ["Arizona", "AZ"], ["Arkansas", "AR"],
  ["California", "CA"], ["Colorado", "CO"], ["Connecticut", "CT"], ["Delaware", "DE"],
  ["Florida", "FL"], ["Georgia", "GA"], ["Hawaii", "HI"], ["Idaho", "ID"],
  ["Illinois", "IL"], ["Indiana", "IN"], ["Iowa", "IA"], ["Kansas", "KS"],
  ["Kentucky", "KY"], ["Louisiana", "LA"], ["Maine", "ME"], ["Maryland", "MD"],
  ["Massachusetts", "MA"], ["Michigan", "MI"], ["Minnesota", "MN"], ["Mississippi", "MS"],
  ["Missouri", "MO"], ["Montana", "MT"], ["Nebraska", "NE"], ["Nevada", "NV"],
  ["New Hampshire", "NH"], ["New Jersey", "NJ"], ["New Mexico", "NM"], ["New York", "NY"],
  ["North Carolina", "NC"], ["North Dakota", "ND"], ["Ohio", "OH"], ["Oklahoma", "OK"],
  ["Oregon", "OR"], ["Pennsylvania", "PA"], ["Rhode Island", "RI"], ["South Carolina", "SC"],
  ["South Dakota", "SD"], ["Tennessee", "TN"], ["Texas", "TX"], ["Utah", "UT"],
  ["Vermont", "VT"], ["Virginia", "VA"], ["Washington", "WA"], ["West Virginia", "WV"],
  ["Wisconsin", "WI"], ["Wyoming", "WY"], ["District of Columbia", "DC"],
];

/** Full state/territory name (normalized) -> 2-letter code. */
export const US_STATES: Record<string, string> = Object.fromEntries(
  US_STATE_LIST.map(([name, code]) => [norm(name), code]),
);
const CODE_TO_STATE_NAME: Record<string, string> = Object.fromEntries(
  US_STATE_LIST.map(([name, code]) => [code, name]),
);

/** Centre of a state's courses (average of its pins), for "start from my home state". */
export function regionCentre(code: string): { lat: number; lng: number } | null {
  let n = 0, lat = 0, lng = 0;
  for (const p of pins) if (p.region === code) { n++; lat += p.lat; lng += p.lng; }
  return n ? { lat: lat / n, lng: lng / n } : null;
}

/** "CA" -> "California" (falls back to the code). */
export const stateName = (code: string): string => CODE_TO_STATE_NAME[code] ?? code;

/** A filter chip supplied by the active skin (skin.pinFilters), kept minimal so this file never imports a skin. */
export interface PinFilterOption {
  key: string;
  label: string;
}

export type SearchResult =
  | { kind: "place"; pin: Pin }
  | { kind: "city"; city: string; region: string; count: number; lat: number; lng: number }
  | { kind: "region"; region: string; regionName: string; count: number; lat: number; lng: number }
  | { kind: "tag"; key: string; label: string; count: number };

export interface SearchAllOptions {
  limit?: number;
  /** Filter chips to match against, e.g. skin.pinFilters — the caller supplies them so this module stays niche-agnostic. */
  tags?: PinFilterOption[];
}

interface CityEntry {
  city: string;
  region: string;
  count: number;
  lat: number;
  lng: number;
}
interface RegionEntry {
  count: number;
  lat: number;
  lng: number;
}

// Lazy, memoized indexes: built once on first search, not at import time
// (the pin array is 12.6k rows and most screens never search).
let cityIndex: Map<string, CityEntry> | null = null;
let regionIndex: Map<string, RegionEntry> | null = null;
let tagCounts: Map<string, number> | null = null;
// Fuzzy-match prefilter: cities bucketed by first letter of their normalized
// name, so a typo pass only ever scans the ~1/26th of the 7.7k-city index
// that could plausibly match (see searchAll's fuzzy fallback).
let cityByFirstLetter: Map<string, CityEntry[]> | null = null;

function ensureIndexes() {
  if (cityIndex && regionIndex && tagCounts && cityByFirstLetter) return;
  const cities = new Map<string, { city: string; region: string; count: number; sumLat: number; sumLng: number }>();
  const regions = new Map<string, { count: number; sumLat: number; sumLng: number }>();
  const tags = new Map<string, number>();
  for (const p of pins) {
    if (p.city) {
      const key = `${norm(p.city)}|${p.region}`;
      const e = cities.get(key);
      if (e) {
        e.count++;
        e.sumLat += p.lat;
        e.sumLng += p.lng;
      } else {
        cities.set(key, { city: p.city, region: p.region, count: 1, sumLat: p.lat, sumLng: p.lng });
      }
    }
    const r = regions.get(p.region);
    if (r) {
      r.count++;
      r.sumLat += p.lat;
      r.sumLng += p.lng;
    } else {
      regions.set(p.region, { count: 1, sumLat: p.lat, sumLng: p.lng });
    }
    for (const t of p.tags) tags.set(t, (tags.get(t) ?? 0) + 1);
  }
  cityIndex = new Map(
    [...cities].map(([key, v]) => [
      key,
      { city: v.city, region: v.region, count: v.count, lat: v.sumLat / v.count, lng: v.sumLng / v.count },
    ]),
  );
  regionIndex = new Map(
    [...regions].map(([region, v]) => [
      region,
      { count: v.count, lat: v.sumLat / v.count, lng: v.sumLng / v.count },
    ]),
  );
  tagCounts = tags;

  const byLetter = new Map<string, CityEntry[]>();
  for (const entry of cityIndex.values()) {
    const letter = norm(entry.city).charAt(0);
    if (!letter) continue;
    const bucket = byLetter.get(letter);
    if (bucket) bucket.push(entry);
    else byLetter.set(letter, [entry]);
  }
  cityByFirstLetter = byLetter;
}

/**
 * Levenshtein edit distance, capped at `max`: bails out (returns `max + 1`)
 * as soon as every cell in a row exceeds `max`, since no later cell can then
 * come back under the cap. Candidates are pre-filtered by first letter and
 * length window before this ever runs, so in practice it's called on a
 * couple dozen short strings per keystroke, not the full index.
 */
function boundedEditDistance(a: string, b: string, max: number): number {
  // Optimal string alignment: like Levenshtein, but swapping two neighbouring
  // letters ("pebel" → "peble") costs one edit, the commonest typo on a phone.
  const al = a.length;
  const bl = b.length;
  if (Math.abs(al - bl) > max) return max + 1;
  let prev2: number[] = [];
  let prevRow = new Array<number>(bl + 1);
  for (let j = 0; j <= bl; j++) prevRow[j] = j;
  for (let i = 1; i <= al; i++) {
    const curRow = new Array<number>(bl + 1);
    curRow[0] = i;
    let rowMin = curRow[0];
    for (let j = 1; j <= bl; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      let v = Math.min(curRow[j - 1]! + 1, prevRow[j]! + 1, prevRow[j - 1]! + cost);
      if (i > 1 && j > 1 && a.charCodeAt(i - 1) === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === b.charCodeAt(j - 1))
        v = Math.min(v, prev2[j - 2]! + 1);
      curRow[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prevRow;
    prevRow = curRow;
  }
  return prevRow[bl]!;
}

/**
 * Max edit distance allowed for a fuzzy candidate, scaled to query length so
 * a short query can't match half the index: at 4-6 chars a single edit is
 * already ~15-25% of the string, so 1 is the ceiling before noise takes
 * over; at 7+ chars two edits stays in roughly the same proportional range
 * (e.g. 2/9 for "Scotsdale" vs "Scottsdale") while covering realistic
 * double-letter/transposition typos like "Pebbel" -> "Pebble".
 */
function fuzzyMaxDistance(qLen: number): number {
  return qLen <= 6 ? 1 : 2;
}

/**
 * Ranks and caps fuzzy candidates, then applies a "more prominent than what
 * we already found" gate: if the exact/prefix pass already matched a real
 * place, a same-distance fuzzy alternative is only worth surfacing when it's
 * a bigger/more-established place than that match (higher pin count). This
 * is what tells "Scotsdale" (typo, a 1-pin town) apart from "Scottsdale"
 * (correct, a 33-pin destination) without ever showing a count to the user:
 * the typo surfaces the bigger place as a fallback suggestion, but typing
 * the bigger place correctly doesn't dredge up the obscure same-ish-named
 * town as noise. When nothing matched at all (existingMaxCount 0), any
 * in-bound candidate is fair game.
 */
function pickFuzzyMatches<T extends { count: number }>(
  candidates: { entry: T; dist: number }[],
  existingMaxCount: number,
  limit: number,
): T[] {
  const pool = existingMaxCount > 0 ? candidates.filter((c) => c.entry.count > existingMaxCount) : candidates;
  pool.sort((a, b) => a.dist - b.dist || b.entry.count - a.entry.count);
  return pool.slice(0, limit).map((c) => c.entry);
}


// ---------------------------------------------------------------- course search engine

/**
 * Word forms folded to one spelling on BOTH sides, so "Saint Andrews" finds
 * "St. Andrews" and "Mt Snow" finds "Mount Snow".
 */
const CANON: Record<string, string> = { saint: "st", mount: "mt", fort: "ft", center: "centre" };
/** Query-only shorthands for places golfers abbreviate. */
const QUERY_ALIAS: Record<string, string[]> = {
  sf: ["san", "francisco"],
  nyc: ["new", "york"],
  slc: ["salt", "lake", "city"],
  lv: ["las", "vegas"],
  cc: ["country", "club"],
  gc: ["golf", "club"],
  gcc: ["golf", "country", "club"],
  ctry: ["country"],
  muni: ["municipal"],
};
/**
 * Shorthands with two readings: the query is tried both ways and the better
 * match wins ("la" = Louisiana's code, or Los Angeles; "trump la" → Trump
 * National Los Angeles, "baton rouge la" → Louisiana).
 */
const AMBIGUOUS: Record<string, string[]> = { la: ["los", "angeles"], vegas: ["las", "vegas"], philly: ["philadelphia"] };
/**
 * Generic words: they help ranking when they match but are never required,
 * so "talega golf course" still finds "Talega Golf Club".
 */
const STOPWORDS = new Set([
  "golf", "course", "courses", "club", "country", "the", "at", "of", "and", "in", "near", "around", "by", "resort",
]);

/** Lowercase, strip accents and punctuation ("St." → "st", "O'Neil" → "oneil"), split, fold word forms. */
export function searchTokens(s: string): string[] {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/['’.]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map((t) => CANON[t] ?? t);
}

interface PinIx {
  pin: Pin;
  name: string[];
  nameStr: string;
  nameCompact: string;
  layouts: string[][];
  city: string[];
  cityStr: string;
  stateWords: string[];
}
interface CityCentre {
  city: string;
  cityStr: string;
  region: string;
  lat: number;
  lng: number;
  count: number;
}
let pinIx: PinIx[] | null = null;
/** "san clemente" → every same-named town (one per state), for the "near this town" match. */
let citiesByName: Map<string, CityCentre[]> | null = null;
/** "new york" → "NY": full state names as token strings. */
let stateByWords: Map<string, string> | null = null;

function ensureSearchIndex() {
  if (pinIx && citiesByName && stateByWords) return;
  pinIx = pins.map((p) => {
    const name = searchTokens(p.name);
    const city = p.city ? searchTokens(p.city) : [];
    return {
      pin: p,
      name,
      nameStr: name.join(" "),
      nameCompact: name.join(""),
      layouts: courseLayoutNames(p.slug).map(searchTokens),
      city,
      cityStr: city.join(" "),
      stateWords: searchTokens(CODE_TO_STATE_NAME[p.region] ?? ""),
    };
  });
  const acc = new Map<string, { city: string; cityStr: string; region: string; sLat: number; sLng: number; n: number }>();
  for (const ix of pinIx) {
    if (!ix.cityStr) continue;
    const key = `${ix.cityStr}|${ix.pin.region}`;
    const e = acc.get(key);
    if (e) {
      e.sLat += ix.pin.lat;
      e.sLng += ix.pin.lng;
      e.n++;
    } else acc.set(key, { city: ix.pin.city!, cityStr: ix.cityStr, region: ix.pin.region, sLat: ix.pin.lat, sLng: ix.pin.lng, n: 1 });
  }
  citiesByName = new Map();
  for (const e of acc.values()) {
    const c: CityCentre = { city: e.city, cityStr: e.cityStr, region: e.region, lat: e.sLat / e.n, lng: e.sLng / e.n, count: e.n };
    const list = citiesByName.get(e.cityStr);
    if (list) list.push(c);
    else citiesByName.set(e.cityStr, [c]);
  }
  stateByWords = new Map(US_STATE_LIST.map(([name, code]) => [searchTokens(name).join(" "), code]));
}

export const kmBetween = (aLat: number, aLng: number, bLat: number, bLng: number) => {
  const dy = (aLat - bLat) * 111;
  const dx = (aLng - bLng) * 111 * Math.cos(((aLat + bLat) / 2) * (Math.PI / 180));
  return Math.sqrt(dx * dx + dy * dy);
};

/** Courses this far from a named town's centre count as "near" it (towns sprawl; pins carry the postal town). */
const NEAR_KM = 30;

/** How well one query word matches one field's words: exact > prefix > inside a word > typo. */
function wordScore(q: string, words: string[], w: [exact: number, prefix: number, infix: number, typo: number], fuzzy: boolean): number {
  let best = 0;
  const maxD = q.length <= 5 ? 1 : 2;
  for (const t of words) {
    if (t === q) return w[0];
    if (t.startsWith(q)) best = Math.max(best, w[1]);
    else if (q.length >= 3 && t.includes(q)) best = Math.max(best, w[2]);
    else if (fuzzy && best === 0 && q.length >= 4 && t.charCodeAt(0) === q.charCodeAt(0)) {
      // compare with the whole word and with its same-length prefix, so a typo
      // in a short or half-typed word ("pebel" ~ "pebbl…") still lands
      const d = Math.min(
        boundedEditDistance(q, t, maxD),
        t.length > q.length ? boundedEditDistance(q, t.slice(0, q.length), maxD) : maxD + 1,
      );
      if (d <= maxD) best = Math.max(best, w[3]);
    }
  }
  return best;
}

interface Reading {
  /** Words that must each match the course (name, city or state). */
  words: string[];
  /** Optional generic words — a bonus when present. */
  extras: string[];
  region?: string;
  towns?: CityCentre[];
}

/**
 * Splits a query into what-to-match and where: a trailing state ("… ca",
 * "… north carolina") and a leading or trailing town name ("talega san
 * clemente", "san diego torrey pines"). Returns null when no place was found.
 */
function readLocation(tokens: string[]): Reading | null {
  let toks = tokens;
  let region: string | undefined;
  for (let n = Math.min(3, toks.length); n >= 1 && !region; n--) {
    const tail = toks.slice(-n).join(" ");
    const code = n === 1 && toks.length >= 2 && tail.length === 2 ? tail.toUpperCase() : null;
    const hit = stateByWords!.get(tail) ?? (code && CODE_TO_STATE_NAME[code] ? code : undefined);
    if (hit) {
      region = hit;
      toks = toks.slice(0, -n);
    }
  }
  let towns: CityCentre[] | undefined;
  const tryTown = (part: string[]) => {
    const name = part.join(" ");
    if (name.length < 3) return undefined;
    const all = citiesByName!.get(name);
    const list = all?.filter((c) => !region || c.region === region);
    return list && list.length ? list : undefined;
  };
  for (let n = Math.min(4, toks.length); n >= 1 && !towns; n--) {
    const tail = tryTown(toks.slice(-n));
    if (tail) {
      towns = tail;
      toks = toks.slice(0, -n);
      break;
    }
    const head = toks.length > n ? tryTown(toks.slice(0, n)) : undefined;
    if (head) {
      towns = head;
      toks = toks.slice(n);
    }
  }
  if (!region && !towns) return null;
  const words = toks.filter((t) => !STOPWORDS.has(t));
  return { words, extras: toks.filter((t) => STOPWORDS.has(t)), region, towns };
}

/**
 * Ranks courses for a free-text query, comprehensively:
 * - word by word, in any order, across course name, town and state
 *   ("harding park sf", "pines torrey", "talega san clemente", "pebble ca");
 * - partial words ("tal", "pebb bea") and words inside names ("arding");
 * - typo-tolerant when the exact pass finds little ("pebel beach", "scotsdale");
 * - "near this town": a named town also matches courses within ~30 km, since
 *   a course's postal town isn't always the town golfers say
 *   ("riviera los angeles" → Riviera CC, Pacific Palisades);
 * - generic words (golf, club, course, the…) and shorthands (cc, gc, sf, st/saint) are understood.
 */
export function rankPlaces(query: string, limit = 20): { pin: Pin; score: number }[] {
  const base = searchTokens(query).flatMap((t) => QUERY_ALIAS[t] ?? [t]);
  if (!base.length || base.join("").length < 2) return [];
  ensureSearchIndex();
  // One variant per reading of an ambiguous shorthand; keep each course's best score.
  const variants = [base];
  if (base.length >= 2 && base.some((t) => AMBIGUOUS[t]))
    variants.push(base.flatMap((t) => AMBIGUOUS[t] ?? [t]));
  const merge = (fuzzy: boolean) => {
    const best = new Map<string, { pin: Pin; score: number }>();
    for (const v of variants)
      for (const r of rankTokens(v, fuzzy)) {
        const prev = best.get(r.pin.slug);
        if (!prev || r.score > prev.score) best.set(r.pin.slug, r);
      }
    return best;
  };
  const found = merge(false);
  if (found.size < 8) {
    // Typo pass. When real matches exist, typo matches must come close to the
    // best of them, so "riviera la" doesn't trail off into "River Lakes".
    let top = 0;
    for (const f of found.values()) top = Math.max(top, f.score);
    for (const f of merge(true).values()) {
      const score = f.score - 3;
      if (!found.has(f.pin.slug) && (top === 0 || score >= top * 0.75)) found.set(f.pin.slug, { ...f, score });
    }
  }
  return [...found.values()]
    .sort((a, b) => b.score - a.score || a.pin.name.length - b.pin.name.length)
    .slice(0, limit);
}

function rankTokens(tokens: string[], fuzzy: boolean): { pin: Pin; score: number }[] {

  const meaningful = tokens.filter((t) => !STOPWORDS.has(t));
  const plain: Reading = meaningful.length
    ? { words: meaningful, extras: tokens.filter((t) => STOPWORDS.has(t)) }
    : { words: tokens, extras: [] };
  const located = readLocation(tokens);
  const readings = located ? [plain, located] : [plain];
  const phrase = tokens.join(" ");
  const compact = tokens.join("");

  const run = (fuzzy: boolean) => {
    const out: { pin: Pin; score: number }[] = [];
    for (const ix of pinIx!) {
      let best = 0;
      for (const r of readings) {
        let score = 0;
        if (r.region && ix.pin.region !== r.region) continue;
        if (r.towns) {
          let loc = 0;
          for (const t of r.towns) {
            if (t.region !== ix.pin.region && r.region) continue;
            // A query that is only a place ("courses in monterey") means "in
            // that town", so in-town courses outrank names merely containing it.
            const inTown = r.words.length ? 9 : 13;
            if (ix.cityStr === t.cityStr && ix.pin.region === t.region) loc = Math.max(loc, inTown);
            else {
              const km = kmBetween(ix.pin.lat, ix.pin.lng, t.lat, t.lng);
              if (km <= NEAR_KM) loc = Math.max(loc, inTown - 2 - km / 6);
            }
          }
          if (!loc) continue;
          score += loc;
        } else if (r.region) score += 3;
        let ok = true;
        for (const q of r.words) {
          const s =
            Math.max(
              wordScore(q, ix.name, [10, 7, 4, 3], fuzzy),
              ...ix.layouts.map((layout) => wordScore(q, layout, [10, 7, 4, 3], fuzzy)),
              wordScore(q, ix.city, [6, 5, 0, 2], fuzzy),
              tokens.length >= 2 && q.length === 2 && q.toUpperCase() === ix.pin.region ? 4 : 0,
              q.length >= 4 ? wordScore(q, ix.stateWords, [4, 4, 0, 0], false) : 0,
            ) || (q.length >= 5 && ix.nameCompact.includes(q) ? 4 : 0);
          if (!s) {
            ok = false;
            break;
          }
          score += s;
        }
        if (!ok) continue;
        for (const q of r.extras) if (ix.name.includes(q)) score += 1;
        if (score > best) best = score;
      }
      if (!best) continue;
      // whole-phrase bonuses: the name starts with / contains what was typed
      if (ix.nameStr.startsWith(phrase) || ix.layouts.some((layout) => layout.join(" ").startsWith(phrase))) best += 12;
      else if (ix.nameStr.includes(phrase)) best += 6;
      else if (compact.length >= 5 && ix.nameCompact.includes(compact)) best += 4;
      best -= ix.name.length * 0.2; // shorter, more specific names first on ties
      out.push({ pin: ix.pin, score: best });
    }
    return out;
  };

  return run(fuzzy);
}

/** The town a query names, if any ("talega san clemente" → San Clemente, CA), for a "courses in …" row. */
function namedTown(query: string): CityCentre | null {
  ensureSearchIndex();
  const tokens = searchTokens(query).flatMap((t) => QUERY_ALIAS[t] ?? [t]);
  const r = readLocation(tokens);
  if (!r?.towns || r.words.length) return null;
  return [...r.towns].sort((a, b) => b.count - a.count)[0] ?? null;
}

/** Exact cities, including every state for a shared name and optional state qualifiers. */
export function exactCities(query: string): (CityCentre & { kind: "city" })[] {
  if (query.trim().length < 2) return [];
  ensureSearchIndex();
  const tokens = searchTokens(query).flatMap((token) => QUERY_ALIAS[token] ?? [token]);
  const direct = citiesByName!.get(tokens.join(" "));
  const reading = direct ? null : readLocation(tokens);
  const cities = direct ?? (reading?.region && !reading.words.length && !reading.extras.length
    ? reading.towns : undefined);
  return [...(cities ?? [])]
    .sort((a, b) => b.count - a.count || a.region.localeCompare(b.region))
    .map((city) => ({ kind: "city", ...city }));
}

/**
 * Typed, ranked search over places, cities, US states/territories, and the
 * caller's filter chips — offline, no fuzzy-match library. Fixes three
 * complaints in one pass: a state name (or its 2-letter code) resolves to
 * places *in* that state rather than places merely named after it; a
 * character/terrain word resolves to the matching filter chip; and a short
 * (2-char) query no longer floods the list with name-substring noise, since
 * the weak "name includes" match only kicks in at 3+ characters.
 *
 * Ranking: exact region/city matches first, then places whose name starts
 * with the query, then the remaining (prefix) city/region/tag matches, then
 * places whose name merely contains the query. City/region/tag entries are
 * capped (3/2/2 by default) so places still dominate the list.
 */
export function searchAll(query: string, opts: SearchAllOptions = {}): SearchResult[] {
  const limit = opts.limit ?? 20;
  const raw = query.trim();
  const q = norm(raw);
  if (q.length < 2) return [];
  ensureIndexes();

  const exact: SearchResult[] = [];
  const rest: SearchResult[] = [];
  const fuzzy: SearchResult[] = [];

  // --- region: exact 2-letter code, exact full name, or a >=4-char name prefix ---
  const codeQuery = raw.toUpperCase();
  const regionRows = [...regionIndex!.entries()].sort((a, b) => b[1].count - a[1].count);
  let regionCount = 0;
  let regionMaxCount = 0;
  const matchedRegionCodes = new Set<string>();
  for (const [region, v] of regionRows) {
    if (regionCount >= 2) break;
    const regionName = CODE_TO_STATE_NAME[region] ?? region;
    const nameNorm = norm(regionName);
    const isExactCode = codeQuery.length === 2 && codeQuery === region;
    const isExactName = nameNorm === q;
    const isPrefix = q.length >= 4 && nameNorm.startsWith(q);
    if (!isExactCode && !isExactName && !isPrefix) continue;
    const entry: SearchResult = { kind: "region", region, regionName, count: v.count, lat: v.lat, lng: v.lng };
    if (isExactCode || isExactName) exact.push(entry);
    else rest.push(entry);
    matchedRegionCodes.add(region);
    regionMaxCount = Math.max(regionMaxCount, v.count);
    regionCount++;
  }

  // --- city: name startsWith query, >=2 chars ---
  const cityRows = [...cityIndex!.entries()].sort((a, b) => b[1].count - a[1].count);
  let cityCount = 0;
  let cityMaxCount = 0;
  const matchedCityKeys = new Set<string>();
  for (const [key, v] of cityRows) {
    if (cityCount >= 3) break;
    const nameNorm = norm(v.city);
    if (!nameNorm.startsWith(q)) continue;
    const entry: SearchResult = { kind: "city", city: v.city, region: v.region, count: v.count, lat: v.lat, lng: v.lng };
    if (nameNorm === q) exact.push(entry);
    else rest.push(entry);
    matchedCityKeys.add(key);
    cityMaxCount = Math.max(cityMaxCount, v.count);
    cityCount++;
  }

  // --- fuzzy fallback: only when the exact/prefix pass left room under the
  // per-kind cap, and only once the query is long enough (>=4 chars) that an
  // edit-distance match means something. See fuzzyMaxDistance and
  // pickFuzzyMatches for the thresholds and the "more prominent than what we
  // already found" gate that keeps a correctly-typed query from dredging up
  // an obscure same-ish-named place as noise.
  if (q.length >= 4) {
    const maxDist = fuzzyMaxDistance(q.length);

    if (regionCount < 2) {
      const regionCandidates: { entry: RegionEntry & { region: string; regionName: string }; dist: number }[] = [];
      for (const [region, v] of regionIndex!) {
        if (matchedRegionCodes.has(region)) continue;
        const regionName = CODE_TO_STATE_NAME[region] ?? region;
        const nameNorm = norm(regionName);
        if (Math.abs(nameNorm.length - q.length) > maxDist) continue;
        const dist = boundedEditDistance(q, nameNorm, maxDist);
        if (dist <= maxDist) regionCandidates.push({ entry: { ...v, region, regionName }, dist });
      }
      for (const entry of pickFuzzyMatches(regionCandidates, regionMaxCount, 2 - regionCount)) {
        fuzzy.push({ kind: "region", region: entry.region, regionName: entry.regionName, count: entry.count, lat: entry.lat, lng: entry.lng });
      }
    }

    if (cityCount < 3) {
      const letter = q.charAt(0);
      const bucket = cityByFirstLetter!.get(letter) ?? [];
      const cityCandidates: { entry: CityEntry; dist: number }[] = [];
      for (const v of bucket) {
        const nameNorm = norm(v.city);
        const key = `${nameNorm}|${v.region}`;
        if (matchedCityKeys.has(key) || nameNorm.startsWith(q)) continue;
        if (Math.abs(nameNorm.length - q.length) > maxDist) continue;
        const dist = boundedEditDistance(q, nameNorm, maxDist);
        if (dist <= maxDist) cityCandidates.push({ entry: v, dist });
      }
      for (const entry of pickFuzzyMatches(cityCandidates, cityMaxCount, 3 - cityCount)) {
        fuzzy.push({ kind: "city", city: entry.city, region: entry.region, count: entry.count, lat: entry.lat, lng: entry.lng });
      }
    }
  }

  // --- tag: caller-supplied filter label startsWith query, >=3 chars ---
  if (q.length >= 3 && opts.tags) {
    const tagRows = opts.tags
      .map((f) => ({ f, count: tagCounts!.get(f.key) ?? 0 }))
      .filter(({ f, count }) => count > 0 && norm(f.label).startsWith(q))
      .sort((a, b) => b.count - a.count);
    let tagCount = 0;
    for (const { f, count } of tagRows) {
      if (tagCount >= 2) break;
      rest.push({ kind: "tag", key: f.key, label: f.label, count });
      tagCount++;
    }
  }

  // --- a town named inside a longer query ("courses san clemente ca"): offer its row first ---
  const town = namedTown(raw);
  if (town) {
    const c = cityIndex!.get(`${norm(town.city)}|${town.region}`);
    if (c && !exact.some((e) => e.kind === "city" && e.city === c.city && e.region === c.region)) {
      for (let i = rest.length - 1; i >= 0; i--) {
        const e = rest[i]!;
        if (e.kind === "city" && e.city === c.city && e.region === c.region) rest.splice(i, 1);
      }
      exact.push({ kind: "city", city: c.city, region: c.region, count: c.count, lat: c.lat, lng: c.lng });
    }
  }

  // --- places: the ranked course engine; strong name matches lead the list ---
  const ranked = rankPlaces(raw, limit);
  const strong: SearchResult[] = [];
  const weak: SearchResult[] = [];
  for (const r of ranked) (r.score >= 12 ? strong : weak).push({ kind: "place", pin: r.pin });

  return [...exact, ...strong, ...rest, ...fuzzy, ...weak].slice(0, limit);
}

export function nearest(lat: number, lng: number, limit = 25, candidates: readonly Pin[] = pins): Pin[] {
  const cosLat = Math.cos((lat * Math.PI) / 180);
  return [...candidates]
    .sort((a, b) => {
      const da = (a.lat - lat) ** 2 + ((a.lng - lng) * cosLat) ** 2;
      const db = (b.lat - lat) ** 2 + ((b.lng - lng) * cosLat) ** 2;
      return da - db;
    })
    .slice(0, limit);
}

export function nearestWithin(
  lat: number,
  lng: number,
  radiusKm: number,
  limit: number,
  candidates: readonly Pin[] = pins,
): Pin[] {
  return nearest(lat, lng, limit, candidates).filter((pin) => kmBetween(lat, lng, pin.lat, pin.lng) <= radiusKm);
}
