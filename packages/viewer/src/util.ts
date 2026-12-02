import { CanvasTexture, NoColorSpace, RepeatWrapping, LinearMipmapLinearFilter, LinearFilter } from "three";

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const easeInOutSine = (t: number) => -(Math.cos(Math.PI * t) - 1) / 2;

/** Deterministic 2D integer hash → [0, 1). */
export function hash2(ix: number, iz: number, seed = 0): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Value noise; with `period` > 0 the lattice wraps (tileable). */
export function vnoise(x: number, z: number, seed = 0, period = 0): number {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const w = (i: number) => (period > 0 ? ((i % period) + period) % period : i);
  const a = hash2(w(ix), w(iz), seed), b = hash2(w(ix + 1), w(iz), seed);
  const c = hash2(w(ix), w(iz + 1), seed), d = hash2(w(ix + 1), w(iz + 1), seed);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}

export function fbm(x: number, z: number, octaves = 4, seed = 0): number {
  let s = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    s += amp * vnoise(x * f, z * f, seed + i * 31);
    norm += amp;
    f *= 2.01;
    amp *= 0.5;
  }
  return s / norm;
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

/**
 * Tileable ground detail: R = fine grain (grass clumps), G = medium patches.
 * Used to break up the ~1 m/px aerial texture close to the camera.
 */
export function makeDetailTexture(size = 256): CanvasTexture {
  const c = makeCanvas(size, size);
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(size, size);
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      let fine = 0, amp = 0.5, norm = 0;
      for (let o = 0; o < 4; o++) {
        const p = 16 << o; // cells per tile
        fine += amp * vnoise((i / size) * p, (j / size) * p, 7 + o, p);
        norm += amp;
        amp *= 0.55;
      }
      fine /= norm;
      let med = 0;
      amp = 0.5;
      norm = 0;
      for (let o = 0; o < 3; o++) {
        const p = 4 << o;
        med += amp * vnoise((i / size) * p, (j / size) * p, 41 + o, p);
        norm += amp;
        amp *= 0.5;
      }
      med /= norm;
      const k = (j * size + i) * 4;
      img.data[k] = Math.round(fine * 255);
      img.data[k + 1] = Math.round(med * 255);
      img.data[k + 2] = 128;
      img.data[k + 3] = 255;
    }
  ctx.putImageData(img, 0, 0);
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.colorSpace = NoColorSpace;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  return t;
}

/** Tileable ripple normal map for water. */
export function makeRippleNormalTexture(size = 128): CanvasTexture {
  const hgt = new Float32Array(size * size);
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      let s = 0, amp = 0.5;
      for (let o = 0; o < 3; o++) {
        const p = 6 << o;
        s += amp * vnoise((i / size) * p, (j / size) * p * 0.6, 90 + o, p);
        amp *= 0.5;
      }
      hgt[j * size + i] = s;
    }
  const c = makeCanvas(size, size);
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(size, size);
  const at = (i: number, j: number) => hgt[((j + size) % size) * size + ((i + size) % size)]!;
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const dx = (at(i + 1, j) - at(i - 1, j)) * 6;
      const dy = (at(i, j + 1) - at(i, j - 1)) * 6;
      const len = Math.hypot(dx, dy, 1);
      const k = (j * size + i) * 4;
      img.data[k] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      img.data[k + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      img.data[k + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      img.data[k + 3] = 255;
    }
  ctx.putImageData(img, 0, 0);
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.colorSpace = NoColorSpace;
  return t;
}

export function isMobileDevice(): boolean {
  const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  return coarse || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

/** Load an image as ImageBitmap (no colour management, so Terrarium bytes stay exact). */
export async function loadImage(url: string): Promise<ImageBitmap | HTMLImageElement> {
  const res = await fetch(url, { mode: "cors" });
  if (!res.ok) throw new Error(`${res.status} loading ${url.split("?")[0]}`);
  const blob = await res.blob();
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
    } catch {
      /* fall through to <img> */
    }
  }
  const objUrl = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = objUrl;
    await img.decode();
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(objUrl), 10_000);
  }
}

export function imageSize(img: ImageBitmap | HTMLImageElement): [number, number] {
  return "naturalWidth" in img ? [img.naturalWidth, img.naturalHeight] : [img.width, img.height];
}

/** Rasterise an image (optionally resized) and return its RGBA bytes. */
export function readPixels(img: ImageBitmap | HTMLImageElement, w?: number, h?: number): { data: Uint8ClampedArray; width: number; height: number } {
  const [nw, nh] = imageSize(img);
  const width = w ?? nw, height = h ?? nh;
  const c = makeCanvas(width, height);
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = w !== undefined;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, width, height);
  return { data: ctx.getImageData(0, 0, width, height).data, width, height };
}
