/**
 * Scene manifest v1 (docs/v2/architecture.md §3) + a small hand-written validator.
 * Frame: x = metres east, z = metres south, y = metres above terrain.minElevM.
 */

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];

export interface SceneTee {
  name: string;
  color: string | null;
  pos: Vec3 | null;
  yards: number | null;
}

export interface SceneHole {
  number: number;
  par: number | null;
  handicap: number | null;
  lengthYds: number | null;
  lengthSource: string | null;
  tee: Vec3;
  green: Vec3;
  path: Vec2[];
  elevChangeFt: number | null;
  tees: SceneTee[];
}

export interface SceneManifest {
  version: 1;
  slug: string;
  name: string;
  origin: { lat: number; lng: number };
  bbox: [number, number, number, number];
  extentM: { width: number; depth: number };
  terrain: {
    file: string;
    encoding: "terrarium";
    width: number;
    height: number;
    minElevM: number;
    maxElevM: number;
    /** Elevation data source (absent on older scenes = AWS Terrain Tiles). */
    source: "usgs-3dep" | "aws-terrarium";
  };
  aerial: { file: string; width: number; height: number };
  trees: Vec3[];
  water: Vec2[][];
  /** Elevation range inside the course boundary, metres (null on older scenes). */
  courseElevM: { min: number; max: number } | null;
  /** Overview-only scenes: mapped golf-corridor centrelines in flyover order (may be empty). */
  tour: Vec2[][];
  /** Empty for overview-only scenes (course holes not mapped yet). */
  holes: SceneHole[];
}

class SceneError extends Error {}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function num(v: unknown, where: string): number {
  if (!isNum(v)) throw new SceneError(`scene.json: ${where} must be a number`);
  return v;
}
function numOrNull(v: unknown): number | null {
  return isNum(v) ? v : null;
}
function str(v: unknown, where: string): string {
  if (typeof v !== "string" || !v) throw new SceneError(`scene.json: ${where} must be a string`);
  return v;
}
function vec2(v: unknown, where: string): Vec2 {
  if (!Array.isArray(v) || v.length < 2 || !isNum(v[0]) || !isNum(v[1]))
    throw new SceneError(`scene.json: ${where} must be [x, z]`);
  return [v[0], v[1]];
}
function vec3(v: unknown, where: string): Vec3 {
  if (!Array.isArray(v) || v.length < 3 || !isNum(v[0]) || !isNum(v[1]) || !isNum(v[2]))
    throw new SceneError(`scene.json: ${where} must be [x, y, z]`);
  return [v[0], v[1], v[2]];
}

export function parseScene(raw: unknown): SceneManifest {
  if (!isObj(raw)) throw new SceneError("scene.json is not an object");
  if (raw.version !== 1) throw new SceneError(`unsupported scene version ${String(raw.version)}`);
  const extent = isObj(raw.extentM) ? raw.extentM : null;
  const terrain = isObj(raw.terrain) ? raw.terrain : null;
  const aerial = isObj(raw.aerial) ? raw.aerial : null;
  if (!extent || !terrain || !aerial) throw new SceneError("scene.json: extentM, terrain and aerial are required");
  if (terrain.encoding !== "terrarium") throw new SceneError("scene.json: terrain.encoding must be terrarium");
  const origin = isObj(raw.origin) ? raw.origin : {};
  const bboxRaw = Array.isArray(raw.bbox) ? raw.bbox : [];

  const holesRaw = Array.isArray(raw.holes) ? raw.holes : [];
  const holes: SceneHole[] = [];
  holesRaw.forEach((h, i) => {
    if (!isObj(h)) return;
    const where = `holes[${i}]`;
    const path = (Array.isArray(h.path) ? h.path : []).map((p, k) => vec2(p, `${where}.path[${k}]`));
    const tee = vec3(h.tee, `${where}.tee`);
    const green = vec3(h.green, `${where}.green`);
    if (path.length < 2) {
      path.length = 0;
      path.push([tee[0], tee[2]], [green[0], green[2]]);
    }
    const tees: SceneTee[] = (Array.isArray(h.tees) ? h.tees : []).filter(isObj).map((t) => ({
      name: typeof t.name === "string" ? t.name : "Tee",
      color: typeof t.color === "string" && /^#[0-9a-f]{3,8}$/i.test(t.color) ? t.color : null,
      pos: Array.isArray(t.pos) ? vec3(t.pos, `${where}.tees.pos`) : null,
      yards: numOrNull(t.yards),
    }));
    holes.push({
      number: num(h.number, `${where}.number`),
      par: numOrNull(h.par),
      handicap: numOrNull(h.handicap),
      lengthYds: numOrNull(h.lengthYds),
      lengthSource: typeof h.lengthSource === "string" ? h.lengthSource : null,
      tee,
      green,
      path,
      elevChangeFt: numOrNull(h.elevChangeFt),
      tees,
    });
  });
  holes.sort((a, b) => a.number - b.number);

  const trees: Vec3[] = [];
  if (Array.isArray(raw.trees))
    for (const t of raw.trees)
      if (Array.isArray(t) && isNum(t[0]) && isNum(t[1]))
        trees.push([t[0], t[1], isNum(t[2]) && t[2] > 1 ? t[2] : 14]);

  const water: Vec2[][] = [];
  if (Array.isArray(raw.water))
    raw.water.forEach((poly, i) => {
      if (!Array.isArray(poly)) return;
      const pts = poly.map((p, k) => vec2(p, `water[${i}][${k}]`));
      if (pts.length >= 3) water.push(pts);
    });

  const ce = isObj(raw.courseElevM) ? raw.courseElevM : null;
  const courseElevM = ce && isNum(ce.min) && isNum(ce.max) && ce.max >= ce.min ? { min: ce.min, max: ce.max } : null;

  const tour: Vec2[][] = [];
  if (Array.isArray(raw.tour))
    raw.tour.forEach((line, i) => {
      if (!Array.isArray(line)) return;
      const pts = line.map((p, k) => vec2(p, `tour[${i}][${k}]`));
      if (pts.length >= 2) tour.push(pts);
    });

  const width = num(extent.width, "extentM.width");
  const depth = num(extent.depth, "extentM.depth");
  if (width <= 0 || depth <= 0) throw new SceneError("scene.json: extentM must be positive");

  return {
    version: 1,
    slug: typeof raw.slug === "string" ? raw.slug : "course",
    name: typeof raw.name === "string" ? raw.name : "Golf course",
    origin: { lat: isNum(origin.lat) ? origin.lat : 0, lng: isNum(origin.lng) ? origin.lng : 0 },
    bbox: [0, 1, 2, 3].map((k) => (isNum(bboxRaw[k]) ? (bboxRaw[k] as number) : 0)) as SceneManifest["bbox"],
    extentM: { width, depth },
    terrain: {
      file: str(terrain.file, "terrain.file"),
      encoding: "terrarium",
      width: num(terrain.width, "terrain.width"),
      height: num(terrain.height, "terrain.height"),
      minElevM: num(terrain.minElevM, "terrain.minElevM"),
      maxElevM: num(terrain.maxElevM, "terrain.maxElevM"),
      source: terrain.source === "usgs-3dep" ? "usgs-3dep" : "aws-terrarium",
    },
    aerial: {
      file: str(aerial.file, "aerial.file"),
      width: numOrNull(aerial.width) ?? 0,
      height: numOrNull(aerial.height) ?? 0,
    },
    trees: trees.slice(0, 6000),
    water,
    courseElevM,
    tour,
    holes,
  };
}
