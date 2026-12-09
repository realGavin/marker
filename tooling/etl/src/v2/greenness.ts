import { fromUrl, type GeoTIFF } from "geotiff";
import type { PlaceRow } from "../types.js";
import type { V2Args } from "./args.js";
import { DATA, selectCourses, writeJson } from "./course.js";
import { buildHoles, holesPath, readHoles, type HolesFile } from "./holes-v2.js";
import { fetchRetry, USER_AGENT } from "./http.js";
import { LocalFrame, median, samplePolyline, type LngLat } from "./geo.js";

/**
 * `etl greenness` → data/greenness/{slug}.json (contract §4.5 course_greenness).
 *
 * Source: Sentinel-2 L2A COGs found via Element 84 Earth Search STAC
 * (collection sentinel-2-l2a), last 26 weeks, eo:cloud_cover < 40 (whole-tile
 * figure). For each scene we HTTP-range-read only the windows covering our
 * sample points from B04 (red, 10 m), B08 (NIR, 10 m) and SCL (scene
 * classification, 20 m). Reflectance = DN × scale + offset from the asset's
 * `raster:bands`, except that the offset is skipped when the item says
 * `earthsearch:boa_offset_applied: true` (Element 84 pre-applied it).
 *
 * Samples: points every 25 m along every hole line (tee → green). A sample
 * is valid when SCL ∈ {4 vegetation, 5 bare soil, 7 unclassified} and both
 * bands are non-nodata; SCL 3 (cloud shadow), 8/9 (cloud), 10 (cirrus) count
 * as cloudy; 6 (water), 11 (snow), 0/1/2 are ignored. A scene is used only when
 * ≥ 50 % of samples are valid and ≤ 20 % are cloudy. Afterwards an isolated
 * dip > 0.2 below the median of the observations within ±21 days (needs ≥ 2)
 * is dropped as undetected haze/fog. cloudPct = cloudy samples / all samples (local
 * to the course, not the tile-wide figure, which is kept as sceneCloudPct).
 *
 * One observation per acquisition date: of the scenes on a date (MGRS tile
 * overlaps) the lowest-cloud one that passes the validity rule wins.
 * ndvi = median of per-sample NDVI = (nir − red) / (nir + red).
 *
 * Status thresholds (turf on hole lines, 10 m pixels mix fairway/rough/tees):
 *   ndvi ≥ 0.50                 → green  (actively growing turf)
 *   ndvi < 0.50, in season      → brown  (stressed/dry turf while it should grow)
 *   ndvi < 0.50, off season     → dormant
 * Season: attrs.seasonMonths [start, end] (wrap allowed) when present; else a
 * latitude heuristic for the dormant window: lat ≥ 42° Nov–Mar, 36–42° Dec–Mar,
 * < 36° Dec–Feb (warm-season grasses go dormant even in the south).
 */

const STAC = "https://earth-search.aws.element84.com/v1/search";
const GREEN_NDVI = 0.5;
const SAMPLE_STEP_M = 25;
const MIN_VALID = 0.5;
const VALID_SCL = new Set([4, 5, 7]);
const CLOUD_SCL = new Set([3, 8, 9, 10]);
/** Scenes with more than this share of cloudy samples over the course are skipped (thin cloud nearby leaks into "valid" pixels). */
const MAX_LOCAL_CLOUD = 0.2;
/** Haze filter: drop an observation > this far below the median of its ±21-day neighbours (≥ 2 of them). */
const HAZE_DROP = 0.2;

export interface GreennessObs {
  observedOn: string;
  ndvi: number;
  status: "green" | "brown" | "dormant";
  cloudPct: number;
  sceneCloudPct: number;
  validSamples: number;
  itemId: string;
}

export interface GreennessFile {
  slug: string;
  generatedAt: string;
  source: "sentinel-2-l2a";
  method: "ndvi-holes-v1";
  window: { from: string; to: string };
  samplePoints: number;
  scenesConsidered: number;
  observations: GreennessObs[];
}

export const greennessPath = (slug: string) => `${DATA}greenness/${slug}.json`;

interface StacAsset {
  href: string;
  "raster:bands"?: { nodata?: number; scale?: number; offset?: number }[];
  "proj:transform"?: number[];
}
interface StacItem {
  id: string;
  properties: Record<string, unknown> & { datetime: string; "eo:cloud_cover"?: number; "proj:epsg"?: number; "proj:code"?: string };
  assets: Record<string, StacAsset>;
}

async function stacSearch(bbox: [number, number, number, number], from: string, to: string): Promise<StacItem[]> {
  const items: StacItem[] = [];
  let body: Record<string, unknown> | null = {
    collections: ["sentinel-2-l2a"],
    bbox,
    datetime: `${from}T00:00:00Z/${to}T23:59:59Z`,
    query: { "eo:cloud_cover": { lt: 40 } },
    limit: 100,
  };
  for (let page = 0; body && page < 10; page++) {
    const res = await fetchRetry(STAC, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      timeoutMs: 60_000,
    });
    const json = (await res.json()) as { features: StacItem[]; links?: { rel: string; body?: Record<string, unknown> }[] };
    items.push(...json.features);
    const next = json.links?.find((l) => l.rel === "next");
    body = next?.body ? { ...body, ...next.body } : null;
  }
  return items;
}

// ---- UTM forward projection (WGS84, Snyder 1987), enough for EPSG:326xx/327xx
function utmForward(lng: number, lat: number, zone: number, south: boolean): [number, number] {
  const a = 6378137, f = 1 / 298.257223563, k0 = 0.9996;
  const e2 = f * (2 - f), ep2 = e2 / (1 - e2);
  const φ = (lat * Math.PI) / 180, λ = (lng * Math.PI) / 180;
  const λ0 = (((zone - 1) * 6 - 180 + 3) * Math.PI) / 180;
  const N = a / Math.sqrt(1 - e2 * Math.sin(φ) ** 2);
  const T = Math.tan(φ) ** 2, C = ep2 * Math.cos(φ) ** 2, A = Math.cos(φ) * (λ - λ0);
  const M =
    a *
    ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * φ -
      ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * φ) +
      ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * φ) -
      ((35 * e2 ** 3) / 3072) * Math.sin(6 * φ));
  const x = k0 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T ** 2 + 72 * C - 58 * ep2) * A ** 5) / 120) + 500000;
  let y =
    k0 *
    (M + N * Math.tan(φ) * (A ** 2 / 2 + ((5 - T + 9 * C + 4 * C ** 2) * A ** 4) / 24 + ((61 - 58 * T + T ** 2 + 600 * C - 330 * ep2) * A ** 6) / 720));
  if (south) y += 10_000_000;
  return [x, y];
}

function epsgOf(item: StacItem): number | null {
  const e = item.properties["proj:epsg"] ?? Number(String(item.properties["proj:code"] ?? "").replace(/^EPSG:/, ""));
  return Number.isFinite(e) && e ? Number(e) : null;
}

/** Read the pixels under `pts` (projected x/y) from one COG band, nearest-neighbour. */
async function readAt(asset: StacAsset, pts: [number, number][]): Promise<{ values: number[]; nodata: number | null }> {
  const tr = asset["proj:transform"];
  const tiff: GeoTIFF = await fromUrl(asset.href, { headers: { "User-Agent": USER_AGENT } } as never);
  const img = await tiff.getImage();
  let ox: number, oy: number, rx: number, ry: number;
  if (tr && tr.length >= 6) {
    [rx, , ox, , ry, oy] = tr as [number, number, number, number, number, number];
    ry = Math.abs(ry);
  } else {
    [ox, oy] = img.getOrigin() as [number, number];
    const r = img.getResolution();
    rx = r[0]!;
    ry = Math.abs(r[1]!);
  }
  const cols = pts.map(([x]) => Math.floor((x - ox) / rx));
  const rows = pts.map(([, y]) => Math.floor((oy - y) / ry));
  const w = img.getWidth(), h = img.getHeight();
  const c0 = Math.max(0, Math.min(...cols)), c1 = Math.min(w - 1, Math.max(...cols));
  const r0 = Math.max(0, Math.min(...rows)), r1 = Math.min(h - 1, Math.max(...rows));
  const nodata = asset["raster:bands"]?.[0]?.nodata ?? null;
  if (c0 > c1 || r0 > r1) return { values: pts.map(() => nodata ?? 0), nodata };
  const ras = (await img.readRasters({ window: [c0, r0, c1 + 1, r1 + 1], interleave: false })) as unknown as ArrayLike<number>[];
  const band = ras[0]!;
  const ww = c1 - c0 + 1;
  return {
    values: pts.map((_, i) => {
      const c = cols[i]!, r = rows[i]!;
      if (c < c0 || c > c1 || r < r0 || r > r1) return nodata ?? 0;
      return band[(r - r0) * ww + (c - c0)]!;
    }),
    nodata,
  };
}

function offSeason(month: number, row: PlaceRow): boolean {
  const sm = row.attrs.seasonMonths;
  if (sm) {
    const [s, e] = sm;
    const inSeason = s <= e ? month >= s && month <= e : month >= s || month <= e;
    return !inSeason;
  }
  const lat = Math.abs(row.lat);
  if (lat >= 42) return month >= 11 || month <= 3;
  if (lat >= 36) return month === 12 || month <= 3;
  return month === 12 || month <= 2;
}

export function classify(ndvi: number, observedOn: string, row: PlaceRow): GreennessObs["status"] {
  if (ndvi >= GREEN_NDVI) return "green";
  return offSeason(Number(observedOn.slice(5, 7)), row) ? "dormant" : "brown";
}

export async function buildGreenness(row: PlaceRow, hf: HolesFile, weeks = 26): Promise<GreennessFile> {
  const frame = new LocalFrame({ lat: row.lat, lng: row.lng });
  const pts: LngLat[] = [];
  for (const h of hf.holes) {
    const line = h.path.map((p) => frame.toXY(p));
    for (const q of samplePolyline(line, SAMPLE_STEP_M)) pts.push(frame.toLngLat(q.pt));
  }
  const lngs = pts.map((p) => p[0]), lats = pts.map((p) => p[1]);
  const bbox: [number, number, number, number] = [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)];
  const to = new Date();
  const from = new Date(to.getTime() - weeks * 7 * 86_400_000);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const items = await stacSearch(bbox, iso(from), iso(to));

  const byDate = new Map<string, StacItem[]>();
  for (const it of items) {
    const d = it.properties.datetime.slice(0, 10);
    (byDate.get(d) ?? byDate.set(d, []).get(d)!).push(it);
  }
  const observations: GreennessObs[] = [];
  for (const [date, list] of [...byDate.entries()].sort()) {
    list.sort((a, b) => (a.properties["eo:cloud_cover"] ?? 100) - (b.properties["eo:cloud_cover"] ?? 100));
    for (const it of list) {
      const epsg = epsgOf(it);
      const red = it.assets.red, nir = it.assets.nir, scl = it.assets.scl;
      if (!epsg || !red || !nir || !scl || !((epsg > 32600 && epsg <= 32660) || (epsg > 32700 && epsg <= 32760))) continue;
      const south = epsg > 32700;
      const zone = epsg % 100;
      const proj = pts.map((p) => utmForward(p[0], p[1], zone, south));
      try {
        const [r, n, s] = await Promise.all([readAt(red, proj), readAt(nir, proj), readAt(scl, proj)]);
        const rs = red["raster:bands"]?.[0], ns = nir["raster:bands"]?.[0];
        // Element 84 already subtracted the baseline-04.00 BOA offset from the DNs when
        // `earthsearch:boa_offset_applied` is true, but still advertises offset −0.1 in
        // raster:bands — applying it again drives red negative and NDVI above 1.
        const offsetApplied = it.properties["earthsearch:boa_offset_applied"] === true;
        const rOff = offsetApplied ? 0 : (rs?.offset ?? 0), nOff = offsetApplied ? 0 : (ns?.offset ?? 0);
        const ndvis: number[] = [];
        let cloudy = 0;
        for (let i = 0; i < pts.length; i++) {
          const cls = s.values[i]!;
          if (CLOUD_SCL.has(cls)) cloudy++;
          if (!VALID_SCL.has(cls)) continue;
          const rd = r.values[i]!, nd = n.values[i]!;
          if (rd === r.nodata || nd === n.nodata) continue;
          const rr = rd * (rs?.scale ?? 1e-4) + rOff;
          const nn = nd * (ns?.scale ?? 1e-4) + nOff;
          if (rr <= 0 || nn <= 0 || rr + nn <= 0.01) continue;
          ndvis.push((nn - rr) / (nn + rr));
        }
        if (ndvis.length < MIN_VALID * pts.length || cloudy > MAX_LOCAL_CLOUD * pts.length) continue;
        const ndvi = Math.round(median(ndvis)! * 1000) / 1000;
        observations.push({
          observedOn: date,
          ndvi,
          status: classify(ndvi, date, row),
          cloudPct: Math.round((1000 * cloudy) / pts.length) / 10,
          sceneCloudPct: Math.round((it.properties["eo:cloud_cover"] ?? 0) * 10) / 10,
          validSamples: ndvis.length,
          itemId: it.id,
        });
        break;
      } catch (e) {
        console.warn(`greenness ${row.slug}: ${it.id}: ${(e as Error).message}`);
      }
    }
  }
  // Haze/fog that SCL misses depresses NDVI for one date; turf can't drop and
  // recover by 0.2+ within three weeks, so such isolated dips are discarded.
  const day = (d: string) => Date.parse(d) / 86_400_000;
  const kept = observations.filter((o) => {
    const near = observations.filter((x) => x !== o && Math.abs(day(x.observedOn) - day(o.observedOn)) <= 21).map((x) => x.ndvi);
    if (near.length < 2) return true;
    const drop = median(near)! - o.ndvi > HAZE_DROP;
    if (drop) console.log(`greenness ${row.slug}: ${o.observedOn} ndvi ${o.ndvi} dropped as a likely haze outlier (neighbours ~${median(near)!.toFixed(2)})`);
    return !drop;
  });
  return {
    slug: row.slug,
    generatedAt: new Date().toISOString(),
    source: "sentinel-2-l2a",
    method: "ndvi-holes-v1",
    window: { from: iso(from), to: iso(to) },
    samplePoints: pts.length,
    scenesConsidered: items.length,
    observations: kept,
  };
}

export async function greenness(args: V2Args): Promise<void> {
  const weeks = Number(args.get("weeks") ?? 26);
  for (const row of await selectCourses(args)) {
    let hf = await readHoles(row.slug);
    if (!hf && args.all) continue;
    try {
      if (!hf) {
        hf = await buildHoles(row, args.force);
        await writeJson(holesPath(row.slug), hf, true);
      }
      const g = await buildGreenness(row, hf, weeks);
      await writeJson(greennessPath(row.slug), g, true);
      const nd = g.observations.map((o) => o.ndvi);
      console.log(
        `greenness ${row.slug}: ${g.observations.length} observations from ${g.scenesConsidered} scenes, ${g.samplePoints} samples` +
          (nd.length ? `, NDVI ${Math.min(...nd)}–${Math.max(...nd)}` : ""),
      );
      for (const o of g.observations) console.log(`  ${o.observedOn} ndvi=${o.ndvi} ${o.status} cloud=${o.cloudPct}% (${o.itemId})`);
    } catch (e) {
      console.error(`greenness ${row.slug}: ${(e as Error).message}`);
      if (!args.all) process.exitCode = 1;
    }
  }
}
