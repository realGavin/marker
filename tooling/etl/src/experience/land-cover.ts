import { fromUrl, type GeoTIFFImage } from "geotiff";
import type { LngLat } from "../v2/geo.js";
import type { HoleLandscape } from "./rules.js";

const WORLDCOVER = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map";
const images = new Map<string, Promise<GeoTIFFImage>>();
const OPEN_CLASSES = new Set([20, 30, 40, 60]);
const KNOWN_CLASSES = new Set([10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 100]);

function tileKey([lng, lat]: LngLat) {
  const south = Math.floor(lat / 3) * 3;
  const west = Math.floor(lng / 3) * 3;
  return `${south < 0 ? "S" : "N"}${String(Math.abs(south)).padStart(2, "0")}${west < 0 ? "W" : "E"}${String(Math.abs(west)).padStart(3, "0")}`;
}

function imageFor(key: string) {
  const current = images.get(key);
  if (current) {
    images.delete(key);
    images.set(key, current);
    return current;
  }
  if (images.size >= 16) images.delete(images.keys().next().value!);
  const image = fromUrl(`${WORLDCOVER}/ESA_WorldCover_10m_2021_v200_${key}_Map.tif`, undefined, AbortSignal.timeout(18_000))
    .then((tiff) => tiff.getImage());
  images.set(key, image);
  // Failed metadata downloads remain retryable.
  void image.catch(() => { if (images.get(key) === image) images.delete(key); });
  return image;
}

async function sampleTile(key: string, points: { hole: number; p: LngLat }[]) {
  const image = await imageFor(key);
  const [west, south, east, north] = image.getBoundingBox() as [number, number, number, number];
  const width = image.getWidth(), height = image.getHeight();
  const pixels = points.map(({ hole, p: [lng, lat] }) => ({
    hole,
    x: Math.min(width - 1, Math.max(0, Math.floor((lng - west) * width / (east - west)))),
    y: Math.min(height - 1, Math.max(0, Math.floor((north - lat) * height / (north - south)))),
  }));
  const left = Math.min(...pixels.map(({ x }) => x)), right = Math.max(...pixels.map(({ x }) => x));
  const top = Math.min(...pixels.map(({ y }) => y)), bottom = Math.max(...pixels.map(({ y }) => y));
  const windowWidth = right - left + 1;
  const data = await image.readRasters({
    window: [left, top, right + 1, bottom + 1],
    samples: [0], interleave: true, signal: AbortSignal.timeout(24_000),
  });
  return pixels.map(({ hole, x, y }) => ({ hole, value: data[(y - top) * windowWidth + x - left] }));
}

/** One window per WorldCover tile encountered on the course. Unknown cells are never open land. */
export async function routingLandCover(holes: { sides: LngLat[] }[]): Promise<HoleLandscape["land"][]> {
  const tiles = new Map<string, { hole: number; p: LngLat }[]>();
  for (const [hole, { sides }] of holes.entries()) {
    for (const p of sides) {
      const key = tileKey(p);
      const group = tiles.get(key) ?? [];
      group.push({ hole, p });
      tiles.set(key, group);
    }
  }

  const classified = await Promise.all([...tiles].map(([key, points]) => sampleTile(key, points)));
  const counts = holes.map(() => ({ known: 0, trees: 0, open: 0, desert: 0 }));
  for (const { hole, value } of classified.flat()) {
    if (typeof value !== "number" || !KNOWN_CLASSES.has(value)) continue;
    const tally = counts[hole]!;
    tally.known++;
    if (value === 10 || value === 95) tally.trees++;
    if (OPEN_CLASSES.has(value)) tally.open++;
    if (value === 20 || value === 60) tally.desert++;
  }
  return counts.map(({ known, trees, open, desert }, i) => {
    const samples = holes[i]!.sides.length;
    return samples && known / samples >= 0.8
      ? { trees: trees / samples, openGround: open / samples, desertGround: desert / samples }
      : undefined;
  });
}
