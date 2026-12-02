import { Color, Group, Mesh, MeshStandardMaterial, Shape, ShapeGeometry, Vector2, type Texture } from "three";
import type { Vec2 } from "./scene";
import { makeRippleNormalTexture } from "./util";

/**
 * Flat water polygons at the lowest shoreline height, with a low-roughness standard material
 * reflecting the pre-filtered sky (Fresnel makes it read as glassy from a tee, dark from above).
 */
export function buildWater(polys: Vec2[][], heightAt: (x: number, z: number) => number, env: Texture | null): Group {
  const group = new Group();
  group.name = "water";
  if (!polys.length) return group;
  const ripple = makeRippleNormalTexture();
  ripple.repeat.set(1 / 9, 1 / 9);
  const mat = new MeshStandardMaterial({
    color: new Color("#1f3c45"),
    roughness: 0.06,
    metalness: 0.0,
    envMap: env,
    envMapIntensity: 1.0,
    normalMap: ripple,
    normalScale: new Vector2(0.12, 0.12),
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  for (const poly of polys) {
    let level = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
      for (let t = 0; t < 1; t += 0.25) level = Math.min(level, heightAt(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t));
    }
    // shape lives in XY; rotate onto XZ with (x, -z) → (x, z)
    const shape = new Shape(poly.map(([x, z]) => new Vector2(x, -z)));
    const g = new ShapeGeometry(shape);
    const m = new Mesh(g, mat);
    m.rotation.x = -Math.PI / 2;
    m.position.y = level + 0.25;
    m.receiveShadow = true;
    group.add(m);
  }
  return group;
}
