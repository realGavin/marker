import type { PlaceRow } from "../types.js";
import { LocalFrame, type XY } from "../v2/geo.js";
import { Heightmap } from "../v2/terrain.js";

const RADIUS = 5_000;
const STEP = 500;
const SAMPLES: XY[] = [];
for (let x = -RADIUS; x <= RADIUS; x += STEP) {
  for (let y = -RADIUS; y <= RADIUS; y += STEP) {
    if (Math.hypot(x, y) <= RADIUS) SAMPLES.push([x, y]);
  }
}

/** Robust relief in a 5 km radius. Samples over marine bathymetry are excluded. */
export async function localRelief(course: PlaceRow) {
  const frame = new LocalFrame({ lat: course.lat, lng: course.lng });
  const [west, south] = frame.toLngLat([-RADIUS, -RADIUS]);
  const [east, north] = frame.toLngLat([RADIUS, RADIUS]);
  const surface = await Heightmap.forBBox([west, south, east, north], 9);
  const values = SAMPLES.map((point) => surface.elevAt(frame.toLngLat(point)))
    .filter((value) => Number.isFinite(value) && value >= 0)
    .sort((a, b) => a - b);
  if (values.length < SAMPLES.length * 0.65) return undefined;
  const percentile = (p: number) => values[Math.round(p * (values.length - 1))]!;
  return Math.round(percentile(0.9) - percentile(0.1));
}
