import type { CourseDna, PlaceRow } from "../types.js";
import type { V2Args } from "./args.js";
import { readPlaces, writePlaces, withPlacesLock } from "../places-io.js";
import { courseModel, DATA, elementPoint, elementPolygon, polyToXY, selectCourses, writeJson, type CourseModel } from "./course.js";
import { buildHoles, holesPath, readHoles, type HolesFile } from "./holes-v2.js";
import { elevationFor } from "./terrain.js";
import {
  clamp01,
  dist,
  distToPoly,
  lineIntersections,
  M_TO_YD,
  median,
  pointInPoly,
  polyBounds,
  polylineLength,
  samplePolyline,
  type BBox,
  type Poly,
  type XY,
} from "./geo.js";

/**
 * `etl dna` → places.json attrs.dna (contract §4.6, method "dna-v1"), plus a
 * debug breakdown in data/dna/{slug}.json. Inputs: data/holes/{slug}.json,
 * the OSM feature cache (course.ts), the Terrarium z15 heightmap, and the
 * existing attrs.setting. Every value is DERIVED and must be shown as such.
 *
 * Course-size normalisation: counts and distances that scale with the
 * number of holes (water holes, bunkers, length, walking distance, climb)
 * are scaled to an 18-hole equivalent (× 18 / holes) before scoring, so a
 * 9-hole course isn't "easy" just for being short. Stored waterHoles and
 * bunkerCount stay raw counts.
 *
 * RULES AND THRESHOLDS
 * hilliness (0–100) = 50 % elevation range + 50 % mean grade, along hole lines
 *   (samples every 20 m, including tee and green):
 *     rangeScore = clamp(rangeM / 60 m)       — 60 m+ of relief = max
 *     gradeScore = clamp(meanGrade / 8 %)     — 8 %+ average grade = max
 * walkability (0–100) = 100 − distance − transfers − climb penalties (18-hole eq.):
 *     distance  40 × clamp((holeKm + transferKm − 7 km) / 5 km)
 *     transfers 30 × clamp((transferKm − 1 km) / 2.5 km)   transfer = green n → tee n+1, straight line
 *     climb     30 × clamp((climbM − 60 m) / 240 m)       climb = sum of uphill gain on holes + transfers
 * fairwayWidthYds = median of perpendicular widths of golf=fairway polygons
 *   measured every 10 m along each hole line where the line is inside a
 *   fairway (widths outside 8–110 m are discarded as merged/odd shapes);
 *   null when no fairways are mapped.
 * treeCoverPct = share of a 5 m lattice inside the course boundary that is
 *   inside natural=wood / landuse=forest, or within 5 m (a mature crown,
 *   ~10 m across) of a natural=tree node.
 * waterHoles = holes whose line comes within 15 m of a water polygon
 *   (golf=water_hazard / lateral_water_hazard, natural=water, water=*).
 * bunkerCount = golf=bunker features inside the boundary or ≤ 30 m from a hole line.
 * style (first match wins):
 *   links    coastal AND treeCoverPct < 8 AND < 3 mapped natural=tree nodes per
 *            hectare inside the boundary AND lowest hole point < 50 m above
 *            sea level. "coastal" = OSM natural=coastline within 500 m of the
 *            boundary, or attrs.setting has "coastal". This is deliberately
 *            strict: "links" needs a real seaside, open, low-lying signal —
 *            never a name or OSM's golf:links grouping tag.
 *   desert   attrs.setting has "desert"
 *   mountain attrs.setting has "mountain", or lowest hole point > 1500 m, or hilliness ≥ 75
 *   coastal  coastal signal (as above) without the links conditions
 *   parkland everything else
 * difficultyIndex (0–100) = weighted sum of normalised components:
 *     length   35 × clamp((yds18 − 5500) / 1900)       5,500 → 0, 7,400 → 1
 *     water    20 × clamp(waterHoles18 / 9)
 *     bunkers  15 × clamp((bunkers18 − 20) / 80)        20 → 0, 100 → 1
 *     fairway  15 × clamp((50 − widthYds) / 25)         50 yd → 0, 25 yd → 1 (0.5 when unknown)
 *     hills    15 × hilliness / 100
 *   difficulty: < 35 easy, 35–59 moderate, ≥ 60 hard.
 */

export interface DnaDebug {
  slug: string;
  holes: number;
  elevRangeM: number;
  minElevM: number;
  meanGradePct: number;
  holeKm: number;
  transferKm: number;
  climbM: number;
  fairwayWidthSamples: number;
  treesPerHa: number;
  coastalSignal: boolean;
  setting: string[];
  dna: CourseDna;
}

const isWaterTags = (t: Record<string, string>) =>
  t.golf === "water_hazard" || t.golf === "lateral_water_hazard" || t.natural === "water" || (t.water != null && t.natural !== "wetland");

function bboxOf(m: CourseModel, extra: XY[]): BBox {
  const pts = [...m.boundary.outer.flat(), ...extra];
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const sw = m.frame.toLngLat([Math.min(...xs) - 60, Math.min(...ys) - 60]);
  const ne = m.frame.toLngLat([Math.max(...xs) + 60, Math.max(...ys) + 60]);
  return [sw[0], sw[1], ne[0], ne[1]];
}

export async function computeDna(row: PlaceRow, hf: HolesFile, force = false): Promise<DnaDebug> {
  const m = await courseModel(row, force);
  const f = m.frame;
  const holes = hf.holes.map((h) => ({ h, line: h.path.map((p) => f.toXY(p)) }));
  const n = holes.length;
  const k18 = 18 / n;
  const hm = await elevationFor(bboxOf(m, holes.flatMap((x) => x.line)));
  const elev = (p: XY) => hm.elevAt(f.toLngLat(p));

  // ---- hilliness + climb along holes
  let minE = Infinity, maxE = -Infinity, gradeSum = 0, gradeN = 0, climb = 0;
  for (const { line } of holes) {
    const s = samplePolyline(line, 20);
    let prev: { e: number; along: number } | null = null;
    for (const q of s) {
      const e = elev(q.pt);
      minE = Math.min(minE, e);
      maxE = Math.max(maxE, e);
      if (prev && q.along - prev.along > 1) {
        gradeSum += Math.abs(e - prev.e) / (q.along - prev.along);
        gradeN++;
        if (e > prev.e) climb += e - prev.e;
      }
      prev = { e, along: q.along };
    }
  }
  const rangeM = maxE - minE;
  const meanGradePct = gradeN ? (100 * gradeSum) / gradeN : 0;
  const hilliness = Math.round(100 * (0.5 * clamp01(rangeM / 60) + 0.5 * clamp01(meanGradePct / 8)));

  // ---- walkability
  const holeKm = holes.reduce((s, x) => s + polylineLength(x.line), 0) / 1000;
  let transferM = 0;
  const byNum = new Map(holes.map((x) => [x.h.number, x]));
  for (const { h } of holes) {
    const next = byNum.get(h.number + 1);
    if (!next) continue;
    const a = f.toXY([h.green.lng, h.green.lat]);
    const b = next.line[0]!;
    transferM += dist(a, b);
    const s = samplePolyline([a, b], 20);
    for (let i = 1; i < s.length; i++) {
      const d = elev(s[i]!.pt) - elev(s[i - 1]!.pt);
      if (d > 0) climb += d;
    }
  }
  const transferKm = transferM / 1000;
  const walkability = Math.round(
    100 -
      40 * clamp01(((holeKm + transferKm) * k18 - 7) / 5) -
      30 * clamp01((transferKm * k18 - 1) / 2.5) -
      30 * clamp01((climb * k18 - 60) / 240),
  );

  // ---- OSM features in the local frame
  const fairways: Poly[] = [], woods: Poly[] = [], water: Poly[] = [];
  const treeNodes: XY[] = [];
  let bunkerPts: XY[] = [];
  for (const e of m.features) {
    const t = e.tags ?? {};
    if (t.golf === "bunker") {
      const p = elementPoint(e, f);
      if (p) bunkerPts.push(p);
      continue;
    }
    if (t.natural === "tree" && e.type === "node") {
      const p = elementPoint(e, f);
      if (p) treeNodes.push(p);
      continue;
    }
    const target = t.golf === "fairway" ? fairways : t.natural === "wood" || t.landuse === "forest" ? woods : isWaterTags(t) ? water : null;
    if (!target) continue;
    const ll = elementPolygon(e);
    if (ll) target.push(polyToXY(ll, f));
  }

  // ---- fairway width
  const widths: number[] = [];
  for (const { line } of holes) {
    for (const q of samplePolyline(line, 10)) {
      const nrm: XY = [-q.dir[1], q.dir[0]];
      for (const fw of fairways) {
        if (!pointInPoly(q.pt, fw)) continue;
        const s = lineIntersections(q.pt, nrm, fw);
        const neg = s.filter((v) => v < 0), pos = s.filter((v) => v > 0);
        if (!neg.length || !pos.length) continue;
        const w = pos[0]! - neg[neg.length - 1]!;
        if (w >= 8 && w <= 110) widths.push(w);
      }
    }
  }
  const wMed = median(widths);
  const fairwayWidthYds = wMed == null ? null : Math.round(wMed * M_TO_YD);

  // ---- tree cover inside the boundary
  const [bx0, by0, bx1, by1] = polyBounds(m.boundary);
  const woodBoxes = woods.map((w) => polyBounds(w));
  const treeHash = new Map<string, XY[]>();
  for (const t of treeNodes) {
    const key = `${Math.floor(t[0] / 8)},${Math.floor(t[1] / 8)}`;
    (treeHash.get(key) ?? treeHash.set(key, []).get(key)!).push(t);
  }
  const nearTree = (p: XY) => {
    const cx = Math.floor(p[0] / 8), cy = Math.floor(p[1] / 8);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) for (const t of treeHash.get(`${cx + dx},${cy + dy}`) ?? []) if (dist(p, t) <= 5) return true;
    return false;
  };
  let inside = 0, covered = 0;
  for (let x = bx0 + 2.5; x < bx1; x += 5) {
    for (let y = by0 + 2.5; y < by1; y += 5) {
      const p: XY = [x, y];
      if (!pointInPoly(p, m.boundary)) continue;
      inside++;
      const wooded = woods.some((w, i) => {
        const b = woodBoxes[i]!;
        return x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] && pointInPoly(p, w);
      });
      if (wooded || nearTree(p)) covered++;
    }
  }
  const treeCoverPct = inside ? Math.round((100 * covered) / inside) : 0;
  const boundaryHa = (inside * 25) / 10_000;
  const treesPerHa = boundaryHa ? treeNodes.filter((t) => pointInPoly(t, m.boundary)).length / boundaryHa : 0;

  // ---- water holes
  const waterBoxes = water.map((w) => polyBounds(w));
  let waterHoles = 0;
  for (const { line } of holes) {
    const hit = samplePolyline(line, 5).some((q) =>
      water.some((w, i) => {
        const b = waterBoxes[i]!;
        if (q.pt[0] < b[0] - 15 || q.pt[0] > b[2] + 15 || q.pt[1] < b[1] - 15 || q.pt[1] > b[3] + 15) return false;
        return distToPoly(q.pt, w) <= 15;
      }),
    );
    if (hit) waterHoles++;
  }

  // ---- bunkers
  bunkerPts = bunkerPts.filter(
    (p) => pointInPoly(p, m.boundary) || holes.some(({ line }) => samplePolyline(line, 10).some((q) => dist(q.pt, p) <= 30)),
  );
  const bunkerCount = bunkerPts.length;

  // ---- style
  const setting = row.attrs.setting ?? [];
  const coastal = m.coastal || setting.includes("coastal");
  let style: CourseDna["style"];
  if (coastal && treeCoverPct < 8 && treesPerHa < 3 && minE < 50) style = "links";
  else if (setting.includes("desert")) style = "desert";
  else if (setting.includes("mountain") || minE > 1500 || hilliness >= 75) style = "mountain";
  else if (coastal) style = "coastal";
  else style = "parkland";

  // ---- difficulty
  const yds18 = hf.holes.reduce((s, h) => s + h.lengthYds, 0) * k18;
  const idx =
    35 * clamp01((yds18 - 5500) / 1900) +
    20 * clamp01((waterHoles * k18) / 9) +
    15 * clamp01((bunkerCount * k18 - 20) / 80) +
    15 * (fairwayWidthYds == null ? 0.5 : clamp01((50 - fairwayWidthYds) / 25)) +
    15 * (hilliness / 100);
  const difficultyIndex = Math.round(idx);
  const difficulty: CourseDna["difficulty"] = difficultyIndex < 35 ? "easy" : difficultyIndex < 60 ? "moderate" : "hard";

  const dna: CourseDna = {
    style,
    hilliness,
    walkability: Math.max(0, Math.min(100, walkability)),
    fairwayWidthYds,
    treeCoverPct,
    waterHoles,
    bunkerCount,
    difficulty,
    difficultyIndex,
    method: "dna-v1",
    computedAt: new Date().toISOString().slice(0, 10),
  };
  return {
    slug: row.slug,
    holes: n,
    elevRangeM: Math.round(rangeM * 10) / 10,
    minElevM: Math.round(minE * 10) / 10,
    meanGradePct: Math.round(meanGradePct * 100) / 100,
    holeKm: Math.round(holeKm * 100) / 100,
    transferKm: Math.round(transferKm * 100) / 100,
    climbM: Math.round(climb),
    fairwayWidthSamples: widths.length,
    treesPerHa: Math.round(treesPerHa * 10) / 10,
    coastalSignal: coastal,
    setting,
    dna,
  };
}

export async function dna(args: V2Args): Promise<void> {
  const rows = await selectCourses(args);
  const results = new Map<string, CourseDna>();
  for (const row of rows) {
    let hf = await readHoles(row.slug);
    if (!hf && args.all) continue;
    try {
      if (!hf) {
        hf = await buildHoles(row, args.force);
        await writeJson(holesPath(row.slug), hf, true);
      }
      const d = await computeDna(row, hf, args.force);
      await writeJson(`${DATA}dna/${row.slug}.json`, d, true);
      results.set(row.slug, d.dna);
      console.log(
        `dna ${row.slug}: ${JSON.stringify(d.dna)}\n  (range ${d.elevRangeM} m, min ${d.minElevM} m, grade ${d.meanGradePct}%, ` +
          `holes ${d.holeKm} km + transfers ${d.transferKm} km, climb ${d.climbM} m, ${d.fairwayWidthSamples} width samples, ${d.treesPerHa} mapped trees/ha, coastal=${d.coastalSignal})`,
      );
    } catch (e) {
      console.error(`dna ${row.slug}: ${(e as Error).message}`);
      if (!args.all) process.exitCode = 1;
    }
  }
  if (!results.size) return;
  if (args.dryRun) {
    console.log(`dna: --dry-run, places.json not modified (${results.size} computed)`);
    return;
  }
  await withPlacesLock("dna", async () => {
    const all = await readPlaces();
    for (const r of all) {
      const d = results.get(r.slug);
      if (d) r.attrs.dna = d;
    }
    await writePlaces(all);
  });
  console.log(`dna: attrs.dna written for ${results.size} course(s) in data/places.json`);
}
