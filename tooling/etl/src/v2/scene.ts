import { mkdir, writeFile } from "node:fs/promises";
import sharp from "sharp";
import type { PlaceRow } from "../types.js";
import type { V2Args } from "./args.js";
import { courseModel, DATA, elementLine, elementPoint, elementPolygon, polyToXY, selectCourses, writeJson } from "./course.js";
import { buildHoles, holesPath, readHoles, type HolesFile } from "./holes-v2.js";
import { tourPaths } from "./tour.js";
import { elevationFor, encodeTerrariumPng, latToTileY, lngToTileX } from "./terrain.js";
import { fetchRetry } from "./http.js";
import { LocalFrame, clipRingToRect, pointInPoly, polyBounds, seededRandom, type BBox, type LngLat, type Poly, type XY } from "./geo.js";

/**
 * `etl scene` → data/scenes/{slug}/{scene.json, terrain.png, aerial.jpg}
 * (contract §3, scene manifest version 1).
 *
 * README — coordinate frame
 * -------------------------
 * - `origin` is the centre of `bbox` (WGS84). The local frame is a tangent-plane
 *   (equirectangular) approximation around it: x = metres EAST of origin,
 *   z = metres SOUTH of origin (−z is north), y = metres above
 *   `terrain.minElevM`. This is three.js's y-up, right-handed convention.
 *     x = (lng − origin.lng) · R · cos(origin.lat) · π/180
 *     z = −(lat − origin.lat) · R · π/180          (R = 6 371 008.8 m)
 * - The scene spans x ∈ [−width/2, +width/2], z ∈ [−depth/2, +depth/2] where
 *   `extentM = {width, depth}` is the bbox measured in that frame.
 * - terrain.png: Terrarium RGB (elev = R·256 + G + B/256 − 32768, metres).
 *   Pixel (0,0) is the north-west cell. The W×H pixels tile the bbox exactly
 *   as CELLS: pixel i covers x ∈ [−width/2 + i·width/W, −width/2 + (i+1)·width/W]
 *   and holds the elevation sampled at that cell's centre,
 *   x = −width/2 + (i + 0.5)·width/W (same for rows/z, north row first).
 *   This matches packages/viewer/src/terrain.ts (cell-centre sampling).
 * - aerial.jpg: USGS NAIP over the same bbox, edge-aligned (the image's outer
 *   edges are the bbox edges), so UV (0,0)…(1,1) maps onto the mesh directly.
 * - Hole `tee`/`green` are [x, y, z]; `path` is [[x, z], …]; y comes from the
 *   terrain grid above (bilinear), so markers sit on the drawn surface.
 */

const NAIP = "https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage";
const PAD_M = 120;
const TERRAIN_MAX_PX = 1024;
const AERIAL_MAX_PX = 2048;
const TREE_CAP = 6000;
/** Base spacing of scattered trees inside wood/forest polygons (≈ 100 trees/ha), widened to respect TREE_CAP. */
const TREE_SPACING_M = 10;

export const sceneDir = (slug: string) => `${DATA}scenes/${slug}/`;

export interface SceneHole {
  number: number;
  par: number | null;
  handicap: number | null;
  lengthYds: number;
  lengthSource: "osm_dist" | "geometry";
  tee: [number, number, number];
  green: [number, number, number];
  path: [number, number][];
  elevChangeFt: number;
  tees: { name: string; color: string | null; pos: [number, number, number]; yards: number | null }[];
}

export interface SceneManifest {
  version: 1;
  slug: string;
  name: string;
  origin: { lat: number; lng: number };
  bbox: BBox;
  extentM: { width: number; depth: number };
  terrain: { file: "terrain.png"; encoding: "terrarium"; width: number; height: number; minElevM: number; maxElevM: number; source?: "usgs-3dep" | "aws-terrarium" };
  aerial: { file: "aerial.jpg"; width: number; height: number };
  trees?: [number, number, number][];
  water?: [number, number][][];
  /** Elevation range inside the course boundary (the terrain min/max also covers the padding around it). */
  courseElevM?: { min: number; max: number };
  /** Overview-only scenes: centrelines of the mapped golf-course corridors, in flyover order ([[x, z], …] per corridor). */
  tour?: [number, number][][];
  holes: SceneHole[];
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Scene frame helper: x east, z south (three.js), anchored at the bbox centre. */
class SceneFrame {
  readonly f: LocalFrame;
  constructor(readonly bbox: BBox) {
    this.f = new LocalFrame({ lat: (bbox[1] + bbox[3]) / 2, lng: (bbox[0] + bbox[2]) / 2 });
  }
  get width() {
    return (this.bbox[2] - this.bbox[0]) * this.f.mPerDegLng;
  }
  get depth() {
    return (this.bbox[3] - this.bbox[1]) * this.f.mPerDegLat;
  }
  xz(p: LngLat): [number, number] {
    const [x, y] = this.f.toXY(p);
    return [x, -y];
  }
}

/** Cell-centred elevation grid in the scene frame (see README above). */
class Grid {
  constructor(
    readonly sf: SceneFrame,
    readonly w: number,
    readonly h: number,
    readonly elev: Float32Array,
    readonly min: number,
  ) {}
  /** y (m above minElev) at scene (x, z), bilinear. */
  y(x: number, z: number): number {
    const gx = ((x + this.sf.width / 2) / this.sf.width) * this.w - 0.5;
    const gz = ((z + this.sf.depth / 2) / this.sf.depth) * this.h - 0.5;
    const x0 = Math.max(0, Math.min(this.w - 2, Math.floor(gx)));
    const z0 = Math.max(0, Math.min(this.h - 2, Math.floor(gz)));
    const fx = Math.max(0, Math.min(1, gx - x0)), fz = Math.max(0, Math.min(1, gz - z0));
    const e = this.elev, w = this.w;
    const v =
      e[z0 * w + x0]! * (1 - fx) * (1 - fz) +
      e[z0 * w + x0 + 1]! * fx * (1 - fz) +
      e[(z0 + 1) * w + x0]! * (1 - fx) * fz +
      e[(z0 + 1) * w + x0 + 1]! * fx * fz;
    return v - this.min;
  }
}

async function fetchAerial(bbox: BBox): Promise<{ jpg: Buffer; width: number; height: number }> {
  // Request in Web Mercator so the pixel grid is square and linear; the
  // aspect ratio is computed from the mercator spans so the server never
  // has to expand the extent to fit the size.
  const R = 6378137;
  const mx = (lng: number) => (lng * Math.PI * R) / 180;
  const my = (lat: number) => R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  const x0 = mx(bbox[0]), x1 = mx(bbox[2]), y0 = my(bbox[1]), y1 = my(bbox[3]);
  const aspect = (x1 - x0) / (y1 - y0);
  const width = aspect >= 1 ? AERIAL_MAX_PX : Math.round(AERIAL_MAX_PX * aspect);
  const height = aspect >= 1 ? Math.round(AERIAL_MAX_PX / aspect) : AERIAL_MAX_PX;
  const url =
    `${NAIP}?bbox=${[x0, y0, x1, y1].map((v) => v.toFixed(2)).join(",")}&bboxSR=3857&imageSR=3857` +
    `&size=${width},${height}&format=jpg&compressionQuality=85&interpolation=RSP_BilinearInterpolation&f=image`;
  const res = await fetchRetry(url, { timeoutMs: 120_000 });
  if (!res.headers.get("content-type")?.includes("image")) throw new Error(`NAIP: non-image response (${res.headers.get("content-type")})`);
  const raw = Buffer.from(await res.arrayBuffer());
  const meta = await sharp(raw).metadata();
  const jpg =
    meta.width === width && meta.height === height
      ? await sharp(raw).jpeg({ quality: 82, mozjpeg: true }).toBuffer()
      : await sharp(raw).resize(width, height, { fit: "fill" }).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
  if (jpg.length < 20_000) console.warn(`NAIP: aerial is only ${jpg.length} bytes — probably no coverage here`);
  return { jpg, width, height };
}

/** Thrown by buildHoles when OSM has no hole lines for the course; the scene is then overview-only. */
export const isNoHolesError = (e: unknown) => e instanceof Error && /no golf=hole ways/.test(e.message);

/**
 * `holesFile = null` builds an overview-only scene (`holes: []`): the whole course boundary in 3D,
 * for courses whose holes are not mapped in OSM yet. The viewer then opens straight to the overview.
 */
export async function buildScene(row: PlaceRow, holesFile: HolesFile | null, force = false): Promise<SceneManifest> {
  const m = await courseModel(row, force);
  const mf = m.frame;

  // ---- bbox = boundary ∪ hole geometry, + PAD_M, in degrees
  const holeList = holesFile?.holes ?? [];
  const pts: XY[] = [...m.boundary.outer.flat(), ...holeList.flatMap((h) => h.path.map((p) => mf.toXY(p)))];
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const sw = mf.toLngLat([Math.min(...xs) - PAD_M, Math.min(...ys) - PAD_M]);
  const ne = mf.toLngLat([Math.max(...xs) + PAD_M, Math.max(...ys) + PAD_M]);
  const bbox: BBox = [+sw[0].toFixed(6), +sw[1].toFixed(6), +ne[0].toFixed(6), +ne[1].toFixed(6)];
  const sf = new SceneFrame(bbox);
  const W_m = sf.width, D_m = sf.depth;

  // ---- terrain: USGS 3DEP (or Terrarium fallback) → cell-centred grid, ≤ 1024 px long side
  const hm = await elevationFor(bbox);
  const spacing = Math.max(hm.spacingM, Math.max(W_m, D_m) / TERRAIN_MAX_PX);
  const tw = Math.max(2, Math.min(TERRAIN_MAX_PX, Math.round(W_m / spacing)));
  const th = Math.max(2, Math.min(TERRAIN_MAX_PX, Math.round(D_m / spacing)));
  const elev = new Float32Array(tw * th);
  let min = Infinity, max = -Infinity;
  for (let j = 0; j < th; j++) {
    const lat = bbox[3] - ((j + 0.5) / th) * (bbox[3] - bbox[1]);
    for (let i = 0; i < tw; i++) {
      const lng = bbox[0] + ((i + 0.5) / tw) * (bbox[2] - bbox[0]);
      const e = hm.elevAt([lng, lat]);
      elev[j * tw + i] = e;
      if (e < min) min = e;
      if (e > max) max = e;
    }
  }
  const grid = new Grid(sf, tw, th, elev, min);
  const terrainPng = await encodeTerrariumPng(elev, tw, th);

  // ---- aerial
  const aerial = await fetchAerial(bbox);

  // ---- woods/trees/water from OSM, all in scene (x, z)
  const toScene = (p: XY): XY => sf.xz(mf.toLngLat(p));
  const sceneRect = { x0: -W_m / 2, x1: W_m / 2, z0: -D_m / 2, z1: D_m / 2 };
  const inRect = (p: XY) => p[0] >= sceneRect.x0 && p[0] <= sceneRect.x1 && p[1] >= sceneRect.z0 && p[1] <= sceneRect.z1;
  const rand = seededRandom(row.slug);
  const height = () => r1(8 + 14 * ((rand() + rand() + rand()) / 3)); // 8–22 m, peaked mid-range

  const woods: Poly[] = [];
  const treeNodes: XY[] = [];
  const treeRows: XY[][] = [];
  const water: Poly[] = [];
  const golfAreas: Poly[] = [];
  for (const e of m.features) {
    const t = e.tags ?? {};
    // golf-course areas named like this course (or unnamed) feed the overview-only flyover route
    if (t.leisure === "golf_course" && (!t.name || t.name === row.name)) {
      const ll = elementPolygon(e);
      if (ll) {
        const xy = polyToXY(ll, mf);
        golfAreas.push({ outer: xy.outer.map((r) => r.map(toScene)), inner: xy.inner.map((r) => r.map(toScene)) });
      }
    }
    const isWood = t.natural === "wood" || t.landuse === "forest";
    const isWater =
      t.golf === "water_hazard" || t.golf === "lateral_water_hazard" || t.natural === "water" || (t.water != null && t.natural !== "wetland");
    if (t.natural === "tree" && e.type === "node") {
      const p = elementPoint(e, mf);
      if (p) treeNodes.push(toScene(p));
    } else if (t.natural === "tree_row" && e.type === "way") {
      treeRows.push(elementLine(e).map((q) => sf.xz(q)));
    } else if (isWood || isWater) {
      const ll = elementPolygon(e);
      if (!ll) continue;
      const xy = polyToXY(ll, mf);
      const poly: Poly = { outer: xy.outer.map((r) => r.map(toScene)), inner: xy.inner.map((r) => r.map(toScene)) };
      (isWood ? woods : water).push(poly);
    }
  }

  // trees: explicit nodes first, then tree rows every 8 m, then scatter inside woods
  const trees: [number, number, number][] = [];
  for (const p of treeNodes) if (inRect(p) && trees.length < TREE_CAP) trees.push([r1(p[0]), r1(p[1]), height()]);
  for (const line of treeRows) {
    for (let i = 1; i < line.length && trees.length < TREE_CAP; i++) {
      const a = line[i - 1]!, b = line[i]!;
      const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 8));
      for (let k = 0; k < n && trees.length < TREE_CAP; k++) {
        const p: XY = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
        if (inRect(p)) trees.push([r1(p[0]), r1(p[1]), height()]);
      }
    }
  }
  const budget = TREE_CAP - trees.length;
  if (budget > 0 && woods.length) {
    // estimate wooded area inside the scene with a coarse 20 m lattice
    const boxes = woods.map((w) => polyBounds(w));
    const inWoods = (p: XY) => woods.some((w, k) => {
      const b = boxes[k]!;
      return p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3] && pointInPoly(p, w);
    });
    let hits = 0;
    for (let x = sceneRect.x0; x < sceneRect.x1; x += 20) for (let z = sceneRect.z0; z < sceneRect.z1; z += 20) if (inWoods([x, z])) hits++;
    const woodArea = hits * 400;
    const s = Math.max(TREE_SPACING_M, Math.sqrt(woodArea / budget) * 1.05);
    for (let x = sceneRect.x0 + s / 2; x < sceneRect.x1; x += s) {
      for (let z = sceneRect.z0 + s / 2; z < sceneRect.z1; z += s) {
        const p: XY = [x + (rand() - 0.5) * 0.8 * s, z + (rand() - 0.5) * 0.8 * s];
        if (inRect(p) && inWoods(p) && trees.length < TREE_CAP) trees.push([r1(p[0]), r1(p[1]), height()]);
      }
    }
  }

  // water: outer rings clipped to the scene rectangle (islands are not cut out)
  const waterRings: [number, number][][] = [];
  for (const w of water) {
    for (const ring of w.outer) {
      const clipped = clipRingToRect(ring, sceneRect.x0, sceneRect.z0, sceneRect.x1, sceneRect.z1);
      const simp: [number, number][] = [];
      for (const p of clipped) {
        const q: [number, number] = [r1(p[0]), r1(p[1])];
        const prev = simp[simp.length - 1];
        if (!prev || Math.hypot(prev[0] - q[0], prev[1] - q[1]) >= 1) simp.push(q);
      }
      if (simp.length >= 3) waterRings.push(simp);
    }
  }

  // ---- elevation range inside the course boundary (sampled on the terrain grid)
  const boundary: Poly = { outer: m.boundary.outer.map((r) => r.map(toScene)), inner: m.boundary.inner.map((r) => r.map(toScene)) };
  const bb = polyBounds(boundary);
  let cMin = Infinity, cMax = -Infinity;
  for (let j = 0; j < th; j++) {
    const z = -D_m / 2 + ((j + 0.5) / th) * D_m;
    if (z < bb[1] || z > bb[3]) continue;
    for (let i = 0; i < tw; i++) {
      const x = -W_m / 2 + ((i + 0.5) / tw) * W_m;
      if (x < bb[0] || x > bb[2] || !pointInPoly([x, z], boundary)) continue;
      const e = elev[j * tw + i]!;
      if (e < cMin) cMin = e;
      if (e > cMax) cMax = e;
    }
  }

  // ---- overview-only: flyover route along the mapped golf corridors
  if (!holeList.length) golfAreas.push(boundary);
  const tour = holeList.length ? [] : tourPaths(golfAreas, W_m, D_m);

  // ---- holes
  const pos = (ll: { lat: number; lng: number }): [number, number, number] => {
    const [x, z] = sf.xz([ll.lng, ll.lat]);
    return [r1(x), r1(grid.y(x, z)), r1(z)];
  };
  const holes: SceneHole[] = holeList.map((h) => ({
    number: h.number,
    par: h.par,
    handicap: h.handicap,
    lengthYds: h.lengthYds,
    lengthSource: h.lengthSource,
    tee: pos({ lat: h.path[0]![1], lng: h.path[0]![0] }),
    green: pos(h.green),
    path: h.path.map((p) => {
      const [x, z] = sf.xz(p);
      return [r1(x), r1(z)] as [number, number];
    }),
    elevChangeFt: h.elevChangeFt,
    tees: h.tees.map((t) => ({ name: t.name, color: t.color, pos: pos(t), yards: t.yards })),
  }));

  const manifest: SceneManifest = {
    version: 1,
    slug: row.slug,
    name: row.name,
    origin: { lat: +sf.f.origin.lat.toFixed(6), lng: +sf.f.origin.lng.toFixed(6) },
    bbox,
    extentM: { width: r1(W_m), depth: r1(D_m) },
    terrain: { file: "terrain.png", encoding: "terrarium", width: tw, height: th, minElevM: r1(min), maxElevM: r1(max), source: hm.source },
    aerial: { file: "aerial.jpg", width: aerial.width, height: aerial.height },
    ...(trees.length ? { trees } : {}),
    ...(waterRings.length ? { water: waterRings } : {}),
    ...(cMin <= cMax ? { courseElevM: { min: r1(cMin), max: r1(cMax) } } : {}),
    ...(tour.length ? { tour } : {}),
    holes,
  };

  const dir = sceneDir(row.slug);
  await mkdir(dir, { recursive: true });
  await writeFile(dir + "terrain.png", terrainPng);
  await writeFile(dir + "aerial.jpg", aerial.jpg);
  await writeJson(dir + "scene.json", manifest);
  return manifest;
}

export async function scene(args: V2Args): Promise<void> {
  for (const row of await selectCourses(args)) {
    if (args.all && !(await readHoles(row.slug))) continue; // --all: only courses that already have holes-v2 output
    try {
      let hf: HolesFile | null = await readHoles(row.slug);
      if (!hf || args.force) {
        try {
          hf = await buildHoles(row, args.force);
          await writeJson(holesPath(row.slug), hf, true);
        } catch (e) {
          if (!isNoHolesError(e)) throw e;
          console.warn(`scene ${row.slug}: no mapped holes in OSM; building an overview-only scene`);
          hf = null;
        }
      }
      const s = await buildScene(row, hf, args.force);
      console.log(
        `scene ${row.slug}: ${s.extentM.width}×${s.extentM.depth} m, terrain ${s.terrain.width}×${s.terrain.height} ` +
          `(${s.terrain.minElevM}–${s.terrain.maxElevM} m), aerial ${s.aerial.width}×${s.aerial.height}, ` +
          `${s.trees?.length ?? 0} trees, ${s.water?.length ?? 0} water polygons, ${s.holes.length ? `${s.holes.length} holes` : `overview only, flyover along ${s.tour?.length ?? 0} mapped corridors`} → data/scenes/${row.slug}/`,
      );
    } catch (e) {
      console.error(`scene ${row.slug}: ${(e as Error).message}`);
      if (!args.all) process.exitCode = 1;
    }
  }
}

// re-exported for tests / other tools
export { lngToTileX, latToTileY };
