#!/usr/bin/env node
/**
 * Synthetic scene fixture for viewer development (no ETL needed).
 *
 *   node packages/viewer/fixtures/make-fixture.mjs
 *
 * Writes packages/viewer/fixtures/demo/{scene.json,terrain.png,aerial.jpg} following the
 * scene manifest contract (docs/v2/architecture.md §3): rolling terrain with a valley and a
 * pond, an aerial-looking texture (fairways, greens, tees, bunkers, water, tree crowns,
 * cart paths), ~4000 trees and four holes (straight downhill par 4, par 3 over water,
 * dogleg-left par 5, uphill dogleg-right par 4).
 *
 * Uses `sharp` (hoisted from tooling/etl) to encode the PNG/JPEG.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const sharp = (await import("sharp")).default;

const OUT = join(dirname(fileURLToPath(import.meta.url)), "demo");
mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------- frame
const W = 1600; // x span (m, east)
const D = 1200; // z span (m, south)
const TW = 400; // terrain px
const TH = 300;
const AW = 2048; // aerial px
const AH = 1536;
const origin = { lat: 35.4612, lng: -80.8473 };
const mPerDegLat = 111_320;
const mPerDegLng = 111_320 * Math.cos((origin.lat * Math.PI) / 180);
const bbox = [
  +(origin.lng - W / 2 / mPerDegLng).toFixed(6),
  +(origin.lat - D / 2 / mPerDegLat).toFixed(6),
  +(origin.lng + W / 2 / mPerDegLng).toFixed(6),
  +(origin.lat + D / 2 / mPerDegLat).toFixed(6),
];

// ---------------------------------------------------------------- noise
function hash2(ix, iz, seed = 0) {
  let h = (ix * 374761393 + iz * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}
const fade = (t) => t * t * (3 - 2 * t);
function vnoise(x, z, seed = 0) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = fade(x - ix), fz = fade(z - iz);
  const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
  return (a + (b - a) * fx) * (1 - fz) + (c + (d - c) * fx) * fz;
}
function fbm(x, z, oct = 4, seed = 0) {
  let s = 0, amp = 0.5, f = 1;
  for (let i = 0; i < oct; i++) {
    s += amp * vnoise(x * f, z * f, seed + i * 17);
    f *= 2.03;
    amp *= 0.5;
  }
  return s; // ~0..1
}
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
let rngState = 12345;
const rand = () => {
  rngState = (Math.imul(rngState, 1664525) + 1013904223) | 0;
  return (rngState >>> 0) / 4294967296;
};

// ---------------------------------------------------------------- geometry helpers
function distSeg(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const qx = ax + t * dx - px, qz = az + t * dz - pz;
  return { d: Math.hypot(qx, qz), t };
}
/** distance to polyline + arc-length position of the nearest point */
function distPath(px, pz, path) {
  let best = Infinity, along = 0, acc = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const [ax, az] = path[i], [bx, bz] = path[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const r = distSeg(px, pz, ax, az, bx, bz);
    if (r.d < best) {
      best = r.d;
      along = acc + r.t * len;
    }
    acc += len;
  }
  return { d: best, along, total: acc };
}
function pathLen(path) {
  let s = 0;
  for (let i = 0; i < path.length - 1; i++) s += Math.hypot(path[i + 1][0] - path[i][0], path[i + 1][1] - path[i][1]);
  return s;
}
function pointAlong(path, dist) {
  let acc = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const [ax, az] = path[i], [bx, bz] = path[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    if (acc + len >= dist) {
      const t = (dist - acc) / len;
      return [ax + (bx - ax) * t, az + (bz - az) * t, (bx - ax) / len, (bz - az) / len];
    }
    acc += len;
  }
  const n = path.length;
  const [ax, az] = path[n - 2], [bx, bz] = path[n - 1];
  const len = Math.hypot(bx - ax, bz - az);
  return [bx, bz, (bx - ax) / len, (bz - az) / len];
}
function inPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// ---------------------------------------------------------------- course layout
const holesDef = [
  { number: 1, par: 4, handicap: 7, path: [[-640, -430], [-500, -360], [-345, -255]] },
  { number: 2, par: 3, handicap: 17, path: [[-215, -40], [-60, 95]] },
  { number: 3, par: 5, handicap: 1, path: [[10, 250], [160, 300], [300, 290], [400, 125]] },
  { number: 4, par: 4, handicap: 9, path: [[500, 60], [480, -80], [470, -150], [590, -300]] },
];
const pond = { cx: -140, cz: 40, rx: 62, rz: 34, rot: -0.55 };
const pondPoly = [];
for (let i = 0; i < 28; i++) {
  const a = (i / 28) * Math.PI * 2;
  const wob = 1 + 0.12 * Math.sin(a * 3 + 1) + 0.06 * Math.sin(a * 5);
  const lx = Math.cos(a) * pond.rx * wob, lz = Math.sin(a) * pond.rz * wob;
  pondPoly.push([
    +(pond.cx + lx * Math.cos(pond.rot) - lz * Math.sin(pond.rot)).toFixed(1),
    +(pond.cz + lx * Math.sin(pond.rot) + lz * Math.cos(pond.rot)).toFixed(1),
  ]);
}
function pondSdf(x, z) {
  // approximate signed distance (negative inside) via polygon test + edge distance
  let d = Infinity;
  for (let i = 0; i < pondPoly.length; i++) {
    const a = pondPoly[i], b = pondPoly[(i + 1) % pondPoly.length];
    d = Math.min(d, distSeg(x, z, a[0], a[1], b[0], b[1]).d);
  }
  return inPoly(x, z, pondPoly) ? -d : d;
}

// ---------------------------------------------------------------- terrain
const WATER_Y = 0; // filled in after the min elevation is known (relative)
function rawElev(x, z) {
  let h = 132;
  h += 22 * (fbm(x / 520 + 3.1, z / 520 + 7.7, 4, 1) - 0.5);
  h += 5 * (fbm(x / 140, z / 140, 3, 5) - 0.5);
  // west ridge
  h += 20 * smooth(-150, -700, x) * (0.7 + 0.3 * Math.cos(z / 260));
  // NE hill (hole 4 plays uphill)
  h += 17 * smooth(300, 700, x) * smooth(100, -450, z);
  // meandering valley N→S
  const vx = -120 + 70 * Math.sin(z / 230);
  const dv = x - vx;
  h -= 15 * Math.exp(-((dv / 190) ** 2));
  return h;
}
// pond basin: flatten to a level below surroundings
const pondLevel = (() => {
  let m = Infinity;
  for (const [x, z] of pondPoly) m = Math.min(m, rawElev(x, z));
  return m - 0.8;
})();
function elev(x, z) {
  let h = rawElev(x, z);
  const sd = pondSdf(x, z);
  if (sd < 25) {
    const bank = pondLevel + 0.6 + Math.max(0, sd) * 0.12;
    const basin = pondLevel - 1.6 - Math.min(2.5, Math.max(0, -sd) * 0.12);
    const t = smooth(25, 0, sd);
    h = h * (1 - t) + Math.min(h, bank) * t;
    if (sd < 0) h = Math.min(h, basin);
  }
  // gentle tee pads + green flattening
  for (const hd of holesDef) {
    const [tx, tz] = hd.path[0];
    const [gx, gz] = hd.path[hd.path.length - 1];
    const dt = Math.hypot(x - tx, z - tz);
    if (dt < 30) {
      const t = smooth(30, 12, dt);
      h = h * (1 - t) + (rawElev(tx, tz) + 1.2) * t;
    }
    const dg = Math.hypot(x - gx, z - gz);
    if (dg < 40) {
      const t = smooth(40, 14, dg) * 0.7;
      const target = rawElev(gx, gz) + 0.4 + 0.02 * (x - gx) * 0.5;
      h = h * (1 - t) + target * t;
    }
  }
  return h;
}

const heights = new Float64Array(TW * TH);
let minE = Infinity, maxE = -Infinity;
for (let j = 0; j < TH; j++)
  for (let i = 0; i < TW; i++) {
    const x = -W / 2 + ((i + 0.5) / TW) * W;
    const z = -D / 2 + ((j + 0.5) / TH) * D;
    const e = elev(x, z);
    heights[j * TW + i] = e;
    minE = Math.min(minE, e);
    maxE = Math.max(maxE, e);
  }
const terrainRGB = Buffer.alloc(TW * TH * 3);
for (let k = 0; k < TW * TH; k++) {
  const v = heights[k] + 32768;
  const r = Math.floor(v / 256);
  const g = Math.floor(v) % 256;
  const b = Math.floor((v - Math.floor(v)) * 256);
  terrainRGB[k * 3] = r;
  terrainRGB[k * 3 + 1] = g;
  terrainRGB[k * 3 + 2] = b;
}
// sample terrain the same way the viewer does (bilinear over pixel centres)
function sampleH(x, z) {
  const fx = ((x + W / 2) / W) * TW - 0.5;
  const fz = ((z + D / 2) / D) * TH - 0.5;
  const i0 = Math.max(0, Math.min(TW - 1, Math.floor(fx)));
  const j0 = Math.max(0, Math.min(TH - 1, Math.floor(fz)));
  const i1 = Math.min(TW - 1, i0 + 1), j1 = Math.min(TH - 1, j0 + 1);
  const tx = Math.max(0, Math.min(1, fx - i0)), tz = Math.max(0, Math.min(1, fz - j0));
  const a = heights[j0 * TW + i0], b = heights[j0 * TW + i1];
  const c = heights[j1 * TW + i0], d = heights[j1 * TW + i1];
  return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz - minE;
}

// ---------------------------------------------------------------- features
const TEE_SETS = [
  { name: "Black", color: "#141414", back: 0 },
  { name: "White", color: "#f2f2ee", back: 38 },
  { name: "Red", color: "#b3261e", back: 75 },
];
const holes = holesDef.map((hd) => {
  const total = pathLen(hd.path);
  const [tx, tz] = hd.path[0];
  const [gx, gz] = hd.path[hd.path.length - 1];
  const teeY = sampleH(tx, tz), greenY = sampleH(gx, gz);
  const lengthYds = Math.round(total * 1.09361);
  const tees = TEE_SETS.filter((t) => hd.par > 3 || t.back < 50).map((t) => {
    const [px, pz] = pointAlong(hd.path, t.back);
    return {
      name: t.name,
      color: t.color,
      pos: [+px.toFixed(1), +sampleH(px, pz).toFixed(2), +pz.toFixed(1)],
      yards: Math.round((total - t.back) * 1.09361),
    };
  });
  return {
    number: hd.number,
    par: hd.par,
    handicap: hd.handicap,
    lengthYds,
    lengthSource: hd.number % 2 ? "osm_dist" : "geometry",
    tee: [tx, +teeY.toFixed(2), tz],
    green: [gx, +greenY.toFixed(2), gz],
    path: hd.path,
    elevChangeFt: Math.round((teeY - greenY) * 3.28084),
    tees,
  };
});

// bunkers: [cx, cz, rx, rz, rot]
const bunkers = [];
for (const hd of holesDef) {
  const p = hd.path;
  const [gx, gz] = p[p.length - 1];
  const [px, pz] = p[p.length - 2];
  const len = Math.hypot(gx - px, gz - pz);
  const dx = (gx - px) / len, dz = (gz - pz) / len;
  const nx = -dz, nz = dx;
  bunkers.push([gx + nx * 22 - dx * 6, gz + nz * 22 - dz * 6, 9, 5, Math.atan2(dz, dx)]);
  bunkers.push([gx - nx * 20 - dx * 12, gz - nz * 20 - dz * 12, 7, 4.5, Math.atan2(dz, dx) + 0.5]);
  if (hd.par >= 4) {
    // fairway bunker at the landing zone, outside of any dogleg
    const total = pathLen(p);
    const [lx, lz, ddx, ddz] = pointAlong(p, Math.min(235, total * 0.6));
    const side = hd.number === 3 ? -1 : 1;
    bunkers.push([lx + -ddz * 24 * side, lz + ddx * 24 * side, 14, 6, Math.atan2(ddz, ddx)]);
  }
}
function bunkerD(x, z) {
  let m = Infinity;
  for (const [cx, cz, rx, rz, rot] of bunkers) {
    const lx = (x - cx) * Math.cos(rot) + (z - cz) * Math.sin(rot);
    const lz = -(x - cx) * Math.sin(rot) + (z - cz) * Math.cos(rot);
    const wob = 1 + 0.18 * Math.sin(Math.atan2(lz, lx) * 3 + cx);
    m = Math.min(m, Math.hypot(lx / rx, lz / rz) / wob);
  }
  return m; // <1 inside
}

// cart path: links each green to the next tee, plus along the right of holes
const cartPaths = [];
for (let i = 0; i < holesDef.length; i++) {
  const p = holesDef[i].path;
  const off = p.map(([x, z], k) => {
    const a = p[Math.max(0, k - 1)], b = p[Math.min(p.length - 1, k + 1)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const nx = -(b[1] - a[1]) / len, nz = (b[0] - a[0]) / len;
    return [x - nx * 34, z - nz * 34];
  });
  cartPaths.push(off);
  if (i + 1 < holesDef.length) cartPaths.push([off[off.length - 1], holesDef[i + 1].path[0]]);
}

// ---------------------------------------------------------------- trees
function corridorDist(x, z) {
  let m = Infinity;
  for (const hd of holesDef) {
    const r = distPath(x, z, hd.path);
    m = Math.min(m, r.d);
    const [gx, gz] = hd.path[hd.path.length - 1];
    m = Math.min(m, Math.hypot(x - gx, z - gz) - 12);
  }
  return m;
}
const trees = [];
const STEP = 8.5;
for (let z = -D / 2 + 4; z < D / 2 - 4; z += STEP)
  for (let x = -W / 2 + 4; x < W / 2 - 4; x += STEP) {
    const jx = x + (rand() - 0.5) * STEP * 0.9;
    const jz = z + (rand() - 0.5) * STEP * 0.9;
    const cd = corridorDist(jx, jz);
    if (cd < 30) continue;
    if (pondSdf(jx, jz) < 12) continue;
    let cartNear = false;
    for (const cp of cartPaths) if (distPath(jx, jz, cp).d < 5) cartNear = true;
    if (cartNear) continue;
    const woods = fbm(jx / 210 + 11, jz / 210 - 4, 4, 9);
    // more trees farther from play; isolated specimen trees near corridors
    const p = cd < 50 ? 0.1 : woods > 0.5 ? 0.85 : woods > 0.42 ? 0.35 : 0.05;
    if (rand() > p) continue;
    const h = 11 + rand() * 11 + (woods - 0.5) * 6;
    trees.push([+jx.toFixed(1), +jz.toFixed(1), +h.toFixed(1)]);
  }
while (trees.length > 6000) trees.splice(Math.floor(rand() * trees.length), 1);

// ---------------------------------------------------------------- aerial raster
const img = Buffer.alloc(AW * AH * 3);
const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const C = {
  woodsFloor: [70, 80, 54],
  grass: [100, 110, 70],
  rough: [88, 106, 62],
  fairway: [114, 146, 80],
  green: [106, 154, 88],
  collar: [108, 142, 78],
  tee: [114, 148, 82],
  sand: [224, 212, 182],
  waterDeep: [40, 64, 70],
  waterEdge: [70, 96, 92],
  cart: [176, 172, 160],
};
const holeInfo = holesDef.map((hd) => ({
  path: hd.path,
  total: pathLen(hd.path),
  tee: hd.path[0],
  green: hd.path[hd.path.length - 1],
  par: hd.par,
}));
for (let j = 0; j < AH; j++) {
  const z = -D / 2 + ((j + 0.5) / AH) * D;
  for (let i = 0; i < AW; i++) {
    const x = -W / 2 + ((i + 0.5) / AW) * W;
    const n1 = fbm(x / 40, z / 40, 3, 21);
    const n2 = fbm(x / 6, z / 6, 2, 33);
    const meadow = fbm(x / 160 + 2, z / 160, 3, 44);
    let col = mix(C.grass, C.woodsFloor, smooth(0.35, 0.65, meadow));
    col = mix(col, [128, 124, 84], smooth(0.62, 0.8, fbm(x / 90, z / 90, 3, 55)) * 0.5); // dry patches

    for (const h of holeInfo) {
      const dp = distPath(x, z, h.path);
      const dg = Math.hypot(x - h.green[0], z - h.green[1]);
      const dtee = Math.hypot(x - h.tee[0], z - h.tee[1]);
      // rough corridor
      if (dp.d < 46) col = mix(col, C.rough, smooth(46, 34, dp.d));
      // fairway (wobbly edge, starts after the carry)
      if (h.par > 3) {
        const wob = 4 * Math.sin(dp.along / 23 + h.total) + 3 * Math.sin(dp.along / 9);
        const halfW = 17 + wob;
        const startT = smooth(60, 85, dp.along);
        if (dp.d < halfW + 1 && startT > 0) {
          const [, , ddx, ddz] = pointAlong(h.path, dp.along);
          const across = (x - h.tee[0]) * -ddz + (z - h.tee[1]) * ddx;
          const stripe = Math.sin((dp.along + across * 0.0) / 9 * Math.PI) > 0 ? 1 : -1;
          const fw = mix(C.fairway, [0, 0, 0], 0).map((c, k) => c + stripe * (k === 1 ? 7 : 4));
          col = mix(col, fw, smooth(halfW + 1, halfW - 1, dp.d) * startT);
        }
      }
      // tee boxes (along path start)
      for (const back of [0, 38, 75]) {
        if (h.par === 3 && back > 50) continue;
        const [px, pz, ddx, ddz] = pointAlong(h.path, back);
        const lx = (x - px) * ddx + (z - pz) * ddz;
        const lz = (x - px) * -ddz + (z - pz) * ddx;
        if (Math.abs(lx) < 10 && Math.abs(lz) < 6) {
          const stripe = Math.floor(lx / 2.5) % 2 === 0 ? 4 : -4;
          col = C.tee.map((c, k) => c + stripe * (k === 1 ? 1 : 0.5));
        }
      }
      // green + collar
      const ang = Math.atan2(z - h.green[1], x - h.green[0]);
      const gr = 15 + 3 * Math.sin(ang * 2 + h.total) + 1.5 * Math.sin(ang * 3);
      if (dg < gr + 3) col = mix(col, C.collar, smooth(gr + 3, gr + 2, dg));
      if (dg < gr) col = mix(col, C.green, smooth(gr, gr - 0.6, dg));
      if (dtee < 0) col = C.tee;
    }
    // cart paths
    for (const cp of cartPaths) {
      const d = distPath(x, z, cp).d;
      if (d < 1.6) col = mix(col, C.cart, smooth(1.6, 1.0, d));
    }
    // bunkers
    const bd = bunkerD(x, z);
    if (bd < 1.08) col = mix(col, C.sand, smooth(1.08, 0.98, bd));
    if (bd < 1.0 && bd > 0.86) col = mix(col, [190, 178, 150], 0.25); // lip shading
    // pond
    const sd = pondSdf(x, z);
    if (sd < 1.5) {
      const water = mix(C.waterEdge, C.waterDeep, smooth(0, 14, -sd));
      col = mix(col, water, smooth(1.5, -0.5, sd));
    }
    // texture noise
    const k = 0.86 + 0.2 * n1 + 0.1 * n2;
    const o = (j * AW + i) * 3;
    img[o] = clamp255(col[0] * k);
    img[o + 1] = clamp255(col[1] * k);
    img[o + 2] = clamp255(col[2] * k);
  }
}
// tree crowns + shadows (shadow cast towards NE, i.e. +x, -z)
const pxPerM = AW / W;
function stamp(cx, cz, r, fn) {
  const ci = ((cx + W / 2) / W) * AW, cj = ((cz + D / 2) / D) * AH;
  const rp = r * pxPerM;
  for (let j = Math.max(0, Math.floor(cj - rp)); j <= Math.min(AH - 1, Math.ceil(cj + rp)); j++)
    for (let i = Math.max(0, Math.floor(ci - rp)); i <= Math.min(AW - 1, Math.ceil(ci + rp)); i++) {
      const d = Math.hypot(i - ci, j - cj) / rp;
      if (d <= 1) fn((j * AW + i) * 3, d);
    }
}
for (const [x, z, h] of trees) {
  const r = 2.6 + h * 0.16;
  stamp(x + r * 0.7, z - r * 0.7, r * 1.05, (o, d) => {
    const s = 0.55 + 0.45 * d * d;
    img[o] *= s; img[o + 1] *= s; img[o + 2] *= s;
  });
}
for (const [x, z, h] of trees) {
  const r = 2.6 + h * 0.16;
  const tone = 0.8 + hash2(Math.round(x * 10), Math.round(z * 10), 3) * 0.45;
  stamp(x, z, r, (o, d) => {
    const lit = 1.05 - 0.45 * d + 0.25 * (vnoise(o * 0.013, d * 4, 2) - 0.5);
    img[o] = clamp255(46 * tone * lit);
    img[o + 1] = clamp255(66 * tone * lit);
    img[o + 2] = clamp255(36 * tone * lit);
  });
}

// ---------------------------------------------------------------- write
await sharp(terrainRGB, { raw: { width: TW, height: TH, channels: 3 } })
  .png({ compressionLevel: 9 })
  .toFile(join(OUT, "terrain.png"));
await sharp(img, { raw: { width: AW, height: AH, channels: 3 } })
  .jpeg({ quality: 84, mozjpeg: true })
  .toFile(join(OUT, "aerial.jpg"));

const scene = {
  version: 1,
  slug: "demo-valley-golf-club",
  name: "Demo Valley Golf Club",
  origin,
  bbox,
  extentM: { width: W, depth: D },
  terrain: {
    file: "terrain.png",
    encoding: "terrarium",
    width: TW,
    height: TH,
    minElevM: +minE.toFixed(2),
    maxElevM: +maxE.toFixed(2),
  },
  aerial: { file: "aerial.jpg", width: AW, height: AH },
  trees,
  water: [pondPoly],
  holes,
};
writeFileSync(join(OUT, "scene.json"), JSON.stringify(scene));
console.log(
  `wrote ${OUT}: ${holes.length} holes, ${trees.length} trees, elev ${minE.toFixed(1)}–${maxE.toFixed(1)} m`,
);
for (const h of holes)
  console.log(`  #${h.number} par ${h.par} ${h.lengthYds} yds, tee ${h.elevChangeFt >= 0 ? "+" : ""}${h.elevChangeFt} ft`);
