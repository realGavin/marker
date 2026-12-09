/**
 * Small geometry kit for course-scale work (a few km across). Two coordinate
 * systems are used throughout V2:
 *
 *  - WGS84 `LngLat` = [lng, lat] degrees (GeoJSON order).
 *  - A local metric frame `XY` = [x, y] metres, x east, y NORTH, centred on an
 *    origin, built with an equirectangular approximation (cos(lat0) scaling).
 *    Error over a 3 km course is < 0.1%, far below OSM mapping noise.
 *
 * NB the scene manifest (scene.ts) uses three.js axes — x east, z SOUTH — so it
 * flips the sign of y when it writes. Everything analytical (DNA, holes) stays
 * in this x-east/y-north frame.
 */

export type LngLat = [number, number];
export type XY = [number, number];
export type BBox = [number, number, number, number]; // west, south, east, north

const R_EARTH_M = 6_371_008.8;
const DEG = Math.PI / 180;

export function haversineM(a: LngLat, b: LngLat): number {
  const dLat = (b[1] - a[1]) * DEG;
  const dLon = (b[0] - a[0]) * DEG;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * DEG) * Math.cos(b[1] * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH_M * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function lineLengthM(line: LngLat[]): number {
  let m = 0;
  for (let i = 1; i < line.length; i++) m += haversineM(line[i - 1]!, line[i]!);
  return m;
}

export class LocalFrame {
  readonly mPerDegLat: number;
  readonly mPerDegLng: number;
  constructor(readonly origin: { lat: number; lng: number }) {
    this.mPerDegLat = R_EARTH_M * DEG;
    this.mPerDegLng = R_EARTH_M * DEG * Math.cos(origin.lat * DEG);
  }
  toXY(p: LngLat): XY {
    return [(p[0] - this.origin.lng) * this.mPerDegLng, (p[1] - this.origin.lat) * this.mPerDegLat];
  }
  toLngLat(p: XY): LngLat {
    return [this.origin.lng + p[0] / this.mPerDegLng, this.origin.lat + p[1] / this.mPerDegLat];
  }
}

export const dist = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function polylineLength(line: XY[]): number {
  let m = 0;
  for (let i = 1; i < line.length; i++) m += dist(line[i - 1]!, line[i]!);
  return m;
}

/** Closest point on segment ab to p, with parameter t in [0,1]. */
export function closestOnSegment(p: XY, a: XY, b: XY): { pt: XY; t: number; d: number } {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  const pt: XY = [a[0] + t * dx, a[1] + t * dy];
  return { pt, t, d: dist(p, pt) };
}

/** Distance from p to a polyline plus the along-line distance (m) of the closest point. */
export function projectOnPolyline(p: XY, line: XY[]): { d: number; along: number; pt: XY } {
  let best = { d: Infinity, along: 0, pt: line[0]! };
  let acc = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!, b = line[i]!;
    const seg = dist(a, b);
    const c = closestOnSegment(p, a, b);
    if (c.d < best.d) best = { d: c.d, along: acc + c.t * seg, pt: c.pt };
    acc += seg;
  }
  return best;
}

/** Points every `step` metres along a polyline (always includes both ends), with unit tangents. */
export function samplePolyline(line: XY[], step: number): { pt: XY; along: number; dir: XY }[] {
  const out: { pt: XY; along: number; dir: XY }[] = [];
  if (line.length < 2) return line.map((pt) => ({ pt, along: 0, dir: [0, 1] as XY }));
  let acc = 0;
  let next = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!, b = line[i]!;
    const seg = dist(a, b);
    if (seg === 0) continue;
    const dir: XY = [(b[0] - a[0]) / seg, (b[1] - a[1]) / seg];
    while (next <= acc + seg + 1e-9) {
      const t = (next - acc) / seg;
      out.push({ pt: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])], along: next, dir });
      next += step;
    }
    acc += seg;
  }
  const last = line[line.length - 1]!;
  if (out.length === 0 || dist(out[out.length - 1]!.pt, last) > 0.5) {
    const a = line[line.length - 2]!;
    const seg = dist(a, last) || 1;
    out.push({ pt: last, along: acc, dir: [(last[0] - a[0]) / seg, (last[1] - a[1]) / seg] });
  }
  return out;
}

/** Ray-casting point-in-polygon on a single ring (closed or open). */
export function pointInRing(p: XY, ring: XY[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** A polygon = outer rings + inner rings (holes), as produced by OSM multipolygons. */
export interface Poly {
  outer: XY[][];
  inner: XY[][];
}

export function pointInPoly(p: XY, poly: Poly): boolean {
  let inOuter = false;
  for (const r of poly.outer) if (pointInRing(p, r)) inOuter = !inOuter;
  if (!inOuter) return false;
  for (const r of poly.inner) if (pointInRing(p, r)) return false;
  return true;
}

export function ringArea(ring: XY[]): number {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += (ring[j]![0] + ring[i]![0]) * (ring[j]![1] - ring[i]![1]);
  return Math.abs(s) / 2;
}

export function polyArea(poly: Poly): number {
  return poly.outer.reduce((s, r) => s + ringArea(r), 0) - poly.inner.reduce((s, r) => s + ringArea(r), 0);
}

/** Area-weighted centroid of a ring (falls back to vertex mean for degenerate rings). */
export function ringCentroid(ring: XY[]): XY {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const f = ring[j]![0] * ring[i]![1] - ring[i]![0] * ring[j]![1];
    a += f;
    cx += (ring[j]![0] + ring[i]![0]) * f;
    cy += (ring[j]![1] + ring[i]![1]) * f;
  }
  if (Math.abs(a) < 1e-9) {
    const n = ring.length || 1;
    return [ring.reduce((s, p) => s + p[0], 0) / n, ring.reduce((s, p) => s + p[1], 0) / n];
  }
  return [cx / (3 * a), cy / (3 * a)];
}

export function polyCentroid(poly: Poly): XY {
  let best: XY = [0, 0], bestA = -1;
  for (const r of poly.outer) {
    const a = ringArea(r);
    if (a > bestA) {
      bestA = a;
      best = ringCentroid(r);
    }
  }
  return best;
}

/** Distance from p to the nearest polygon edge (0 if inside). */
export function distToPoly(p: XY, poly: Poly): number {
  if (pointInPoly(p, poly)) return 0;
  let best = Infinity;
  for (const r of [...poly.outer, ...poly.inner]) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) best = Math.min(best, closestOnSegment(p, r[j]!, r[i]!).d);
  }
  return best;
}

export function polyBounds(poly: Poly): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of poly.outer)
    for (const [x, y] of r) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  return [x0, y0, x1, y1];
}

/**
 * Intersections of the infinite line p + s·d with every polygon edge,
 * returned as sorted signed parameters s (metres when d is a unit vector).
 */
export function lineIntersections(p: XY, d: XY, poly: Poly): number[] {
  const out: number[] = [];
  for (const r of [...poly.outer, ...poly.inner]) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const a = r[j]!, b = r[i]!;
      const ex = b[0] - a[0], ey = b[1] - a[1];
      const den = d[0] * ey - d[1] * ex;
      if (Math.abs(den) < 1e-12) continue;
      const wx = a[0] - p[0], wy = a[1] - p[1];
      const s = (wx * ey - wy * ex) / den;
      const u = (wx * d[1] - wy * d[0]) / den;
      if (u >= 0 && u < 1) out.push(s);
    }
  }
  return out.sort((x, y) => x - y);
}

/** Sutherland–Hodgman clip of a ring against an axis-aligned rectangle. */
export function clipRingToRect(ring: XY[], x0: number, y0: number, x1: number, y1: number): XY[] {
  type Edge = (p: XY) => boolean;
  const clipAgainst = (pts: XY[], inside: Edge, intersect: (a: XY, b: XY) => XY): XY[] => {
    const out: XY[] = [];
    for (let i = 0; i < pts.length; i++) {
      const cur = pts[i]!, prev = pts[(i + pts.length - 1) % pts.length]!;
      const ci = inside(cur), pi = inside(prev);
      if (ci) {
        if (!pi) out.push(intersect(prev, cur));
        out.push(cur);
      } else if (pi) out.push(intersect(prev, cur));
    }
    return out;
  };
  const atX = (x: number) => (a: XY, b: XY): XY => [x, a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])];
  const atY = (y: number) => (a: XY, b: XY): XY => [a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]), y];
  let pts = ring;
  pts = clipAgainst(pts, (p) => p[0] >= x0, atX(x0));
  if (pts.length) pts = clipAgainst(pts, (p) => p[0] <= x1, atX(x1));
  if (pts.length) pts = clipAgainst(pts, (p) => p[1] >= y0, atY(y0));
  if (pts.length) pts = clipAgainst(pts, (p) => p[1] <= y1, atY(y1));
  return pts;
}

/** Deterministic PRNG (mulberry32) seeded from a string, so scene output is reproducible. */
export function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const M_TO_YD = 1.0936133;
export const M_TO_FT = 3.2808399;
export const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
export const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
