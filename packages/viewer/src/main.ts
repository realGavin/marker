/**
 * Marker Golf 3D course viewer (docs/v2/architecture.md §5.1).
 * URL: ?scene=<scene.json URL>&hole=<n>&mode=<mode>&chrome=0|1&embed=0|1&capture=0|1
 */
import {
  LinearMipmapLinearFilter,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Texture,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { HoleOverlay } from "./holes";
import { isMode, onSetView, post, type ViewMode } from "./protocol";
import { parseScene, type SceneHole, type SceneManifest } from "./scene";
import { Atmosphere } from "./sky";
import { buildApron, buildTerrainMesh, decodeTerrarium, type TerrainUniforms } from "./terrain";
import { Trees, type TreeSpec } from "./trees";
import { attribution, Chrome, CSS, showError, showLoading } from "./ui";
import { clamp, fbm, isMobileDevice, loadImage, makeDetailTexture, readPixels, smoothstep } from "./util";
import { holeHeading, isTeeMode, ViewController } from "./view";
import { buildWater } from "./water";

declare global {
  interface Window {
    __markerReady?: boolean;
    __markerError?: string;
  }
}

const params = new URLSearchParams(location.search);
const capture = params.get("capture") === "1";
const embed = params.get("embed") === "1";
const chromeOn = !capture && params.get("chrome") !== "0";
const sceneParam = params.get("scene");
const holeParam = params.has("hole") ? Number(params.get("hole")) : undefined;
const modeParamRaw = params.get("mode");
const modeParam: ViewMode = isMode(modeParamRaw) ? modeParamRaw : "tee_ahead";
const mobile = isMobileDevice();
const CAPTURE_W = 1280, CAPTURE_H = 800;

const style = document.createElement("style");
style.textContent = CSS;
document.head.append(style);
const root = document.createElement("div");
root.id = "marker-viewer";
root.style.cssText = capture
  ? `position:relative;width:${CAPTURE_W}px;height:${CAPTURE_H}px;overflow:hidden`
  : "position:fixed;inset:0;overflow:hidden";
document.body.append(root);

function fail(message: string) {
  window.__markerError = message;
  showError(root, message);
  post({ type: "error", message });
}

const FOG = { tee: 0.00058, flyover: 0.00042, overview: 0.00024 } as const;
const fogFor = (m: ViewMode) => (isTeeMode(m) ? FOG.tee : m === "flyover" ? FOG.flyover : FOG.overview);

/** Sun behind-left of the golfer for each hole (front-lit, modelled shadows); SW for overview. */
function sunFor(hole: SceneHole | null): Vector3 {
  const el = (38 * Math.PI) / 180;
  const off = (40 * Math.PI) / 180;
  let horiz: Vector3;
  if (hole) {
    const h = holeHeading(hole);
    const left = new Vector3(h.z, 0, -h.x);
    horiz = h.clone().multiplyScalar(-Math.cos(off)).addScaledVector(left, Math.sin(off)).normalize();
  } else horiz = new Vector3(-Math.sin(off), 0, Math.cos(off));
  return horiz.multiplyScalar(Math.cos(el)).setY(Math.sin(el)).normalize();
}

/** Extra trees in the band just outside the scene so the horizon has a tree line. */
function apronTrees(
  scene: SceneManifest,
  edgeColorAt: (x: number, z: number) => [number, number, number],
  max: number,
): TreeSpec[] {
  const out: TreeSpec[] = [];
  const hw = scene.extentM.width / 2, hd = scene.extentM.depth / 2;
  const band = 420;
  let s = 987654321;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) | 0) >>> 0) / 4294967296;
  for (let tries = 0; tries < max * 12 && out.length < max; tries++) {
    const x = (rnd() * 2 - 1) * (hw + band), z = (rnd() * 2 - 1) * (hd + band);
    const d = Math.max(Math.abs(x) - hw, Math.abs(z) - hd);
    if (d < 6) continue;
    const [r, g, b] = edgeColorAt(x, z);
    const lum = 0.3 * r + 0.59 * g + 0.11 * b;
    const greenish = g > r * 1.02 && g > b * 1.08;
    const forest = smoothstep(0.5, 0.26, lum) * (greenish ? 1 : 0.15);
    const clump = smoothstep(0.38, 0.55, fbm(x / 160, z / 160, 3, 61));
    const p = forest * (0.35 + 0.65 * clump) * (1 - 0.5 * smoothstep(150, band, d));
    if (rnd() > p) continue;
    out.push({ x, z, h: 12 + rnd() * 11 });
  }
  return out;
}

async function boot() {
  if (!sceneParam) throw new Error("No course scene was specified.");
  const sceneUrl = new URL(sceneParam, location.href);

  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ antialias: true, powerPreference: "high-performance", preserveDrawingBuffer: capture });
  } catch {
    throw new Error("3D graphics (WebGL) are not available on this device.");
  }
  renderer.setPixelRatio(capture ? 1 : Math.min(window.devicePixelRatio || 1, mobile ? 1.75 : 2));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  root.prepend(renderer.domElement);
  renderer.domElement.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    fail("The 3D view was interrupted by the device. Reload to try again.");
  });

  const hideLoading = capture ? () => {} : showLoading(root);

  const res = await fetch(sceneUrl.href, { mode: "cors" });
  if (!res.ok) throw new Error(res.status === 404 ? "This course has no 3D model yet." : `Could not load the course model (${res.status}).`);
  const scene = parseScene(await res.json());
  // Courses whose holes are not mapped yet ship an overview-only scene: the whole course in 3D,
  // no tee views or flyovers. A placeholder "hole 0" at the centre keeps the view code uniform.
  const overviewOnly = scene.holes.length === 0;

  const [terrImg, aerialImg] = await Promise.all([
    loadImage(new URL(scene.terrain.file, sceneUrl).href),
    loadImage(new URL(scene.aerial.file, sceneUrl).href),
  ]);

  // ----------------------------------------------------------------- world
  const hf = decodeTerrarium(readPixels(terrImg), scene.extentM, scene.terrain.minElevM);
  const aerial = new Texture(aerialImg as TexImageSource);
  aerial.colorSpace = SRGBColorSpace;
  aerial.flipY = false;
  aerial.anisotropy = renderer.capabilities.getMaxAnisotropy();
  aerial.minFilter = LinearMipmapLinearFilter;
  aerial.generateMipmaps = true;
  aerial.needsUpdate = true;

  const uniforms: TerrainUniforms = { uDetail: { value: makeDetailTexture() }, uSat: { value: 1.06 } };
  const { mesh: terrain, stride } = buildTerrainMesh(hf, aerial, uniforms, mobile ? 180_000 : 420_000);
  const edgePx = readPixels(aerialImg, 512, Math.max(2, Math.round((512 * scene.extentM.depth) / scene.extentM.width)));
  const apron = buildApron(hf, stride, edgePx, uniforms);
  const groundAt = (x: number, z: number) => (hf.inside(x, z) ? hf.heightAt(x, z) : apron.heightAt(x, z));

  const world = new Scene();
  const atm = new Atmosphere(mobile ? 2048 : 4096);
  atm.addTo(world);
  world.add(terrain, apron.mesh);

  const treeCap = mobile ? 3200 : 6000;
  const step = scene.trees.length > treeCap ? scene.trees.length / treeCap : 1;
  const specs: TreeSpec[] = [];
  for (let f = 0; f < scene.trees.length && specs.length < treeCap; f += step) {
    const t = scene.trees[Math.floor(f)]!;
    specs.push({ x: t[0], z: t[1], h: clamp(t[2], 4, 40) });
  }
  specs.push(...apronTrees(scene, apron.edgeColorAt, mobile ? 700 : 2200));
  const trees = new Trees(specs, groundAt, mobile ? 500 : 1600);
  world.add(trees.group);

  const env = atm.makeEnvironment(renderer);
  world.add(buildWater(scene.water, groundAt, env));

  const overlay = new HoleOverlay(scene.holes, groundAt);
  // capture frames feed img2img renders: no centreline, markers, pins, flags or labels
  overlay.group.visible = !capture;
  world.add(overlay.group);

  // ----------------------------------------------------------------- camera + controls
  const camera = new PerspectiveCamera(50, 1.6, 0.5, 30000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.maxPolarAngle = 1.36;
  controls.minDistance = 120;
  controls.maxDistance = Math.max(scene.extentM.width, scene.extentM.depth) * 2.6;
  controls.screenSpacePanning = false;
  controls.zoomToCursor = true;
  controls.enabled = false;

  let chrome: Chrome | null = null;
  let needsRender = true;
  let booted = false;
  let readyFrames = -1; // >0 → frames left before __markerReady
  const sun = { from: sunFor(null), to: sunFor(null) };
  const fog: { from: number; to: number } = { from: FOG.tee, to: FOG.tee };

  const shadowFor = (hole: SceneHole, mode: ViewMode) => {
    if (mode === "overview" || overviewOnly) {
      atm.fitShadow(new Vector3(0, hf.maxH * 0.5, 0), Math.max(scene.extentM.width, scene.extentM.depth) * 0.58);
      return;
    }
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of hole.path) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    const r = Math.max(260, Math.hypot(maxX - minX, maxZ - minZ) / 2 + 170);
    atm.fitShadow(new Vector3(cx, groundAt(cx, cz), cz), r);
  };

  const PAD_M = 120; // tooling/etl scene.ts pads the course bbox by this much
  const centre: SceneHole = {
    number: 0, par: null, handicap: null, lengthYds: null, lengthSource: null,
    tee: [0, groundAt(0, 0), 0], green: [0, groundAt(0, 0), 0], path: [[0, 0], [0, 1]], elevChangeFt: null, tees: [],
  };
  const viewHoles = overviewOnly ? [centre] : scene.holes;
  const hw = scene.extentM.width / 2 - PAD_M, hd = scene.extentM.depth / 2 - PAD_M;
  const view = new ViewController(camera, renderer.domElement, controls, {
    groundAt,
    holes: viewHoles,
    extent: scene.extentM,
    ...(overviewOnly ? { overviewBounds: { minX: -hw, maxX: hw, minZ: -hd, maxZ: hd }, tour: scene.tour } : {}),
    onViewChosen(hole, mode) {
      if (capture) window.__markerReady = false;
      overlay.setState(mode, hole.number);
      chrome?.update(hole, mode);
      const tee = isTeeMode(mode);
      const mid = hole.path[Math.floor(hole.path.length / 2)]!;
      trees.setView(
        mode === "overview" || overviewOnly ? null : tee ? { x: hole.tee[0], z: hole.tee[2], r: 320 } : { x: mid[0], z: mid[1], r: 450 },
        tee ? { x: hole.tee[0], z: hole.tee[2], r: 9 } : null,
      );
      sun.from = atm.sunDir.clone();
      sun.to = sunFor(mode === "overview" || overviewOnly ? null : hole);
      fog.from = atm.fog.density;
      fog.to = fogFor(mode);
      if (mode === "overview") {
        // keep the course itself within ~8% haze however far the overview camera sits
        const f = view.overviewFrame();
        fog.to = Math.min(FOG.overview, 0.29 / Math.max(1, f.pos.distanceTo(f.target)));
      }
      camera.near = isTeeMode(mode) ? 0.5 : 2;
      camera.updateProjectionMatrix();
      if (booted) post({ type: "viewChanged", hole: hole.number, mode });
    },
    onSettled(hole, mode) {
      atm.setSunDir(sun.to);
      atm.fog.density = fog.to;
      shadowFor(hole, mode);
      renderer.shadowMap.needsUpdate = true;
      needsRender = true;
      if (capture && booted) readyFrames = 3;
    },
    onFlyoverDone(hole) {
      post({ type: "flyoverDone", hole: hole.number });
    },
  });
  view.instant = true;
  view.captureMode = capture;

  if (chromeOn) {
    const ce = scene.courseElevM;
    const elevFt: [number, number] | null = ce ? [Math.round(ce.min * 3.28084), Math.round(ce.max * 3.28084)] : null;
    chrome = new Chrome(root, scene.name, scene.holes, { showHoleStrip: !embed, embed, ...(overviewOnly ? { overviewOnly: { elevFt } } : {}) }, (h, m) =>
      view.set(h, m, performance.now()),
    );
  }
  if (!capture) attribution(root, scene.terrain.source);

  const resize = () => {
    const w = capture ? CAPTURE_W : root.clientWidth || window.innerWidth;
    const h = capture ? CAPTURE_H : root.clientHeight || window.innerHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    view.refit();
    overlay.setResolution(w, h);
    needsRender = true;
  };
  window.addEventListener("resize", resize);
  resize();

  const startHole = viewHoles.find((h) => h.number === holeParam)?.number ?? viewHoles[0]!.number;
  // overview-only scenes: overview, or the whole-course flyover tour
  const onlyMode = (m: ViewMode | undefined): ViewMode | undefined => (m === undefined ? undefined : m === "flyover" ? "flyover" : "overview");
  view.set(startHole, overviewOnly ? onlyMode(modeParam) : modeParam, performance.now());
  view.instant = capture;
  onSetView((m) => view.set(m.hole, overviewOnly ? onlyMode(m.mode) : m.mode, performance.now()));

  renderer.initTexture(aerial);
  const bound = (v: number, a: number, b: number) => clamp(v, a, b);

  const loop = (now: number) => {
    requestAnimationFrame(loop);
    let moved = view.update(now);
    if (controls.enabled) {
      if (controls.update()) moved = true;
      // keep the orbit over the course and above the ground
      const t = controls.target;
      t.x = bound(t.x, -scene.extentM.width / 2, scene.extentM.width / 2);
      t.z = bound(t.z, -scene.extentM.depth / 2, scene.extentM.depth / 2);
      const floor = groundAt(camera.position.x, camera.position.z) + 25;
      if (camera.position.y < floor) camera.position.y = floor;
    }
    const tt = view.transitionT;
    if (tt !== null) {
      const d = sun.from.clone().lerp(sun.to, tt).normalize();
      atm.setSunDir(d);
      atm.sun.position.copy(atm.sun.target.position).addScaledVector(d, 2500);
      atm.fog.density = fog.from + (fog.to - fog.from) * tt;
      if (!mobile) renderer.shadowMap.needsUpdate = true;
    }
    if (moved || needsRender) {
      atm.follow(camera.position);
      overlay.setFov(camera.fov);
      renderer.render(world, camera);
      needsRender = false;
    }
    if (readyFrames > 0 && --readyFrames === 0) window.__markerReady = true;
  };

  // first full frame (textures uploaded, trees drawn) before announcing readiness
  atm.follow(camera.position);
  renderer.render(world, camera);
  booted = true;
  requestAnimationFrame((t) => {
    loop(t);
    requestAnimationFrame(() => {
      hideLoading();
      post({ type: "ready", holes: scene.holes.map((h) => h.number) });
      if (capture) window.__markerReady = true;
      post({ type: "viewChanged", hole: view.hole.number, mode: view.mode });
    });
  });
}

boot().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error("[marker-viewer]", err);
  fail(msg);
});
