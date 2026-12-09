import { closestOnSegment, LocalFrame, type LngLat } from "../v2/geo.js";

const CELL = 0.04;
type Segment = [LngLat, LngLat];

export function buildCoastLookup(lines: LngLat[][]) {
  const grid = new Map<string, Segment[]>();
  for (const line of lines) {
    for (let index = 1; index < line.length; index++) {
      const a = line[index - 1]!, b = line[index]!;
      // Never bridge a longitude discontinuity through the whole country.
      if (Math.abs(a[0] - b[0]) > 180) continue;
      const segment: Segment = [a, b];
      const x0 = Math.floor(Math.min(a[0], b[0]) / CELL);
      const x1 = Math.floor(Math.max(a[0], b[0]) / CELL);
      const y0 = Math.floor(Math.min(a[1], b[1]) / CELL);
      const y1 = Math.floor(Math.max(a[1], b[1]) / CELL);
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          const key = `${x},${y}`;
          const segments = grid.get(key);
          if (segments) segments.push(segment);
          else grid.set(key, [segment]);
        }
      }
    }
  }

  return ([lng, lat]: LngLat) => {
    const frame = new LocalFrame({ lat, lng });
    const x = Math.floor(lng / CELL), y = Math.floor(lat / CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const segments = grid.get(`${x + dx},${y + dy}`) ?? [];
        if (segments.some(([a, b]) => closestOnSegment([0, 0], frame.toXY(a), frame.toXY(b)).d <= 500)) return true;
      }
    }
    return false;
  };
}
