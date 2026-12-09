import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fromArrayBuffer } from "geotiff";
import sharp from "sharp";
import { DATA, exists } from "./course.js";
import { fetchRetry } from "./http.js";
import type { BBox, LngLat } from "./geo.js";

/**
 * AWS Terrain Tiles (Terrarium PNG, public, no key). Tiles are cached under
 * data/terrarium/{z}/{x}/{y}.png and stitched into an in-memory elevation
 * mosaic (metres) for a bbox. Sampling is bilinear between pixel centres.
 * At z15 a pixel is ~4.8 m × cos(lat) — finer than the 10 m 3DEP source for
 * most of the US, so z15 is the useful ceiling.
 */

const TILE_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium";
const TILE_DIR = DATA + "terrarium/";

export const decodeTerrarium = (r: number, g: number, b: number) => r * 256 + g + b / 256 - 32768;

export function lngToTileX(lng: number, z: number): number {
  return ((lng + 180) / 360) * 2 ** z;
}
export function latToTileY(lat: number, z: number): number {
  const φ = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(φ) + 1 / Math.cos(φ)) / Math.PI) / 2) * 2 ** z;
}

async function tileElevations(z: number, x: number, y: number): Promise<Float32Array> {
  const file = `${TILE_DIR}${z}/${x}/${y}.png`;
  let png: Buffer;
  if (await exists(file)) png = await readFile(file);
  else {
    const res = await fetchRetry(`${TILE_URL}/${z}/${x}/${y}.png`, { timeoutMs: 30_000 });
    png = Buffer.from(await res.arrayBuffer());
    await mkdir(`${TILE_DIR}${z}/${x}`, { recursive: true });
    await writeFile(file, png);
  }
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.width !== 256 || info.height !== 256) throw new Error(`terrarium ${z}/${x}/${y}: unexpected size ${info.width}x${info.height}`);
  const out = new Float32Array(256 * 256);
  for (let i = 0; i < out.length; i++) out[i] = decodeTerrarium(data[i * 3]!, data[i * 3 + 1]!, data[i * 3 + 2]!);
  return out;
}

/** Any elevation raster the pipeline can sample (metres above sea level). */
export interface ElevationGrid {
  readonly source: "usgs-3dep" | "aws-terrarium";
  /** Approximate ground spacing of the samples, metres. */
  readonly spacingM: number;
  elevAt(p: LngLat): number;
}

export class Heightmap implements ElevationGrid {
  readonly source = "aws-terrarium" as const;
  get spacingM() {
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (this.py0 + this.height / 2)) / (256 * 2 ** this.z)))) * 180) / Math.PI;
    return (40_075_016.7 / 2 ** this.z / 256) * Math.cos((lat * Math.PI) / 180);
  }
  private constructor(
    readonly z: number,
    /** global pixel coordinate of mosaic pixel (0,0) */
    readonly px0: number,
    readonly py0: number,
    readonly width: number,
    readonly height: number,
    readonly data: Float32Array,
  ) {}

  /** Stitch every z-level tile touching `bbox` (+1 px margin so bilinear works at the edges). */
  static async forBBox(bbox: BBox, z = 15): Promise<Heightmap> {
    const tx0 = Math.floor(lngToTileX(bbox[0], z) - 1 / 256);
    const tx1 = Math.floor(lngToTileX(bbox[2], z) + 1 / 256);
    const ty0 = Math.floor(latToTileY(bbox[3], z) - 1 / 256);
    const ty1 = Math.floor(latToTileY(bbox[1], z) + 1 / 256);
    const nx = tx1 - tx0 + 1, ny = ty1 - ty0 + 1;
    if (nx * ny > 400) throw new Error(`terrain: bbox needs ${nx * ny} z${z} tiles — too large for a course`);
    const width = nx * 256, height = ny * 256;
    const data = new Float32Array(width * height);
    const jobs: [number, number][] = [];
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) jobs.push([tx, ty]);
    let i = 0;
    const worker = async () => {
      while (i < jobs.length) {
        const [tx, ty] = jobs[i++]!;
        const t = await tileElevations(z, tx, ty);
        const ox = (tx - tx0) * 256, oy = (ty - ty0) * 256;
        for (let r = 0; r < 256; r++) data.set(t.subarray(r * 256, r * 256 + 256), (oy + r) * width + ox);
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    return new Heightmap(z, tx0 * 256, ty0 * 256, width, height, data);
  }

  /** Elevation (m) at a WGS84 point, bilinear between pixel centres. */
  elevAt(p: LngLat): number {
    const gx = lngToTileX(p[0], this.z) * 256 - this.px0 - 0.5;
    const gy = latToTileY(p[1], this.z) * 256 - this.py0 - 0.5;
    const x0 = Math.max(0, Math.min(this.width - 2, Math.floor(gx)));
    const y0 = Math.max(0, Math.min(this.height - 2, Math.floor(gy)));
    const fx = Math.max(0, Math.min(1, gx - x0)), fy = Math.max(0, Math.min(1, gy - y0));
    const d = this.data, w = this.width;
    const a = d[y0 * w + x0]!, b = d[y0 * w + x0 + 1]!, c = d[(y0 + 1) * w + x0]!, e = d[(y0 + 1) * w + x0 + 1]!;
    return a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + e * fx * fy;
  }
}

/**
 * USGS 3DEP bare-earth DEM (public ImageServer, no key), the current national elevation survey:
 * mostly 1 m lidar, resampled here to ~2 m. AWS Terrain Tiles are built from an older 3DEP
 * snapshot, and where ground was regraded since (e.g. the south-east of Talega Golf Club, up to
 * 20 m off) they are wrong, so 3DEP is the default and Terrarium the fallback outside its coverage.
 * The service returns float32 GeoTIFF in EPSG:4326 and may widen the bbox to keep pixels square, so
 * sampling uses the bbox the GeoTIFF reports, not the one requested.
 */
const DEP3_URL = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage";
const DEP3_DIR = DATA + "3dep/";
const DEP3_TARGET_M = 2;
const DEP3_MAX_PX = 4000;
const NODATA = -9999;

export class Dep3Grid implements ElevationGrid {
  readonly source = "usgs-3dep" as const;
  private constructor(
    readonly bbox: BBox,
    readonly width: number,
    readonly height: number,
    readonly data: Float32Array,
    readonly spacingM: number,
  ) {}

  static async forBBox(bbox: BBox): Promise<Dep3Grid> {
    const margin = 0.0004; // ~40 m, so bilinear sampling at the bbox edge has neighbours
    const b: BBox = [bbox[0] - margin, bbox[1] - margin, bbox[2] + margin, bbox[3] + margin];
    const mPerDegLat = 111_320;
    const step = DEP3_TARGET_M / mPerDegLat; // square pixels in degrees (the service enforces this)
    let w = Math.ceil((b[2] - b[0]) / step), h = Math.ceil((b[3] - b[1]) / step);
    const k = Math.max(1, w / DEP3_MAX_PX, h / DEP3_MAX_PX);
    w = Math.round(w / k);
    h = Math.round(h / k);
    const key = createHash("sha1").update(`${b.map((v) => v.toFixed(6)).join(",")}:${w}x${h}`).digest("hex").slice(0, 16);
    const file = `${DEP3_DIR}${key}.tif`;
    let buf: Buffer;
    if (await exists(file)) buf = await readFile(file);
    else {
      const url =
        `${DEP3_URL}?bbox=${b.map((v) => v.toFixed(6)).join(",")}&bboxSR=4326&imageSR=4326&size=${w},${h}` +
        `&format=tiff&pixelType=F32&noData=${NODATA}&interpolation=RSP_BilinearInterpolation&f=image`;
      const res = await fetchRetry(url, { timeoutMs: 180_000 });
      if (!res.headers.get("content-type")?.includes("tiff")) throw new Error(`3DEP: non-TIFF response (${res.headers.get("content-type")})`);
      buf = Buffer.from(await res.arrayBuffer());
      await mkdir(DEP3_DIR, { recursive: true });
      await writeFile(file, buf);
    }
    const tiff = await fromArrayBuffer(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
    const img = await tiff.getImage();
    const [band] = (await img.readRasters()) as unknown as [ArrayLike<number>];
    const iw = img.getWidth(), ih = img.getHeight();
    const gb = img.getBoundingBox() as BBox;
    const data = Float32Array.from(band);
    let bad = 0;
    for (const v of data) if (!(v > -500 && v < 9000)) bad++;
    if (bad > data.length * 0.02) throw new Error(`3DEP: ${Math.round((bad / data.length) * 100)}% of the area has no data`);
    if (gb[0] > bbox[0] || gb[1] > bbox[1] || gb[2] < bbox[2] || gb[3] < bbox[3]) throw new Error("3DEP: returned raster does not cover the bbox");
    const midLat = ((gb[1] + gb[3]) / 2) * (Math.PI / 180);
    const spacingM = Math.max(((gb[3] - gb[1]) / ih) * mPerDegLat, ((gb[2] - gb[0]) / iw) * mPerDegLat * Math.cos(midLat));
    return new Dep3Grid(gb, iw, ih, data, spacingM);
  }

  /** Elevation (m) at a WGS84 point, bilinear between pixel centres (pixel 0,0 = north-west). */
  elevAt(p: LngLat): number {
    const [w, s, e, n] = this.bbox;
    const gx = ((p[0] - w) / (e - w)) * this.width - 0.5;
    const gy = ((n - p[1]) / (n - s)) * this.height - 0.5;
    const x0 = Math.max(0, Math.min(this.width - 2, Math.floor(gx)));
    const y0 = Math.max(0, Math.min(this.height - 2, Math.floor(gy)));
    const fx = Math.max(0, Math.min(1, gx - x0)), fy = Math.max(0, Math.min(1, gy - y0));
    const d = this.data, W = this.width;
    const a = d[y0 * W + x0]!, b = d[y0 * W + x0 + 1]!, c = d[(y0 + 1) * W + x0]!, f = d[(y0 + 1) * W + x0 + 1]!;
    return a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + f * fx * fy;
  }
}

/**
 * The elevation grid every pipeline step uses (holes, DNA, scenes): USGS 3DEP where it covers the
 * course, AWS Terrarium z15 otherwise. MARKER_ELEVATION=terrarium forces the old source.
 */
export async function elevationFor(bbox: BBox): Promise<ElevationGrid> {
  if (process.env.MARKER_ELEVATION !== "terrarium") {
    try {
      return await Dep3Grid.forBBox(bbox);
    } catch (e) {
      console.warn(`elevation: USGS 3DEP unavailable (${(e as Error).message}); using AWS Terrain Tiles`);
    }
  }
  return Heightmap.forBBox(bbox, 15);
}

/** Encode elevations (metres, row-major, north row first) as a Terrarium RGB PNG. */
export async function encodeTerrariumPng(elev: Float32Array, width: number, height: number): Promise<Buffer> {
  const buf = Buffer.alloc(width * height * 3);
  for (let i = 0; i < elev.length; i++) {
    const v = Math.max(0, Math.min(65535.996, elev[i]! + 32768));
    const r = Math.floor(v / 256);
    const g = Math.floor(v) % 256;
    const b = Math.min(255, Math.round((v - Math.floor(v)) * 256));
    buf[i * 3] = r;
    buf[i * 3 + 1] = g;
    buf[i * 3 + 2] = b;
  }
  return sharp(buf, { raw: { width, height, channels: 3 } }).png({ compressionLevel: 9 }).toBuffer();
}
