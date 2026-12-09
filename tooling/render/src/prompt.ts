/**
 * Prompt builder for hole renders. The img2img model only keeps features the
 * prompt names, so every prompt states the hole's real, sourced features:
 * course style (DNA), tree character (DNA tree cover + OSM leaf_type), water
 * when the hole line passes within 15 m of a scene water polygon (with where:
 * guarding the green / left / right of the line of play), bunkers from the
 * per-hole OSM counts, and the tee-to-green elevation change.
 */

export interface SceneJson {
  slug: string;
  name: string;
  water?: [number, number][][];
  /** Elevation range inside the course boundary (metres); present on newer scenes. */
  courseElevM?: { min: number; max: number };
  holes: {
    number: number;
    par: number | null;
    lengthYds: number;
    path: [number, number][];
    elevChangeFt: number;
  }[];
}

export interface HoleFacts {
  number: number;
  bunkersGreenside?: number;
  bunkersFairway?: number;
}

export interface CourseFacts {
  style: string | null;
  treeCoverPct: number | null;
  leafType: "needleleaved" | "broadleaved" | "mixed" | null;
}

type XZ = [number, number];

function pointInRing(p: XZ, ring: XZ[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function distToRing(p: XZ, ring: XZ[]): number {
  if (pointInRing(p, ring)) return 0;
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j]!, b = ring[i]!;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const l2 = dx * dx + dz * dz;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2)) : 0;
    best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz));
  }
  return best;
}

/** Describe water near a hole path (scene frame: x east, z south), or null. */
export function waterPhrase(path: XZ[], water: XZ[][] | undefined): string | null {
  if (!water?.length || path.length < 2) return null;
  // sample the path every ~5 m
  const pts: { p: XZ; frac: number; dir: XZ }[] = [];
  let total = 0;
  for (let i = 1; i < path.length; i++) total += Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1]);
  let acc = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!, b = path[i]!;
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(seg / 5));
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      pts.push({ p: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])], frac: (acc + t * seg) / (total || 1), dir: [(b[0] - a[0]) / (seg || 1), (b[1] - a[1]) / (seg || 1)] });
    }
    acc += seg;
  }
  const hits: { frac: number; side: "left" | "right" | "across" }[] = [];
  for (const q of pts) {
    for (const ring of water) {
      const d = distToRing(q.p, ring);
      if (d > 15) continue;
      if (d === 0) {
        hits.push({ frac: q.frac, side: "across" });
        continue;
      }
      // which side: centroid of ring relative to direction of play.
      // Scene frame has z pointing SOUTH, so the usual cross product flips sign.
      const cx = ring.reduce((s, r) => s + r[0], 0) / ring.length, cz = ring.reduce((s, r) => s + r[1], 0) / ring.length;
      const cross = q.dir[0] * (cz - q.p[1]) - q.dir[1] * (cx - q.p[0]);
      hits.push({ frac: q.frac, side: cross > 0 ? "right" : "left" });
    }
  }
  if (!hits.length) return null;
  if (hits.some((h) => h.frac >= 0.8)) return "a pond guarding the green";
  if (hits.some((h) => h.side === "across")) return "a water hazard crossing the fairway";
  const left = hits.filter((h) => h.side === "left").length, right = hits.length - left;
  return `water along the ${left >= right ? "left" : "right"} side of the fairway`;
}

function treePhrase(c: CourseFacts): string {
  const kind = c.leafType === "needleleaved" ? "pine and cypress trees" : c.leafType === "broadleaved" ? "deciduous trees" : "trees";
  const cover = c.treeCoverPct ?? 15;
  if (c.style === "desert") return "desert scrub and native plants framing the hole";
  if (c.style === "links" || cover < 6) return "open rolling terrain with fescue rough and few trees";
  if (cover < 20) return `scattered mature ${kind}`;
  return `mature ${kind} lining the hole`;
}

function bunkerPhrase(h: HoleFacts | undefined): string | null {
  const g = h?.bunkersGreenside ?? 0, f = h?.bunkersFairway ?? 0;
  const parts: string[] = [];
  if (g) parts.push(g > 1 ? "bunkers around the green" : "a greenside bunker");
  if (f) parts.push(f > 1 ? "fairway bunkers" : "a fairway bunker");
  return parts.length ? parts.join(" and ") : null;
}

export function teePrompt(scene: SceneJson, holeNumber: number, course: CourseFacts, hf: HoleFacts | undefined): string {
  const hole = scene.holes.find((h) => h.number === holeNumber)!;
  const style = course.style ?? "parkland";
  const bits = [
    `DSLR photograph standing on the tee box of a ${style} golf course, looking down the fairway at the green`,
    waterPhrase(hole.path, scene.water),
    bunkerPhrase(hf),
    treePhrase(course),
    hole.elevChangeFt >= 15 ? "elevated tee looking downhill" : hole.elevChangeFt <= -15 ? "fairway rising uphill to the green" : null,
    hole.par === 3 ? "short par 3 with the green in clear view" : null,
    "freshly mown striped fairway, soft afternoon sunlight, realistic textures, highly detailed, 35mm lens, golf digest photography",
  ];
  return bits.filter(Boolean).join(", ");
}

export function overviewPrompt(scene: SceneJson, course: CourseFacts): string {
  // No DNA yet (e.g. holes not mapped): don't claim a style the data doesn't support.
  const what = course.style ? `a ${course.style} golf course` : "a golf course";
  // Name the real relief (DEM, inside the course boundary) so the model keeps hills hills and flat flat.
  const relief = scene.courseElevM ? scene.courseElevM.max - scene.courseElevM.min : null;
  const terrain =
    relief === null ? null
    : relief >= 50 ? "routed through steep rolling hills and canyons with dramatic elevation changes"
    : relief >= 20 ? "on gently rolling hills"
    : "on flat ground";
  const bits = [
    `aerial drone photograph of ${what}`,
    terrain,
    scene.water?.length ? "ponds and water hazards" : null,
    treePhrase(course),
    "fairways, greens and white sand bunkers, soft afternoon sunlight, realistic textures, highly detailed, golf digest photography",
  ];
  return bits.filter(Boolean).join(", ");
}

/** Stable 31-bit seed per (slug, hole, kind) so re-renders are reproducible. */
export function seedFor(slug: string, hole: number | null, kind: string): number {
  let h = 2166136261;
  for (const c of `${slug}|${hole ?? "overview"}|${kind}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (h >>> 0) % 2147483647;
}
