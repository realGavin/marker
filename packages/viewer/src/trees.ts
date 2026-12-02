import {
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  Object3D,
  SRGBColorSpace,
  Vector3,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { hash2, vnoise } from "./util";

export interface TreeSpec {
  x: number;
  z: number;
  h: number;
}

/** Unit-height broadleaf crown: a core plus a dozen leaf clumps; normals bent outward for a soft volume. */
function broadleafCrown(clumpDetail: number): BufferGeometry {
  const lobes: [number, number, number, number, number][] = [[0, 0.62, 0, 0.25, 1]];
  // clumps on a rough ellipsoid shell (golden-angle spiral, deterministic)
  const N = 13;
  for (let i = 0; i < N; i++) {
    const yN = 1 - (2 * (i + 0.5)) / N; // -1..1
    const rr = Math.sqrt(1 - yN * yN);
    const a = i * 2.399963;
    const j = hash2(i, 7, 4);
    const x = Math.cos(a) * rr * 0.24, z = Math.sin(a) * rr * 0.24, y = 0.62 + yN * 0.22 * (yN < 0 ? 0.75 : 1);
    lobes.push([x, y, z, 0.1 + 0.06 * j, clumpDetail]);
  }
  const crownC = new Vector3(0, 0.6, 0);
  const parts = lobes.map(([x, y, z, r, detail], li) => {
    const g = new IcosahedronGeometry(r, detail);
    const p = g.getAttribute("position") as BufferAttribute;
    const nA = g.getAttribute("normal") as BufferAttribute;
    for (let k = 0; k < p.count; k++) {
      const v = new Vector3(p.getX(k), p.getY(k), p.getZ(k));
      // clump normal: own bulge blended with the whole crown's roundness
      const n = v.clone().normalize().multiplyScalar(0.6);
      v.multiplyScalar(0.85 + 0.3 * vnoise(v.x * 30 + li * 3.1, v.z * 30 + v.y * 21, 5));
      p.setXYZ(k, v.x + x, v.y + y, v.z + z);
      n.add(new Vector3(v.x + x, v.y + y, v.z + z).sub(crownC).normalize().multiplyScalar(0.4)).normalize();
      nA.setXYZ(k, n.x, n.y, n.z);
    }
    // per-clump tone so the crown has depth
    const tone = li === 0 ? 0.7 : 0.82 + 0.3 * hash2(li, 3, 8);
    const col = new Float32Array(p.count * 3).fill(tone);
    g.setAttribute("color", new BufferAttribute(col, 3));
    return g;
  });
  const g = mergeGeometries(parts)!;
  const p = g.getAttribute("position") as BufferAttribute;
  const cAttr = g.getAttribute("color") as BufferAttribute;
  const c = crownC;
  for (let k = 0; k < p.count; k++) {
    const v = new Vector3(p.getX(k), p.getY(k), p.getZ(k));
    // fake ambient occlusion: darker low and inside, lighter on top and outside
    const ao = (0.5 + 0.5 * Math.min(1, Math.max(0, (v.y - 0.38) / 0.5))) * (0.75 + 0.25 * Math.min(1, v.distanceTo(c) / 0.3));
    const t = cAttr.getX(k) * ao;
    cAttr.setXYZ(k, t, t, t * 0.95);
  }
  return g;
}

/** Leafy speckle in object space so low-poly crowns don't read as smooth plastic. */
function foliageMaterial(): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vLeaf;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvLeaf = position * 26.0;");
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vLeaf;
        float lh(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float ln(vec3 x){ vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(lh(i), lh(i + vec3(1,0,0)), f.x), mix(lh(i + vec3(0,1,0)), lh(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(lh(i + vec3(0,0,1)), lh(i + vec3(1,0,1)), f.x), mix(lh(i + vec3(0,1,1)), lh(i + vec3(1,1,1)), f.x), f.y), f.z); }`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        diffuseColor.rgb *= 0.62 + 0.55 * ln(vLeaf) * (0.6 + 0.4 * ln(vLeaf * 2.7));`,
      );
  };
  m.customProgramCacheKey = () => "marker-foliage-v1";
  return m;
}

/** Unit-height conifer: three stacked cones. */
function coniferCrown(): BufferGeometry {
  const tiers: [number, number, number][] = [
    [0.25, 0.42, 0.36],
    [0.19, 0.36, 0.56],
    [0.12, 0.3, 0.76],
  ];
  const parts = tiers.map(([r, h, y]) => {
    const g = new ConeGeometry(r, h, 8, 1, false).toNonIndexed();
    g.translate(0, y, 0);
    return g;
  });
  const g = mergeGeometries(parts)!;
  const p = g.getAttribute("position") as BufferAttribute;
  const col = new Float32Array(p.count * 3);
  for (let k = 0; k < p.count; k++) {
    const y = p.getY(k);
    const ao = 0.6 + 0.5 * Math.min(1, Math.max(0, (y - 0.15) / 0.8));
    col.set([ao, ao, ao], k * 3);
  }
  g.setAttribute("color", new BufferAttribute(col, 3));
  return g;
}

function trunk(): BufferGeometry {
  const g = new CylinderGeometry(0.016, 0.026, 0.42, 5, 1, true);
  g.translate(0, 0.21, 0);
  return g;
}

interface Inst {
  m: Matrix4;
  c: Color;
  x: number;
  z: number;
}

/**
 * Instanced trees. Broadleaf crowns have two LODs: smooth clumps for the trees near the current
 * focus (tee / hole) and a cheap version for everything else; conifers and trunks are one mesh.
 */
export class Trees {
  readonly group = new Group();
  private broad: Inst[] = [];
  private conifer: Inst[] = [];
  private trunks: Inst[] = [];
  private broadNear: InstancedMesh;
  private broadFar: InstancedMesh;
  private coniferMesh: InstancedMesh;
  private trunkMesh: InstancedMesh;
  private focus: { x: number; z: number; r: number } | null = null;
  private clear: { x: number; z: number; r: number } | null = null;

  constructor(specs: TreeSpec[], groundAt: (x: number, z: number) => number, private nearCap: number) {
    const o = new Object3D();
    for (const s of specs) {
      const seed = hash2(Math.round(s.x * 10), Math.round(s.z * 10), 1);
      const r2 = hash2(Math.round(s.x * 7), Math.round(s.z * 7), 2);
      const r3 = hash2(Math.round(s.x * 5), Math.round(s.z * 5), 3);
      const isCon = seed < 0.27;
      const wide = isCon ? 0.78 + 0.3 * r2 : 0.9 + 0.45 * r2;
      o.position.set(s.x, groundAt(s.x, s.z) - 0.25, s.z);
      o.rotation.set(0, r3 * Math.PI * 2, 0);
      o.scale.set(s.h * wide, s.h * (0.9 + 0.2 * r3), s.h * wide);
      o.updateMatrix();
      // HSL in sRGB (setHSL defaults to the linear working space)
      const crown = isCon
        ? new Color().setHSL(0.31 + 0.05 * r2, 0.26 + 0.1 * r3, 0.22 + 0.06 * r3, SRGBColorSpace)
        : new Color().setHSL(0.2 + 0.07 * r2, 0.3 + 0.14 * r3, 0.3 + 0.1 * seed, SRGBColorSpace);
      const bark = new Color().setHSL(0.08, 0.16, 0.2 + 0.06 * r2, SRGBColorSpace);
      const m = o.matrix.clone();
      (isCon ? this.conifer : this.broad).push({ m, c: crown, x: s.x, z: s.z });
      this.trunks.push({ m, c: bark, x: s.x, z: s.z });
    }
    const foliage = foliageMaterial();
    const bark = new MeshLambertMaterial({ color: new Color("#ffffff") });
    const mk = (geo: BufferGeometry, mat: MeshLambertMaterial, cap: number) => {
      const mesh = new InstancedMesh(geo, mat, Math.max(1, cap));
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false; // instances span the whole course
      mesh.setColorAt(0, new Color());
      this.group.add(mesh);
      return mesh;
    };
    this.broadNear = mk(broadleafCrown(1), foliage, Math.min(nearCap, this.broad.length));
    this.broadFar = mk(broadleafCrown(0), foliage, this.broad.length);
    this.coniferMesh = mk(coniferCrown(), foliage, this.conifer.length);
    this.trunkMesh = mk(trunk(), bark, this.trunks.length);
    this.group.name = "trees";
    this.refresh();
  }

  /** Near-LOD focus (null = everything far) and a radius to keep clear (e.g. the tee box). */
  setView(focus: { x: number; z: number; r: number } | null, clear: { x: number; z: number; r: number } | null) {
    this.focus = focus;
    this.clear = clear;
    this.refresh();
  }

  private hidden(t: Inst) {
    const c = this.clear;
    return !!c && Math.hypot(t.x - c.x, t.z - c.z) < c.r;
  }

  private fill(mesh: InstancedMesh, list: Inst[]) {
    let n = 0;
    for (const t of list) {
      if (this.hidden(t)) continue;
      mesh.setMatrixAt(n, t.m);
      mesh.setColorAt(n, t.c);
      n++;
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  private refresh() {
    let near: Inst[] = [];
    let far: Inst[] = this.broad;
    const f = this.focus;
    if (f && this.nearCap > 0) {
      const scored = this.broad.map((t) => ({ t, d: Math.hypot(t.x - f.x, t.z - f.z) }));
      const inR = scored.filter((s) => s.d < f.r).sort((a, b) => a.d - b.d).slice(0, this.nearCap);
      const nearSet = new Set(inR.map((s) => s.t));
      near = inR.map((s) => s.t);
      far = this.broad.filter((t) => !nearSet.has(t));
    }
    this.fill(this.broadNear, near);
    this.fill(this.broadFar, far);
    this.fill(this.coniferMesh, this.conifer);
    this.fill(this.trunkMesh, this.trunks);
  }
}
