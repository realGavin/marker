import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Mesh,
  MeshLambertMaterial,
  SRGBColorSpace,
  Texture,
  Vector3,
  type IUniform,
} from "three";
import { clamp, fbm, lerp, smoothstep } from "./util";

/** Height grid sampled at pixel centres; spans [-W/2, W/2] × [-D/2, D/2]. */
export class Heightfield {
  readonly maxH: number;
  readonly minH: number;
  constructor(
    readonly cols: number,
    readonly rows: number,
    readonly width: number,
    readonly depth: number,
    readonly data: Float32Array,
  ) {
    let mn = Infinity, mx = -Infinity;
    for (let k = 0; k < data.length; k++) {
      const v = data[k]!;
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    this.minH = mn;
    this.maxH = mx;
  }
  /** Grid x/z of column i / row j (pixel centre). */
  xAt(i: number) {
    return -this.width / 2 + ((i + 0.5) / this.cols) * this.width;
  }
  zAt(j: number) {
    return -this.depth / 2 + ((j + 0.5) / this.rows) * this.depth;
  }
  get(i: number, j: number): number {
    i = clamp(i, 0, this.cols - 1);
    j = clamp(j, 0, this.rows - 1);
    return this.data[j * this.cols + i]!;
  }
  /** Bilinear height; clamps outside the grid. */
  heightAt(x: number, z: number): number {
    const fx = ((x + this.width / 2) / this.width) * this.cols - 0.5;
    const fz = ((z + this.depth / 2) / this.depth) * this.rows - 0.5;
    const i0 = clamp(Math.floor(fx), 0, this.cols - 1);
    const j0 = clamp(Math.floor(fz), 0, this.rows - 1);
    const i1 = Math.min(this.cols - 1, i0 + 1), j1 = Math.min(this.rows - 1, j0 + 1);
    const tx = clamp(fx - i0, 0, 1), tz = clamp(fz - j0, 0, 1);
    const a = this.data[j0 * this.cols + i0]!, b = this.data[j0 * this.cols + i1]!;
    const c = this.data[j1 * this.cols + i0]!, d = this.data[j1 * this.cols + i1]!;
    return lerp(lerp(a, b, tx), lerp(c, d, tx), tz);
  }
  inside(x: number, z: number): boolean {
    return Math.abs(x) <= this.width / 2 && Math.abs(z) <= this.depth / 2;
  }
  /** Normal from central differences (stride in grid cells). */
  normalAt(i: number, j: number, stride = 1, out = new Vector3()): Vector3 {
    const sx = (this.width / this.cols) * stride, sz = (this.depth / this.rows) * stride;
    const dx = (this.get(i + stride, j) - this.get(i - stride, j)) / (2 * sx);
    const dz = (this.get(i, j + stride) - this.get(i, j - stride)) / (2 * sz);
    return out.set(-dx, 1, -dz).normalize();
  }
}

/** Terrarium: elev = R*256 + G + B/256 − 32768, re-based to the manifest's minElevM. */
export function decodeTerrarium(
  px: { data: Uint8ClampedArray; width: number; height: number },
  extent: { width: number; depth: number },
  minElevM: number,
): Heightfield {
  const n = px.width * px.height;
  const out = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const o = k * 4;
    out[k] = px.data[o]! * 256 + px.data[o + 1]! + px.data[o + 2]! / 256 - 32768 - minElevM;
  }
  return new Heightfield(px.width, px.height, extent.width, extent.depth, out);
}

export interface TerrainUniforms {
  uDetail: IUniform<Texture>;
  uSat: IUniform<number>;
}

/** Shared shader tweak: close-range detail grain + mild saturation lift on the aerial. */
export function patchGroundMaterial(mat: MeshLambertMaterial, uniforms: TerrainUniforms): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uDetail = uniforms.uDetail;
    shader.uniforms.uSat = uniforms.uSat;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWPos;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWPos;\nuniform sampler2D uDetail;\nuniform float uSat;")
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        {
          float dCam = distance(vWPos, cameraPosition);
          float near = 1.0 - smoothstep(25.0, 260.0, dCam);
          float g1 = texture2D(uDetail, vWPos.xz * 0.29).r;
          float g2 = texture2D(uDetail, vWPos.xz * 0.061).r;
          float g3 = texture2D(uDetail, vWPos.xz * 0.0071).g;
          float det = ((g1 - 0.5) * 0.5 + (g2 - 0.5) * 0.35) * near + (g3 - 0.5) * 0.16;
          diffuseColor.rgb *= 1.0 + det;
          float l = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
          diffuseColor.rgb = max(mix(vec3(l), diffuseColor.rgb, uSat), 0.0);
        }`,
      );
  };
  mat.customProgramCacheKey = () => "marker-ground-v1";
}

export function buildTerrainMesh(hf: Heightfield, aerial: Texture, uniforms: TerrainUniforms, maxVerts: number): { mesh: Mesh; stride: number } {
  const stride = Math.max(1, Math.ceil(Math.sqrt((hf.cols * hf.rows) / maxVerts)));
  const cols = Math.floor((hf.cols - 1) / stride) + 1;
  const rows = Math.floor((hf.rows - 1) / stride) + 1;
  const pos = new Float32Array(cols * rows * 3);
  const nor = new Float32Array(cols * rows * 3);
  const uv = new Float32Array(cols * rows * 2);
  const n = new Vector3();
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const i = c * stride, j = r * stride;
      const k = r * cols + c;
      const x = hf.xAt(i), z = hf.zAt(j);
      pos[k * 3] = x;
      pos[k * 3 + 1] = hf.get(i, j);
      pos[k * 3 + 2] = z;
      hf.normalAt(i, j, stride, n);
      nor[k * 3] = n.x;
      nor[k * 3 + 1] = n.y;
      nor[k * 3 + 2] = n.z;
      uv[k * 2] = (x + hf.width / 2) / hf.width;
      uv[k * 2 + 1] = (z + hf.depth / 2) / hf.depth; // texture flipY=false: row 0 = north
    }
  const quads = (cols - 1) * (rows - 1);
  const idx = cols * rows > 65535 ? new Uint32Array(quads * 6) : new Uint16Array(quads * 6);
  let p = 0;
  for (let r = 0; r < rows - 1; r++)
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c, b = a + 1, d = a + cols, e = d + 1;
      idx[p++] = a; idx[p++] = d; idx[p++] = b;
      idx[p++] = b; idx[p++] = d; idx[p++] = e;
    }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(pos, 3));
  g.setAttribute("normal", new BufferAttribute(nor, 3));
  g.setAttribute("uv", new BufferAttribute(uv, 2));
  g.setIndex(new BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  const mat = new MeshLambertMaterial({ map: aerial });
  patchGroundMaterial(mat, uniforms);
  const mesh = new Mesh(g, mat);
  mesh.receiveShadow = true;
  mesh.name = "terrain";
  return { mesh, stride };
}

export interface Apron {
  mesh: Mesh;
  heightAt(x: number, z: number): number;
  /** sRGB 0..1 edge colour at the border point nearest (x, z). */
  edgeColorAt(x: number, z: number): [number, number, number];
}

const RING_OFFSETS = [0, 20, 55, 120, 240, 450, 800, 1400, 2400, 4000, 6500, 10000];

/**
 * Landscape beyond the scene bbox: a ring of quads whose inner edge matches the terrain
 * border exactly, coloured from the aerial's edge pixels and rising into soft distant
 * hills that dissolve into the haze — so tee views have a horizon instead of a cliff.
 */
export function buildApron(
  hf: Heightfield,
  stride: number,
  edge: { data: Uint8ClampedArray; width: number; height: number },
  uniforms: TerrainUniforms,
): Apron {
  // border vertices of the terrain mesh, clockwise from NW, matching its grid exactly
  const cols = Math.floor((hf.cols - 1) / stride) + 1;
  const rows = Math.floor((hf.rows - 1) / stride) + 1;
  const border: [number, number][] = [];
  for (let c = 0; c < cols; c++) border.push([c * stride, 0]);
  for (let r = 1; r < rows; r++) border.push([(cols - 1) * stride, r * stride]);
  for (let c = cols - 2; c >= 0; c--) border.push([c * stride, (rows - 1) * stride]);
  for (let r = rows - 2; r >= 1; r--) border.push([0, r * stride]);
  const hw = hf.xAt((cols - 1) * stride); // half extents of the mesh (pixel centres)
  const hd = hf.zAt((rows - 1) * stride);

  let meanEdge = 0;
  for (const [i, j] of border) meanEdge += hf.get(i, j);
  meanEdge /= border.length;

  // averaged colour of the aerial edge (in sRGB 0..1), sampled a few px inside
  const ew = edge.width, eh = edge.height;
  const sampleEdge = (u: number, v: number): [number, number, number] => {
    let r = 0, g = 0, b = 0, n = 0;
    const ci = clamp(Math.round(u * (ew - 1)), 0, ew - 1), cj = clamp(Math.round(v * (eh - 1)), 0, eh - 1);
    for (let dj = -2; dj <= 2; dj++)
      for (let di = -2; di <= 2; di++) {
        const ii = clamp(ci + di, 1, ew - 2), jj = clamp(cj + dj, 1, eh - 2);
        const o = (jj * ew + ii) * 4;
        r += edge.data[o]!; g += edge.data[o + 1]!; b += edge.data[o + 2]!;
        n++;
      }
    return [r / n / 255, g / n / 255, b / n / 255];
  };
  let avg: [number, number, number] = [0, 0, 0];
  const edgeCols = border.map(([i, j]) => {
    const c = sampleEdge(i / (hf.cols - 1), j / (hf.rows - 1));
    avg = [avg[0] + c[0], avg[1] + c[1], avg[2] + c[2]];
    return c;
  });
  avg = [avg[0] / border.length, avg[1] / border.length, avg[2] / border.length];
  // blurred copies of the edge colours along the border, so outer rings don't streak radially
  const blur = (win: number) =>
    edgeCols.map((_, b) => {
      const acc: [number, number, number] = [0, 0, 0];
      for (let k = -win; k <= win; k++) {
        const e = edgeCols[(b + k + edgeCols.length) % edgeCols.length]!;
        acc[0] += e[0]; acc[1] += e[1]; acc[2] += e[2];
      }
      const n = 2 * win + 1;
      return [acc[0] / n, acc[1] / n, acc[2] / n] as [number, number, number];
    });
  const blurSmall = blur(6), blurBig = blur(40);
  // distant landscape tone: the course surroundings, slightly darker and greener
  const far: [number, number, number] = [avg[0] * 0.82, avg[1] * 0.9, avg[2] * 0.8];

  const toBorder = (x: number, z: number) => {
    const d = Math.max(Math.abs(x) - hw, Math.abs(z) - hd, 0);
    return { d, bx: (x * hw) / (hw + d), bz: (z * hd) / (hd + d) };
  };
  const hills = (x: number, z: number, d: number) =>
    (fbm(x / 1900 + 5.3, z / 1900 - 2.1, 4, 77) - 0.42) * 70 * smoothstep(200, 3500, d) +
    (fbm(x / 420, z / 420, 3, 12) - 0.5) * 10 * smoothstep(60, 600, d);
  const heightAt = (x: number, z: number) => {
    const { d, bx, bz } = toBorder(x, z);
    const e = hf.heightAt(bx, bz);
    return lerp(e, meanEdge, smoothstep(0, 400, d)) + hills(x, z, d);
  };
  const edgeColorAt = (x: number, z: number): [number, number, number] => {
    const { bx, bz } = toBorder(x, z);
    return sampleEdge((bx + hf.width / 2) / hf.width, (bz + hf.depth / 2) / hf.depth);
  };

  const nB = border.length, nR = RING_OFFSETS.length;
  const pos = new Float32Array(nB * nR * 3);
  const col = new Float32Array(nB * nR * 3);
  const c = new Color();
  for (let r = 0; r < nR; r++) {
    const d = RING_OFFSETS[r]!;
    const t = smoothstep(0, 900, d);
    for (let b = 0; b < nB; b++) {
      const [i, j] = border[b]!;
      const x0 = hf.xAt(i), z0 = hf.zAt(j);
      const x = (x0 * (hw + d)) / hw, z = (z0 * (hd + d)) / hd;
      const k = (r * nB + b) * 3;
      pos[k] = x;
      pos[k + 1] = r === 0 ? hf.get(i, j) : heightAt(x, z);
      pos[k + 2] = z;
      const ec = r === 0 ? edgeCols[b]! : r <= 2 ? blurSmall[b]! : blurBig[b]!;
      const v = 0.9 + 0.2 * fbm(x / 300, z / 300, 2, 3);
      c.setRGB(lerp(ec[0], far[0] * v, t), lerp(ec[1], far[1] * v, t), lerp(ec[2], far[2] * v, t), SRGBColorSpace);
      col[k] = c.r;
      col[k + 1] = c.g;
      col[k + 2] = c.b;
    }
  }
  const idx: number[] = [];
  for (let r = 0; r < nR - 1; r++)
    for (let b = 0; b < nB; b++) {
      const b2 = (b + 1) % nB;
      const a0 = r * nB + b, a1 = r * nB + b2, o0 = (r + 1) * nB + b, o1 = (r + 1) * nB + b2;
      // clockwise border → outward ring: keep faces pointing up
      idx.push(a0, a1, o0, a1, o1, o0);
    }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(pos, 3));
  g.setAttribute("color", new BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // make sure faces point up (winding depends on border orientation)
  const nAttr = g.getAttribute("normal") as BufferAttribute;
  let up = 0;
  for (let k = 0; k < nAttr.count; k++) up += nAttr.getY(k);
  if (up < 0) {
    for (let k = 0; k < idx.length; k += 3) {
      const t = idx[k + 1]!;
      idx[k + 1] = idx[k + 2]!;
      idx[k + 2] = t;
    }
    g.setIndex(idx);
    g.computeVertexNormals();
  }
  // seam: inner ring uses the terrain's own normals
  const nn = new Vector3();
  const nA = g.getAttribute("normal") as BufferAttribute;
  for (let b = 0; b < nB; b++) {
    const [i, j] = border[b]!;
    hf.normalAt(i, j, stride, nn);
    nA.setXYZ(b, nn.x, nn.y, nn.z);
  }
  g.computeBoundingSphere();
  const mat = new MeshLambertMaterial({ vertexColors: true });
  patchGroundMaterial(mat, uniforms);
  const mesh = new Mesh(g, mat);
  mesh.receiveShadow = true;
  mesh.name = "apron";
  return { mesh, heightAt, edgeColorAt };
}
