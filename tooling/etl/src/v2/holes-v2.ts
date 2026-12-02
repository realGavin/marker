import type { PlaceRow } from "../types.js";
import { courseModel, DATA, elementLine, elementPoint, elementPolygon, exists, polyToXY, readJson, writeJson } from "./course.js";
import { type V2Args } from "./args.js";
import { hasOsmCache, selectCourses } from "./course.js";
import { elevationFor } from "./terrain.js";
import {
  dist,
  distToPoly,
  M_TO_FT,
  M_TO_YD,
  polyCentroid,
  polylineLength,
  projectOnPolyline,
  type BBox,
  type LngLat,
  type Poly,
  type XY,
} from "./geo.js";

/**
 * `etl holes-v2` → data/holes/{slug}.json (contract §4.1 / §6).
 *
 * Rules (all from OSM, see course.ts for which ways belong to the course):
 *  - number   = integer `ref` of the golf=hole way (1..36); holes without a
 *               numeric ref are skipped (warning). Duplicate refs keep the
 *               first way and warn — usually two courses sharing a boundary.
 *  - par      = `par` tag (3..6) else null; handicap = `handicap` tag (1..36) else null.
 *  - length   = `dist` tag → yards (`lengthSource:'osm_dist'`). OSM documents
 *               `dist` in metres; an explicit unit suffix (yd/yards/m) is honoured.
 *               A dist that disagrees with the drawn line by > 35% is treated
 *               as a tagging error and the geometry length is used instead.
 *               Otherwise the line length (`'geometry'`).
 *  - tee      = first vertex of the hole line (the back tee by OSM convention).
 *  - green    = centroid of the golf=green polygon containing / nearest (≤ 30 m)
 *               the line's last vertex; else the last vertex itself.
 *  - tee boxes= golf=tee nodes/areas. Assigned to the hole whose first vertex
 *               is nearest, if ≤ 80 m. Unassigned boxes then get a second
 *               chance: ≤ 35 m laterally from the first 40% of a hole line
 *               (forward tees on long holes sit well ahead of the back tee).
 *               Every golf=hole line nearby competes, so tees of a dropped
 *               second course / neighbouring course are discarded. A numeric
 *               `ref` on a tee is read as its hole number and vetoes a
 *               mismatching assignment. A box more than 30 m BEHIND the hole
 *               line's first vertex (the back tee) is dropped as foreign.
 *               Name = `tee` | `name` | `colour` tag, else "Tee N"
 *               numbered back → front. Yards = distance tee → its projection on
 *               the hole line + remaining line length (scaled by dist/geometry
 *               when the hole has an OSM dist), i.e. derived.
 *  - elevations from the AWS Terrarium z15 mosaic (bilinear); elevChangeFt =
 *               tee − green (positive = tee above green).
 *  - tee sets = distinct *tagged* tee names; totalYds only when the name is
 *               present on every hole. Rating/slope are never in OSM → null.
 */

export interface HoleTeeOut {
  name: string;
  color: string | null;
  yards: number | null;
  lat: number;
  lng: number;
  elevM: number;
  tagged: boolean;
  osmRef: string;
}

export interface HoleOut {
  number: number;
  par: number | null;
  handicap: number | null;
  lengthYds: number;
  lengthSource: "osm_dist" | "geometry";
  geometryYds: number;
  osmRef: string;
  /** hole centreline tee→green, [lng, lat] */
  path: LngLat[];
  tee: { lat: number; lng: number };
  green: { lat: number; lng: number };
  greenSource: "osm_green" | "last_vertex";
  teeElevM: number;
  greenElevM: number;
  elevChangeFt: number;
  /** golf=bunker features ≤ 35 m from this hole's line (nearest hole wins); greenside = ≤ 40 m from the green centre. */
  bunkersGreenside: number;
  bunkersFairway: number;
  tees: HoleTeeOut[];
}

export interface TeeSetOut {
  name: string;
  color: string | null;
  totalYds: number | null;
  holes: number;
  rating: null;
  slope: null;
  source: "osm";
}

export interface HolesFile {
  version: 1;
  slug: string;
  name: string;
  osmRef: string;
  generatedAt: string;
  holeCount: number;
  parTotal: number | null;
  totalYds: number;
  /** Majority OSM leaf_type of woods/trees in the course area (prompt hint for renders), null when untagged. */
  leafType: "needleleaved" | "broadleaved" | "mixed" | null;
  holes: HoleOut[];
  teeSets: TeeSetOut[];
  warnings: string[];
}

export const holesPath = (slug: string) => `${DATA}holes/${slug}.json`;
export async function readHoles(slug: string): Promise<HolesFile | null> {
  return (await exists(holesPath(slug))) ? readJson<HolesFile>(holesPath(slug)) : null;
}

const COLOR_WORDS: Record<string, string> = {
  black: "#1a1a1a",
  blue: "#1f4fd1",
  white: "#f5f5f5",
  red: "#d12a2a",
  gold: "#d4a017",
  yellow: "#e8c80e",
  green: "#2e8b3a",
  silver: "#b8b8b8",
  orange: "#ee7a1c",
  purple: "#7b3fb5",
  copper: "#b8733a",
  tan: "#d2b48c",
  grey: "#8a8a8a",
  gray: "#8a8a8a",
  burgundy: "#7a1f2b",
  championship: "#1a1a1a",
};

function normColor(v: string | undefined): string | null {
  if (!v) return null;
  const s = v.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return "#" + [...s.slice(1)].map((c) => c + c).join("");
  return COLOR_WORDS[s] ?? null;
}

const titleCase = (s: string) => s.trim().replace(/\b\w/g, (c) => c.toUpperCase());

/** Parse an OSM `dist` value to metres (bare number = metres per the OSM golf schema). */
export function parseDistM(v: string | undefined): number | null {
  if (!v) return null;
  const m = v.trim().toLowerCase().match(/^([\d.]+)\s*(m|meters?|metres?|yd|yds|yards?|ft|feet)?$/);
  if (!m) return null;
  const n = Number.parseFloat(m[1]!);
  if (!Number.isFinite(n) || n <= 0) return null;
  const u = m[2] ?? "m";
  if (u.startsWith("y")) return n / M_TO_YD;
  if (u.startsWith("f")) return n / M_TO_FT;
  return n;
}

const intTag = (v: string | undefined, lo: number, hi: number): number | null => {
  const n = Number.parseInt(v ?? "", 10);
  return Number.isFinite(n) && n >= lo && n <= hi && String(n) === (v ?? "").trim() ? n : null;
};

const r6 = (n: number) => +n.toFixed(6);
const r1 = (n: number) => +n.toFixed(1);

/**
 * A boundary sometimes holds two courses (e.g. an 18 and a 9 sharing a
 * property) so refs repeat. When they do, group hole ways by a course label:
 * golf:course:name / golf:course / course / golf:links tags, or the hole's
 * `name` minus its number ("Fleming 7" → "Fleming"); unlabelled holes form
 * their own group. Keep the group whose label best matches the course name,
 * then the one with the most distinct refs; a labelled winner also takes
 * unlabelled holes whose ref is still free. Leftover duplicates go to
 * routeHoles().
 */
function pickHoleSet<T extends { tags?: Record<string, string> }>(ways: T[], courseName: string, warnings: string[]): T[] {
  const refs = ways.map((w) => w.tags?.ref);
  if (new Set(refs).size === refs.length) return ways;
  const label = (w: T): string => {
    const t = w.tags ?? {};
    const l = t["golf:course:name"] ?? t["golf:course"] ?? t.course ?? t["golf:links"] ?? t.name?.replace(/[\s#-]*\d+\s*$/, "");
    return l?.trim() ?? "";
  };
  const groups = new Map<string, T[]>();
  for (const w of ways) {
    const l = label(w);
    (groups.get(l) ?? groups.set(l, []).get(l)!).push(w);
  }
  if (groups.size < 2) return ways;
  const words = new Set(courseName.toLowerCase().split(/\W+/).filter((x) => x.length > 2 && !["golf", "course", "club", "the", "tpc"].includes(x)));
  const score = (l: string, g: T[]) =>
    l.toLowerCase().split(/\W+/).filter((x) => words.has(x)).length * 100 + new Set(g.map((w) => w.tags?.ref)).size;
  const [bestLabel, best] = [...groups.entries()].sort((a, b) => score(b[0], b[1]) - score(a[0], a[1]))[0]!;
  const taken = new Set(best.map((w) => w.tags?.ref));
  const extra = bestLabel ? (groups.get("") ?? []).filter((w) => !taken.has(w.tags?.ref)) : [];
  const keptN = best.length + extra.length;
  warnings.push(
    `duplicate hole refs: kept the ${bestLabel ? `"${bestLabel}"` : "unlabelled"} set (${keptN} holes), dropped ${ways.length - keptN} ` +
      `(${[...groups.keys()].filter((k) => k !== bestLabel).map((k) => k || "unlabelled").join(", ")})`,
  );
  return [...best, ...extra];
}

/**
 * Unlabelled duplicates (two courses in one boundary, e.g. an 18 + a 9 with
 * refs 1–9 twice): pick one way per ref so the round flows — a Viterbi pass
 * over refs in order minimising the walk from each green (line end) to the
 * next tee (line start). Unique refs anchor the choice.
 */
function routeHoles<W extends { number: number; el: { id: number }; line: XY[] }>(cands: W[], warnings: string[]): W[] {
  const refs = [...new Set(cands.map((c) => c.number))].sort((a, b) => a - b);
  const by = refs.map((r) => cands.filter((c) => c.number === r));
  if (by.every((g) => g.length === 1)) return by.map((g) => g[0]!);
  const start = (w: W) => w.line[0]!;
  const end = (w: W) => w.line[w.line.length - 1]!;
  let cost = by[0]!.map(() => 0);
  const back: number[][] = [by[0]!.map(() => -1)];
  for (let i = 1; i < by.length; i++) {
    const contiguous = refs[i] === refs[i - 1]! + 1;
    const next: number[] = [], bk: number[] = [];
    for (const cur of by[i]!) {
      let best = Infinity, arg = 0;
      by[i - 1]!.forEach((prev, j) => {
        const c = cost[j]! + (contiguous ? dist(end(prev), start(cur)) : 0);
        if (c < best) {
          best = c;
          arg = j;
        }
      });
      next.push(best);
      bk.push(arg);
    }
    cost = next;
    back.push(bk);
  }
  let k = cost.indexOf(Math.min(...cost));
  const picked: W[] = [];
  for (let i = by.length - 1; i >= 0; i--) {
    picked.unshift(by[i]![k]!);
    k = back[i]![k]!;
  }
  const dropped = cands.filter((c) => !picked.includes(c));
  warnings.push(
    `duplicate hole refs without course labels: kept the best-connected set, dropped ${dropped.map((d) => `#${d.number} way/${d.el.id}`).join(", ")}`,
  );
  return picked;
}

export async function buildHoles(row: PlaceRow, force = false): Promise<HolesFile> {
  const m = await courseModel(row, force);
  const { frame } = m;
  const warnings = [...m.warnings];

  // ---- holes
  type Work = { number: number; el: (typeof m.holeWays)[number]; line: XY[] };
  const candidates: Work[] = [];
  for (const el of pickHoleSet(m.holeWays, row.name, warnings)) {
    const number = intTag(el.tags?.ref, 1, 36);
    if (number == null) {
      warnings.push(`way/${el.id}: golf=hole without a numeric ref (${el.tags?.ref ?? "none"}) — skipped`);
      continue;
    }
    candidates.push({ number, el, line: elementLine(el).map((p) => frame.toXY(p)) });
  }
  const byNumber = new Map<number, Work>();
  for (const w of routeHoles(candidates, warnings)) byNumber.set(w.number, w);
  const work = [...byNumber.values()].sort((a, b) => a.number - b.number);
  if (!work.length) throw new Error(`${row.slug}: no golf=hole ways with numeric refs inside the course boundary`);

  // ---- greens + tees
  const greens: { poly: Poly; c: XY }[] = [];
  const tees: { pt: XY; tags: Record<string, string>; ref: string }[] = [];
  const bunkers: XY[] = [];
  let needle = 0, broad = 0;
  for (const e of m.features) {
    const lt = e.tags?.leaf_type;
    if (lt && (e.tags?.natural === "wood" || e.tags?.landuse === "forest" || e.tags?.natural === "tree")) {
      if (lt === "needleleaved") needle++;
      else if (lt === "broadleaved") broad++;
      else if (lt === "mixed") {
        needle++;
        broad++;
      }
    }
    if (e.tags?.golf === "bunker") {
      const pt = elementPoint(e, frame);
      if (pt) bunkers.push(pt);
    } else if (e.tags?.golf === "green") {
      const p = elementPolygon(e);
      if (p) {
        const poly = polyToXY(p, frame);
        greens.push({ poly, c: polyCentroid(poly) });
      }
    } else if (e.tags?.golf === "tee") {
      const pt = elementPoint(e, frame);
      if (pt) tees.push({ pt, tags: e.tags, ref: `${e.type}/${e.id}` });
    }
  }

  // ---- heightmap over everything we will sample
  const pts: XY[] = [...work.flatMap((w) => w.line), ...tees.map((t) => t.pt)];
  const pad = 60;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const sw = frame.toLngLat([Math.min(...xs) - pad, Math.min(...ys) - pad]);
  const ne = frame.toLngLat([Math.max(...xs) + pad, Math.max(...ys) + pad]);
  const bbox: BBox = [sw[0], sw[1], ne[0], ne[1]];
  const hm = await elevationFor(bbox);
  const elev = (p: XY) => hm.elevAt(frame.toLngLat(p));

  // ---- tee + bunker assignment. Every golf=hole line in the area competes
  // (including holes of a neighbouring/second course we dropped), so a tee
  // or bunker that belongs to another course's hole is discarded instead of
  // being pinned on ours. `owner` is null for those foreign lines.
  const selected = new Set(work.map((w) => w.el.id));
  const competitors: { owner: Work | null; line: XY[]; len: number }[] = [
    ...work.map((w) => ({ owner: w, line: w.line, len: polylineLength(w.line) })),
    ...m.features
      .filter((e) => e.type === "way" && e.tags?.golf === "hole" && !selected.has(e.id))
      .map((e) => elementLine(e).map((p) => frame.toXY(p)))
      .filter((l) => l.length >= 2)
      .map((line) => ({ owner: null, line, len: polylineLength(line) })),
  ];
  const assigned = new Map<number, { pt: XY; tags: Record<string, string>; ref: string }[]>();
  const give = (w: Work, t: (typeof tees)[number]) => (assigned.get(w.number) ?? assigned.set(w.number, []).get(w.number)!).push(t);
  for (const t of tees) {
    // a numeric `ref` on a tee names its hole: it can veto an assignment (never force one —
    // a second course in the boundary reuses the same numbers)
    const tagged = intTag(t.tags.ref, 1, 36);
    let best: (typeof competitors)[number] | null = null, bestD = Infinity;
    for (const c of competitors) {
      const d = dist(t.pt, c.line[0]!);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    if (best && bestD <= 80) {
      if (best.owner && (tagged == null || tagged === best.owner.number)) give(best.owner, t);
    } else {
      let near: (typeof competitors)[number] | null = null, nearD = Infinity;
      for (const c of competitors) {
        const pr = projectOnPolyline(t.pt, c.line);
        if (pr.along <= 0.4 * c.len && pr.d < nearD) {
          nearD = pr.d;
          near = c;
        }
      }
      if (near?.owner && nearD <= 35 && (tagged == null || tagged === near.owner.number)) give(near.owner, t);
    }
  }

  // bunkers → nearest hole line within 35 m (foreign lines compete too)
  const bunkerHole = new Map<number, XY[]>();
  for (const b of bunkers) {
    let best: (typeof competitors)[number] | null = null, bestD = Infinity;
    for (const c of competitors) {
      const d = projectOnPolyline(b, c.line).d;
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    if (best?.owner && bestD <= 35) (bunkerHole.get(best.owner.number) ?? bunkerHole.set(best.owner.number, []).get(best.owner.number)!).push(b);
  }

  // ---- per-hole output
  const holes: HoleOut[] = [];
  for (const w of work) {
    const tags = w.el.tags ?? {};
    const line = w.line;
    const last = line[line.length - 1]!;
    const geomM = polylineLength(line);
    let lengthM = geomM;
    let lengthSource: HoleOut["lengthSource"] = "geometry";
    const distM = parseDistM(tags.dist);
    if (distM != null) {
      const ratio = distM / geomM;
      if (ratio > 0.65 && ratio < 1.35) {
        lengthM = distM;
        lengthSource = "osm_dist";
      } else {
        warnings.push(`hole ${w.number}: dist=${tags.dist} disagrees with the drawn line (${Math.round(geomM)} m) — using geometry`);
      }
    }
    const scale = lengthM / geomM;

    let greenPt: XY = last;
    let greenSource: HoleOut["greenSource"] = "last_vertex";
    let bestG: { d: number; c: number; g: (typeof greens)[number] } | null = null;
    for (const g of greens) {
      const d = distToPoly(last, g.poly);
      if (d > 30) continue;
      const c = dist(last, g.c);
      if (!bestG || d < bestG.d || (d === bestG.d && c < bestG.c)) bestG = { d, c, g };
    }
    if (bestG) {
      greenPt = bestG.g.c;
      greenSource = "osm_green";
    }

    const teePt = line[0]!;
    const teeElevM = elev(teePt);
    const greenElevM = elev(greenPt);

    const boxes = (assigned.get(w.number) ?? []).map((t) => {
      const pr = projectOnPolyline(t.pt, line);
      const yardsM = (pr.d + (geomM - pr.along)) * scale;
      const label = t.tags.tee ?? t.tags.name ?? t.tags.colour ?? t.tags.color; // `ref` on a tee is its hole number, not a name
      return {
        t,
        yards: Math.round(yardsM * M_TO_YD),
        label: label ? titleCase(label) : null,
        color: normColor(t.tags.colour ?? t.tags.color) ?? normColor(t.tags.tee) ?? normColor(t.tags.name),
      };
    });
    const behind = boxes.filter((b) => b.yards / M_TO_YD - lengthM > 30);
    if (behind.length) warnings.push(`hole ${w.number}: dropped ${behind.length} tee box(es) > 30 m behind the back tee (${behind.map((b) => b.t.ref).join(", ")})`);
    boxes.splice(0, boxes.length, ...boxes.filter((b) => !behind.includes(b)));
    boxes.sort((a, b) => b.yards - a.yards);
    const used = new Set<string>();
    let untagged = 0;
    const teesOut: HoleTeeOut[] = boxes.map((b) => {
      let name = b.label ?? `Tee ${++untagged}`;
      if (used.has(name)) {
        let k = 2;
        while (used.has(`${name} ${k}`)) k++;
        name = `${name} ${k}`;
      }
      used.add(name);
      const ll = frame.toLngLat(b.t.pt);
      return {
        name,
        color: b.color,
        yards: b.yards,
        lat: r6(ll[1]),
        lng: r6(ll[0]),
        elevM: r1(elev(b.t.pt)),
        tagged: b.label != null,
        osmRef: b.t.ref,
      };
    });

    const teeLL = frame.toLngLat(teePt), greenLL = frame.toLngLat(greenPt);
    holes.push({
      number: w.number,
      par: intTag(tags.par, 3, 6),
      handicap: intTag(tags.handicap, 1, 36),
      lengthYds: Math.round(lengthM * M_TO_YD),
      lengthSource,
      geometryYds: Math.round(geomM * M_TO_YD),
      osmRef: `way/${w.el.id}`,
      path: line.map((p) => {
        const ll = frame.toLngLat(p);
        return [r6(ll[0]), r6(ll[1])] as LngLat;
      }),
      tee: { lat: r6(teeLL[1]), lng: r6(teeLL[0]) },
      green: { lat: r6(greenLL[1]), lng: r6(greenLL[0]) },
      greenSource,
      teeElevM: r1(teeElevM),
      greenElevM: r1(greenElevM),
      elevChangeFt: Math.round((teeElevM - greenElevM) * M_TO_FT),
      bunkersGreenside: (bunkerHole.get(w.number) ?? []).filter((b) => dist(b, greenPt) <= 40).length,
      bunkersFairway: (bunkerHole.get(w.number) ?? []).filter((b) => dist(b, greenPt) > 40).length,
      tees: teesOut,
    });
  }

  // ---- tee sets (tagged names only)
  const sets = new Map<string, { color: string | null; yards: number[] }>();
  for (const h of holes)
    for (const t of h.tees) {
      if (!t.tagged) continue;
      const key = t.name.replace(/ \d+$/, "");
      const s = sets.get(key) ?? sets.set(key, { color: t.color, yards: [] }).get(key)!;
      if (t.name === key && t.yards != null) s.yards.push(t.yards);
    }
  const teeSets: TeeSetOut[] = [...sets.entries()].map(([name, s]) => ({
    name,
    color: s.color,
    totalYds: s.yards.length === holes.length ? s.yards.reduce((a, b) => a + b, 0) : null,
    holes: s.yards.length,
    rating: null,
    slope: null,
    source: "osm",
  }));

  // expected numbering 1..N
  const n = holes.length;
  const missing = Array.from({ length: Math.max(...holes.map((h) => h.number)) }, (_, i) => i + 1).filter(
    (k) => !byNumber.has(k),
  );
  if (missing.length) warnings.push(`missing hole refs: ${missing.join(", ")}`);
  const pars = holes.map((h) => h.par);
  const round = holes.filter((h) => h.number <= 18);

  return {
    version: 1,
    slug: row.slug,
    name: row.name,
    osmRef: row.source_ref,
    generatedAt: new Date().toISOString(),
    holeCount: n,
    parTotal: pars.every((p) => p != null) ? round.reduce((s, h) => s + (h.par ?? 0), 0) : null,
    totalYds: round.reduce((s, h) => s + h.lengthYds, 0),
    leafType: needle + broad === 0 ? null : needle > 2 * broad ? "needleleaved" : broad > 2 * needle ? "broadleaved" : "mixed",
    holes,
    teeSets,
    warnings,
  };
}

export async function holesV2(args: V2Args): Promise<void> {
  let rows = await selectCourses(args);
  if (args.all && args.get("fetch") !== "true") {
    // --all only touches courses whose OSM features are cached; add --fetch to query Overpass for the rest
    const keep: PlaceRow[] = [];
    for (const r of rows) if (await hasOsmCache(r)) keep.push(r);
    rows = keep;
  }
  for (const row of rows) {
    try {
      const out = await buildHoles(row, args.force);
      await writeJson(holesPath(row.slug), out, true);
      const tees = out.holes.reduce((s, h) => s + h.tees.length, 0);
      const elev = out.holes.flatMap((h) => [h.teeElevM, h.greenElevM]);
      console.log(
        `holes-v2 ${row.slug}: ${out.holeCount} holes, par ${out.parTotal ?? "?"}, ${out.totalYds} yds ` +
          `(${out.holes.filter((h) => h.lengthSource === "osm_dist").length} from OSM dist), ` +
          `${out.holes.filter((h) => h.greenSource === "osm_green").length} greens matched, ${tees} tee boxes, ` +
          `${out.teeSets.length} tee sets, tee/green elev ${Math.min(...elev).toFixed(0)}–${Math.max(...elev).toFixed(0)} m` +
          (out.warnings.length ? `; ${out.warnings.length} warnings` : ""),
      );
      for (const w of out.warnings) console.log(`  ! ${w}`);
    } catch (e) {
      console.error(`holes-v2 ${row.slug}: ${(e as Error).message}`);
      if (!args.all) process.exitCode = 1;
    }
  }
}
