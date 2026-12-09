import { pointInPoly, polyBounds, type Poly, type XY } from "./geo.js";

/**
 * Flyover route for courses whose holes are not mapped in OSM (overview-only scenes).
 *
 * The only open data on where the golf is, is the course's leisure=golf_course area(s). On many
 * courses (e.g. Talega) those are long corridors that wind between housing. This finds the
 * centreline of each corridor and orders them into one tour:
 *   1. rasterise the areas on a 5 m grid (scene x/z frame);
 *   2. chamfer distance-to-edge per cell;
 *   3. per connected corridor (≥ 2 ha): its two farthest-apart cells by walking distance, then the
 *      cheapest path between them where cost rises near the edges, i.e. the centreline;
 *   4. thin to ~20 m spacing, smooth, and chain the corridors nearest-end-first starting in the west.
 * The result is derived geometry, not hole data: the viewer labels it "Course flyover".
 */

const CELL = 5;
const MIN_AREA_M2 = 20_000;

export function tourPaths(areas: Poly[], width: number, depth: number): [number, number][][] {
  if (!areas.length) return [];
  const gw = Math.ceil(width / CELL), gh = Math.ceil(depth / CELL);
  const x0 = -width / 2, z0 = -depth / 2;
  const cx = (i: number) => x0 + (i + 0.5) * CELL, cz = (j: number) => z0 + (j + 0.5) * CELL;
  const mask = new Uint8Array(gw * gh);
  const boxes = areas.map((a) => polyBounds(a));
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      const p: XY = [cx(i), cz(j)];
      for (let k = 0; k < areas.length; k++) {
        const b = boxes[k]!;
        if (p[0] < b[0] || p[0] > b[2] || p[1] < b[1] || p[1] > b[3]) continue;
        if (pointInPoly(p, areas[k]!)) { mask[j * gw + i] = 1; break; }
      }
    }
  }

  // chamfer (3-4) distance to the nearest outside cell, in cells
  const INF = 1e9;
  const dt = new Float32Array(gw * gh);
  for (let k = 0; k < dt.length; k++) dt[k] = mask[k] ? INF : 0;
  const at = (i: number, j: number) => (i < 0 || j < 0 || i >= gw || j >= gh ? 0 : dt[j * gw + i]!);
  for (let j = 0; j < gh; j++)
    for (let i = 0; i < gw; i++) {
      const k = j * gw + i;
      if (!mask[k]) continue;
      dt[k] = Math.min(dt[k]!, at(i - 1, j) + 3, at(i, j - 1) + 3, at(i - 1, j - 1) + 4, at(i + 1, j - 1) + 4);
    }
  for (let j = gh - 1; j >= 0; j--)
    for (let i = gw - 1; i >= 0; i--) {
      const k = j * gw + i;
      if (!mask[k]) continue;
      dt[k] = Math.min(dt[k]!, at(i + 1, j) + 3, at(i, j + 1) + 3, at(i + 1, j + 1) + 4, at(i - 1, j + 1) + 4);
    }
  for (let k = 0; k < dt.length; k++) dt[k] = dt[k]! / 3;

  const N8: [number, number, number][] = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];

  /** Dijkstra from `src` over the component; returns distances and predecessors. */
  const dijkstra = (src: number, comp: Int32Array, id: number, weighted: boolean) => {
    const dist = new Float64Array(gw * gh).fill(Infinity);
    const prev = new Int32Array(gw * gh).fill(-1);
    const heap: [number, number][] = [];
    const push = (d: number, k: number) => {
      heap.push([d, k]);
      let c = heap.length - 1;
      while (c > 0) { const p = (c - 1) >> 1; if (heap[p]![0] <= heap[c]![0]) break; [heap[p], heap[c]] = [heap[c]!, heap[p]!]; c = p; }
    };
    const pop = () => {
      const top = heap[0]!, last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        let c = 0;
        for (;;) {
          const l = 2 * c + 1, r = l + 1;
          let m = c;
          if (l < heap.length && heap[l]![0] < heap[m]![0]) m = l;
          if (r < heap.length && heap[r]![0] < heap[m]![0]) m = r;
          if (m === c) break;
          [heap[m], heap[c]] = [heap[c]!, heap[m]!];
          c = m;
        }
      }
      return top;
    };
    dist[src] = 0;
    push(0, src);
    while (heap.length) {
      const [d, k] = pop();
      if (d > dist[k]!) continue;
      const i = k % gw, j = (k - i) / gw;
      for (const [di, dj, len] of N8) {
        const ni = i + di, nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= gw || nj >= gh) continue;
        const nk = nj * gw + ni;
        if (comp[nk] !== id) continue;
        const e = dt[nk]!;
        const step = weighted ? len * (1 + 60 / ((1 + e) * (1 + e))) : len;
        const nd = d + step;
        if (nd < dist[nk]!) { dist[nk] = nd; prev[nk] = k; push(nd, nk); }
      }
    }
    return { dist, prev };
  };

  // connected components (8-neighbour)
  const comp = new Int32Array(gw * gh).fill(-1);
  const comps: number[][] = [];
  for (let k = 0; k < mask.length; k++) {
    if (!mask[k] || comp[k] !== -1) continue;
    const id = comps.length, cells = [k];
    comp[k] = id;
    for (let q = 0; q < cells.length; q++) {
      const c = cells[q]!, i = c % gw, j = (c - i) / gw;
      for (const [di, dj] of N8) {
        const ni = i + di, nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= gw || nj >= gh) continue;
        const nk = nj * gw + ni;
        if (mask[nk] && comp[nk] === -1) { comp[nk] = id; cells.push(nk); }
      }
    }
    comps.push(cells);
  }

  const lines: XY[][] = [];
  comps.forEach((cells, id) => {
    if (cells.length * CELL * CELL < MIN_AREA_M2) return;
    const far = (src: number) => {
      const { dist } = dijkstra(src, comp, id, false);
      let best = src;
      for (const c of cells) if (dist[c]! > dist[best]!) best = c;
      return best;
    };
    const a = far(cells[0]!), b = far(a);
    const { prev } = dijkstra(a, comp, id, true);
    const path: number[] = [];
    for (let k = b; k !== -1; k = prev[k]!) path.push(k);
    path.reverse();
    // trim the ends (they hug the corridor tips), thin to ~20 m, smooth
    const trim = Math.min(Math.floor(path.length * 0.04), 8);
    const kept = path.slice(trim, path.length - trim).filter((_, n, arr) => n % 4 === 0 || n === arr.length - 1);
    const pts: XY[] = kept.map((k) => { const i = k % gw; return [cx(i), cz((k - i) / gw)]; });
    const sm: XY[] = pts.map((_, n) => {
      let sx = 0, sz = 0, c = 0;
      for (let m = Math.max(0, n - 2); m <= Math.min(pts.length - 1, n + 2); m++) { sx += pts[m]![0]; sz += pts[m]![1]; c++; }
      return [sx / c, sz / c];
    });
    if (sm.length >= 3) lines.push(sm);
  });
  if (!lines.length) return [];

  // chain: start at the westernmost end, then always fly to the nearest unvisited corridor end
  const out: XY[][] = [];
  const left = lines.slice();
  let first = 0, firstRev = false, minX = Infinity;
  left.forEach((l, n) => {
    if (l[0]![0] < minX) { minX = l[0]![0]; first = n; firstRev = false; }
    if (l[l.length - 1]![0] < minX) { minX = l[l.length - 1]![0]; first = n; firstRev = true; }
  });
  let cur = left.splice(first, 1)[0]!;
  if (firstRev) cur = cur.slice().reverse();
  out.push(cur);
  while (left.length) {
    const end = out[out.length - 1]![out[out.length - 1]!.length - 1]!;
    let best = 0, rev = false, bd = Infinity;
    left.forEach((l, n) => {
      const d0 = Math.hypot(l[0]![0] - end[0], l[0]![1] - end[1]);
      const d1 = Math.hypot(l[l.length - 1]![0] - end[0], l[l.length - 1]![1] - end[1]);
      if (d0 < bd) { bd = d0; best = n; rev = false; }
      if (d1 < bd) { bd = d1; best = n; rev = true; }
    });
    let next = left.splice(best, 1)[0]!;
    if (rev) next = next.slice().reverse();
    out.push(next);
  }
  const r1 = (n: number) => Math.round(n * 10) / 10;
  return out.map((l) => l.map(([x, z]) => [r1(x), r1(z)] as [number, number]));
}
