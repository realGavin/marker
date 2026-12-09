import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import type { OsmElement, PlaceRow } from "../types.js";
import { slugify, toRow } from "../transform.js";
import { withPlacesLock } from "../places-io.js";
import { overpass, type OverpassElement } from "./overpass.js";
import { normaliseOsmRef, type V2Args } from "./args.js";
import { LocalFrame, type LngLat, type Poly, type XY, type BBox, haversineM, polyCentroid, samplePolyline, distToPoly } from "./geo.js";

/**
 * Course bootstrap + OSM feature cache for the V2 pipeline.
 *
 * Overpass traffic per course (always sequential, cached on disk forever
 * unless --force):
 *   1. boundary: the leisure=golf_course way/relation with full geometry, plus
 *      the distance to the nearest natural=coastline within 1 km (a style
 *      signal: "coastal" means ≤ COASTAL_MAX_M, see below).
 *   2. admin (bootstrap only): `is_in(centroid)` → state (ISO3166-2) + city.
 *   3. features: every golf=*, natural=wood/water/tree, landuse=forest and
 *      water=* element in the boundary bbox + 300 m (the scene needs the pad).
 * Files: data/osm/{way|relation}-{id}.json.
 */

export const DATA = new URL("../../data/", import.meta.url).pathname;
const OSM_DIR = DATA + "osm/";
const PLACES_FILE = DATA + "places.json";

export const exists = (p: string) => access(p).then(() => true, () => false);

export async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T;
}
export async function writeJson(path: string, value: unknown, pretty = false): Promise<void> {
  await mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, pretty ? 1 : undefined));
}

async function readPlacesOrEmpty(): Promise<PlaceRow[]> {
  return (await exists(PLACES_FILE)) ? readJson<PlaceRow[]>(PLACES_FILE) : [];
}

// ---------------------------------------------------------------- OSM cache

interface OsmCache {
  ref: string;
  fetchedAt: string;
  boundary: OverpassElement;
  /** Coastline within COASTAL_MAX_M of the boundary. */
  coastal: boolean;
  /** Metres from the boundary to the nearest coastline vertex, null when none within 1 km. Absent in pre-2026-12-01 caches. */
  coastDistM?: number | null;
  admin?: { state: string | null; city: string | null };
  features?: OverpassElement[];
  featuresBBox?: BBox;
}

const cacheFile = (ref: string) => OSM_DIR + ref.replace("/", "-") + ".json";

/** True when the course's OSM data is already cached (lets `--all` runs avoid hammering Overpass). */
export async function hasOsmCache(row: PlaceRow): Promise<boolean> {
  const c = /^(way|relation)\/\d+$/.test(row.source_ref) ? await loadCache(row.source_ref) : null;
  return !!c?.features;
}

async function loadCache(ref: string): Promise<OsmCache | null> {
  return (await exists(cacheFile(ref))) ? readJson<OsmCache>(cacheFile(ref)) : null;
}

/**
 * A course counts as coastal only when the sea is right there. 1 km (the old
 * rule) labelled inland-feeling courses like TPC Harding Park "coastal", and the
 * AI overview render then invented a beach; 500 m keeps true seaside courses.
 */
export const COASTAL_MAX_M = 500;

function elementPoints(el: OverpassElement): LngLat[] {
  const pts: LngLat[] = [];
  for (const g of el.geometry ?? []) if (g) pts.push([g.lon, g.lat]);
  for (const m of el.members ?? []) for (const g of (m as { geometry?: ({ lat: number; lon: number } | null)[] }).geometry ?? []) if (g) pts.push([g.lon, g.lat]);
  return pts;
}

/** Nearest vertex-to-vertex distance (coastline ways are densely noded, so this is within metres of the true distance). */
function nearestDistM(a: LngLat[], b: LngLat[]): number | null {
  if (!a.length || !b.length) return null;
  const step = Math.max(1, Math.floor(a.length / 400));
  let best = Infinity;
  for (let i = 0; i < a.length; i += step) for (const q of b) best = Math.min(best, haversineM(a[i]!, q));
  return Number.isFinite(best) ? Math.round(best) : null;
}

async function fetchBoundary(ref: string): Promise<OsmCache> {
  const [type, id] = ref.split("/") as ["way" | "relation", string];
  const els = await overpass(
    `[out:json][timeout:90];
${type}(${id})->.c;
.c out geom;
way(around.c:1000)["natural"="coastline"];
out geom;`,
    `boundary ${ref}`,
  );
  const boundary = els.find((e) => e.type === type && String(e.id) === id);
  if (!boundary) throw new Error(`${ref}: not found in OSM`);
  if (boundary.tags?.leisure !== "golf_course") {
    console.warn(`${ref}: warning — element is not tagged leisure=golf_course (${JSON.stringify(boundary.tags ?? {})})`);
  }
  const coast = els.filter((e) => e.type === "way" && e.id !== boundary.id).flatMap(elementPoints);
  const coastDistM = nearestDistM(elementPoints(boundary), coast);
  const coastal = coastDistM != null && coastDistM <= COASTAL_MAX_M;
  return { ref, fetchedAt: new Date().toISOString(), boundary, coastal, coastDistM };
}

async function fetchAdmin(lat: number, lng: number): Promise<{ state: string | null; city: string | null }> {
  const els = await overpass(
    `[out:json][timeout:60];
is_in(${lat.toFixed(6)},${lng.toFixed(6)})->.a;
area.a["boundary"="administrative"]["admin_level"~"^(4|8)$"];
out tags;`,
    "is_in",
  );
  let state: string | null = null;
  let city: string | null = null;
  for (const e of els) {
    const t = e.tags ?? {};
    const iso = t["ISO3166-2"];
    if (t.admin_level === "4" && iso?.startsWith("US-")) state = iso.slice(3);
    if (t.admin_level === "8" && t.name && !city) city = t.name;
  }
  return { state, city };
}

async function fetchFeatures(cache: OsmCache): Promise<void> {
  const ring = boundaryPolygon(cache.boundary);
  const all = ring.outer.flat();
  if (!all.length) throw new Error(`${cache.ref}: boundary has no geometry`);
  const lat0 = all.reduce((s, p) => s + p[1], 0) / all.length;
  const padLat = 300 / 111_320;
  const padLng = 300 / (111_320 * Math.cos((lat0 * Math.PI) / 180));
  const bbox: BBox = [
    Math.min(...all.map((p) => p[0])) - padLng,
    Math.min(...all.map((p) => p[1])) - padLat,
    Math.max(...all.map((p) => p[0])) + padLng,
    Math.max(...all.map((p) => p[1])) + padLat,
  ];
  const b = `${bbox[1].toFixed(6)},${bbox[0].toFixed(6)},${bbox[3].toFixed(6)},${bbox[2].toFixed(6)}`;
  cache.features = await overpass(
    `[out:json][timeout:180];
(
  nwr["golf"](${b});
  nwr["natural"~"^(wood|water|tree|tree_row|scrub)$"](${b});
  nwr["landuse"="forest"](${b});
  nwr["water"](${b});
  nwr["leisure"="golf_course"](${b});
);
out geom;`,
    `features ${cache.ref}`,
  );
  cache.featuresBBox = bbox;
}

/** Load (fetching as needed) the OSM data for one course. */
export async function courseOsm(row: PlaceRow, force = false): Promise<Required<Omit<OsmCache, "admin">> & OsmCache> {
  const ref = row.source_ref;
  if (!/^(way|relation)\/\d+$/.test(ref)) throw new Error(`${row.slug}: source_ref ${ref} is not an OSM way/relation`);
  let cache = force ? null : await loadCache(ref);
  if (!cache) {
    cache = await fetchBoundary(ref);
    await writeJson(cacheFile(ref), cache);
  } else if (cache.coastDistM === undefined) {
    // Pre-distance cache: refresh only the (small) boundary query, keep features/admin.
    const fresh = await fetchBoundary(ref);
    cache = { ...cache, boundary: fresh.boundary, coastal: fresh.coastal, coastDistM: fresh.coastDistM };
    await writeJson(cacheFile(ref), cache);
  }
  if (!cache.features) {
    await fetchFeatures(cache);
    cache.fetchedAt = new Date().toISOString();
    await writeJson(cacheFile(ref), cache);
  }
  return cache as Required<Omit<OsmCache, "admin">> & OsmCache;
}

// ---------------------------------------------------------------- bootstrap

/** `--course <ref>`: fetch one course from Overpass and merge a PlaceRow into places.json. */
export async function bootstrapCourse(rawRef: string, force = false): Promise<PlaceRow> {
  const ref = normaliseOsmRef(rawRef);
  const existing = (await readPlacesOrEmpty()).find((r) => r.source_ref === ref);
  if (existing && !force) return existing;

  let cache = force ? null : await loadCache(ref);
  if (!cache) cache = await fetchBoundary(ref);
  const poly = boundaryPolygon(cache.boundary);
  const ring = poly.outer[0] ?? [];
  if (!ring.length) throw new Error(`${ref}: no geometry`);
  const frame = new LocalFrame({ lat: ring[0]![1], lng: ring[0]![0] });
  // area-weighted centroid of the largest outer ring
  const c = frame.toLngLat(polyCentroid(polyToXY(poly, frame)));
  if (!cache.admin) cache.admin = await fetchAdmin(c[1], c[0]);
  await writeJson(cacheFile(ref), cache);
  const state = cache.admin.state;
  if (!state) throw new Error(`${ref}: is_in found no US state for ${c[1]},${c[0]} — not a US course?`);

  const el: OsmElement = {
    type: cache.boundary.type as "way" | "relation",
    id: cache.boundary.id,
    center: { lat: c[1], lon: c[0] },
    tags: cache.boundary.tags,
  };
  const row = toRow(el, state);
  if (!row) throw new Error(`${ref}: unusable course (unnamed or filtered out by transform rules)`);
  if (!row.city && cache.admin.city) {
    row.city = cache.admin.city;
    row.attrs.cityApprox = true; // admin area containing the centroid, not an addr:city tag
  }

  return withPlacesLock("course-bootstrap", async () => {
    const rows = await readPlacesOrEmpty();
    const idx = rows.findIndex((r) => r.source_ref === ref);
    if (idx >= 0) {
      // keep the existing slug + any enrichment; refresh the source facts
      const prev = rows[idx]!;
      row.slug = prev.slug;
      row.attrs = { ...prev.attrs, ...row.attrs };
      rows[idx] = row;
    } else {
      // same slug rules as transform.assignSlugs: name-state, then +city, then +osm ref
      const used = new Set(rows.map((r) => r.slug));
      const base = `${slugify(row.name)}-${state.toLowerCase()}`;
      let slug = base;
      if (used.has(slug) && row.city) slug = `${base}-${slugify(row.city)}`;
      if (used.has(slug)) slug = `${base}-${ref.replace("/", "")}`;
      row.slug = slug;
      rows.push(row);
    }
    await writeJson(PLACES_FILE, rows);
    console.log(`course: ${ref} → ${row.slug} (${row.name}, ${row.city ?? "?"}, ${state}) merged into data/places.json`);
    return row;
  });
}

/** Resolve --slug/--course/--all into place rows. `--all` returns every row (callers filter by inputs). */
export async function selectCourses(args: V2Args): Promise<PlaceRow[]> {
  const picked: PlaceRow[] = [];
  for (const c of args.courses) picked.push(await bootstrapCourse(c, args.get("refetch") === "true"));
  const rows = await readPlacesOrEmpty();
  if (args.all) return rows;
  for (const s of args.slugs) {
    const r = rows.find((x) => x.slug === s);
    if (!r) throw new Error(`--slug ${s}: not in data/places.json (bootstrap it with --course <osm id>)`);
    if (!picked.some((p) => p.slug === r.slug)) picked.push(r);
  }
  if (!picked.length) throw new Error("select courses with --slug <slug> (repeatable), --course <osm way/relation id>, or --all");
  return picked;
}

// ---------------------------------------------------------------- geometry parsing

type Geom = ({ lat: number; lon: number } | null)[] | undefined;
const toLL = (g: Geom): LngLat[] => (g ?? []).filter((p): p is { lat: number; lon: number } => !!p).map((p) => [p.lon, p.lat]);

/** LngLat polygon (same shape as geo.Poly but in degrees). */
export interface LLPoly {
  outer: LngLat[][];
  inner: LngLat[][];
}

const same = (a: LngLat, b: LngLat) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;

/** Stitch multipolygon member ways into closed rings by matching endpoints. */
function assembleRings(segments: LngLat[][]): LngLat[][] {
  const pool = segments.filter((s) => s.length >= 2).map((s) => [...s]);
  const rings: LngLat[][] = [];
  while (pool.length) {
    let ring = pool.shift()!;
    let grew = true;
    while (!same(ring[0]!, ring[ring.length - 1]!) && grew) {
      grew = false;
      for (let i = 0; i < pool.length; i++) {
        const s = pool[i]!;
        const end = ring[ring.length - 1]!;
        if (same(s[0]!, end)) ring = ring.concat(s.slice(1));
        else if (same(s[s.length - 1]!, end)) ring = ring.concat([...s].reverse().slice(1));
        else if (same(s[s.length - 1]!, ring[0]!)) ring = s.concat(ring.slice(1));
        else if (same(s[0]!, ring[0]!)) ring = [...s].reverse().concat(ring.slice(1));
        else continue;
        pool.splice(i, 1);
        grew = true;
        break;
      }
    }
    if (ring.length >= 4) rings.push(ring);
  }
  return rings;
}

/** Polygon for a closed way or a multipolygon relation; null for open ways/nodes. */
export function elementPolygon(e: OverpassElement): LLPoly | null {
  if (e.type === "way") {
    const ring = toLL(e.geometry);
    if (ring.length < 4 || !same(ring[0]!, ring[ring.length - 1]!)) return null;
    return { outer: [ring], inner: [] };
  }
  if (e.type === "relation" && e.members) {
    const outer = assembleRings(e.members.filter((m) => m.type === "way" && m.role !== "inner").map((m) => toLL(m.geometry)));
    const inner = assembleRings(e.members.filter((m) => m.type === "way" && m.role === "inner").map((m) => toLL(m.geometry)));
    return outer.length ? { outer, inner } : null;
  }
  return null;
}

export function boundaryPolygon(e: OverpassElement): LLPoly {
  const p = elementPolygon(e);
  if (p) return p;
  // an unclosed course way: treat the line as a ring anyway
  const ring = toLL(e.geometry);
  return { outer: ring.length >= 3 ? [[...ring, ring[0]!]] : [], inner: [] };
}

export function polyToXY(p: LLPoly, f: LocalFrame): Poly {
  return { outer: p.outer.map((r) => r.map((q) => f.toXY(q))), inner: p.inner.map((r) => r.map((q) => f.toXY(q))) };
}

/** Representative point: node position, or polygon centroid, or line midpoint vertex. */
export function elementPoint(e: OverpassElement, f: LocalFrame): XY | null {
  if (e.type === "node" && e.lat != null && e.lon != null) return f.toXY([e.lon, e.lat]);
  const poly = elementPolygon(e);
  if (poly) {
    return polyCentroid(polyToXY(poly, f));
  }
  const line = toLL(e.geometry);
  if (line.length) return f.toXY(line[Math.floor(line.length / 2)]!);
  if (e.center) return f.toXY([e.center.lon, e.center.lat]);
  return null;
}

export const elementLine = (e: OverpassElement): LngLat[] => toLL(e.geometry);

// ---------------------------------------------------------------- course model

export interface CourseModel {
  row: PlaceRow;
  frame: LocalFrame;
  boundaryLL: LLPoly;
  boundary: Poly;
  coastal: boolean;
  features: OverpassElement[];
  /** golf=hole ways that belong to this course, tee→green. */
  holeWays: OverpassElement[];
  warnings: string[];
}

/**
 * Build the analysis model: local frame at the boundary centroid, and the
 * subset of golf=hole ways belonging to this course. A hole belongs when at
 * least half of its 10 m samples lie inside the course boundary or within
 * 40 m of it (holes often poke slightly past a hand-drawn boundary).
 */
export async function courseModel(row: PlaceRow, force = false): Promise<CourseModel> {
  const osm = await courseOsm(row, force);
  const boundaryLL = boundaryPolygon(osm.boundary);
  const frame = new LocalFrame({ lat: row.lat, lng: row.lng });
  const boundary = polyToXY(boundaryLL, frame);
  const warnings: string[] = [];
  const holeWays = osm.features.filter((e) => {
    if (e.type !== "way" || e.tags?.golf !== "hole") return false;
    const line = elementLine(e).map((p) => frame.toXY(p));
    if (line.length < 2) return false;
    const s = samplePolyline(line, 10);
    const inside = s.filter((q) => distToPoly(q.pt, boundary) <= 40).length;
    return inside / s.length >= 0.5;
  });
  return { row, frame, boundaryLL, boundary, coastal: osm.coastal, features: osm.features, holeWays, warnings };
}

export const llDist = haversineM;
