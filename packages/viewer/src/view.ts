import { CatmullRomCurve3, Euler, MathUtils, PerspectiveCamera, Quaternion, Vector3 } from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { ViewMode } from "./protocol";
import type { SceneHole } from "./scene";
import { clamp, easeInOutCubic, easeInOutSine } from "./util";

const EYE = 1.7;
const SIDE_YAW = MathUtils.degToRad(55);
const FLY_HEIGHT = 35;

interface Pose {
  pos: Vector3;
  quat: Quaternion;
  fov: number;
}

interface Anim {
  from: Pose;
  to: Pose;
  t0: number;
  dur: number;
  lift: number;
  done: () => void;
}

interface Flight {
  hole: SceneHole;
  cam: CatmullRomCurve3;
  look: CatmullRomCurve3;
  aheadFrac: number;
  t0: number;
  dur: number;
}

export interface ViewHost {
  groundAt(x: number, z: number): number;
  holes: SceneHole[];
  extent: { width: number; depth: number };
  /** Overview-only scenes: frame this rectangle instead of the hole geometry. */
  overviewBounds?: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Overview-only scenes: golf-corridor centrelines to fly along, in order (else an orbit). */
  tour?: [number, number][][];
  onSettled(hole: SceneHole, mode: ViewMode): void;
  onFlyoverDone(hole: SceneHole): void;
  /** called when a view is chosen (before any transition) */
  onViewChosen(hole: SceneHole, mode: ViewMode): void;
}

export const isTeeMode = (m: ViewMode) => m === "tee_ahead" || m === "tee_left" || m === "tee_right";

/** Heading (tee → aim point) as a unit XZ vector. */
export function holeHeading(h: SceneHole): Vector3 {
  const a = aimPoint(h);
  return new Vector3(a[0] - h.tee[0], 0, a[1] - h.tee[2]).normalize();
}

/** First significant turn of the hole line (dogleg corner) or the green. */
export function aimPoint(h: SceneHole): [number, number] {
  const p = h.path;
  let along = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const a = p[i - 1]!, b = p[i]!, c = p[i + 1]!;
    along += Math.hypot(b[0] - a[0], b[1] - a[1]);
    const a1 = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const a2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
    let d = Math.abs(a2 - a1);
    if (d > Math.PI) d = 2 * Math.PI - d;
    if (d > MathUtils.degToRad(14) && along > 70) return [b[0], b[1]];
  }
  return [h.green[0], h.green[2]];
}

export class ViewController {
  mode: ViewMode = "tee_ahead";
  hole: SceneHole;
  private anim: Anim | null = null;
  private flight: Flight | null = null;
  private teeYaw = 0;
  private teePitch = 0;
  private yawOff = 0;
  private pitchOff = 0;
  private dragging: { x: number; y: number; id: number } | null = null;
  private instantMode = false;
  /** capture: flyovers jump straight to their final pose */
  captureMode = false;

  constructor(
    private camera: PerspectiveCamera,
    private dom: HTMLElement,
    private controls: OrbitControls,
    private host: ViewHost,
  ) {
    this.hole = host.holes[0]!;
    controls.enabled = false;
    dom.addEventListener("pointerdown", this.onDown);
    window.addEventListener("pointermove", this.onMove);
    window.addEventListener("pointerup", this.onUp);
    window.addEventListener("pointercancel", this.onUp);
  }

  set instant(v: boolean) {
    this.instantMode = v;
  }

  get busy(): boolean {
    return this.anim !== null || this.flight !== null;
  }

  // ------------------------------------------------------------------ input (tee look-around)
  private onDown = (e: PointerEvent) => {
    if (!isTeeMode(this.mode) || this.anim) return;
    this.dragging = { x: e.clientX, y: e.clientY, id: e.pointerId };
  };
  private onMove = (e: PointerEvent) => {
    const d = this.dragging;
    if (!d || e.pointerId !== d.id) return;
    const k = MathUtils.degToRad(this.camera.fov) / Math.max(200, this.dom.clientHeight);
    this.yawOff += (e.clientX - d.x) * k;
    this.pitchOff = clamp(this.pitchOff + (e.clientY - d.y) * k, -0.6 - this.teePitch, 0.5 - this.teePitch);
    d.x = e.clientX;
    d.y = e.clientY;
    this.applyTeeLook();
    this.dirty = true;
  };
  private onUp = (e: PointerEvent) => {
    if (this.dragging && e.pointerId === this.dragging.id) this.dragging = null;
  };
  dirty = false;

  private applyTeeLook() {
    this.camera.quaternion.setFromEuler(new Euler(this.teePitch + this.pitchOff, this.teeYaw + this.yawOff, 0, "YXZ"));
  }

  // ------------------------------------------------------------------ poses
  baseFov(mode: ViewMode): number {
    const aspect = this.camera.aspect;
    const vBase = mode === "overview" ? 42 : mode === "flyover" ? 52 : 50;
    const hMin = mode === "overview" ? 50 : 64; // keep a usable horizontal field on portrait phones
    const vFromH = MathUtils.radToDeg(2 * Math.atan(Math.tan(MathUtils.degToRad(hMin) / 2) / aspect));
    return clamp(Math.max(vBase, vFromH), vBase, 72);
  }

  private teePose(h: SceneHole, mode: ViewMode): Pose & { yaw: number; pitch: number } {
    const g = this.host.groundAt(h.tee[0], h.tee[2]);
    const pos = new Vector3(h.tee[0], g + EYE, h.tee[2]);
    const [ax, az] = aimPoint(h);
    const dx = ax - pos.x, dz = az - pos.z;
    const dist = Math.max(1, Math.hypot(dx, dz));
    // aim at the ground of the target, slightly lowered so more of the hole is in frame
    const ty = this.host.groundAt(ax, az) + 1;
    let yaw = Math.atan2(-dx, -dz);
    if (mode === "tee_left") yaw += SIDE_YAW;
    if (mode === "tee_right") yaw -= SIDE_YAW;
    const pitch = clamp(Math.atan2(ty - pos.y, dist), -0.35, 0.15) - MathUtils.degToRad(2.5);
    const quat = new Quaternion().setFromEuler(new Euler(pitch, yaw, 0, "YXZ"));
    return { pos, quat, fov: this.baseFov(mode), yaw, pitch };
  }

  overviewFrame(): { target: Vector3; pos: Vector3 } {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    if (this.host.overviewBounds) ({ minX, maxX, minZ, maxZ } = this.host.overviewBounds);
    else for (const h of this.host.holes)
      for (const [x, z] of [...h.path, [h.tee[0], h.tee[2]] as [number, number], [h.green[0], h.green[2]] as [number, number]]) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
      }
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    const target = new Vector3(cx, this.host.groundAt(cx, cz), cz);
    // A course much longer north–south than east–west is viewed from the west on landscape screens,
    // so its long axis runs across the screen (from the south it would be a sliver). The default sun
    // (south-west) then stays behind the camera's shoulder, keeping the hills front-lit.
    const fromWest = this.camera.aspect >= 1 && maxZ - minZ > (maxX - minX) * 1.15;
    const spanAcross = fromWest ? maxZ - minZ : maxX - minX, spanDeep = fromWest ? maxX - minX : maxZ - minZ;
    const halfW = spanAcross / 2 + 90, halfD = spanDeep / 2 + 90;
    const fov = MathUtils.degToRad(this.baseFov("overview"));
    const hfov = 2 * Math.atan(Math.tan(fov / 2) * this.camera.aspect);
    const portrait = this.camera.aspect < 1;
    // portrait phones look more top-down and may crop the course sides a little (pan/zoom to explore)
    const polar = MathUtils.degToRad(portrait ? 36 : 50);
    // distance so the course footprint fits horizontally and (foreshortened) vertically
    const dW = (halfW * (portrait ? 0.78 : 1)) / Math.tan(hfov / 2);
    const dD = (halfD * Math.cos(polar) + halfD * 0.35) / Math.tan(fov / 2);
    const dist = clamp(Math.max(dW, dD) * 1.05, 300, 6000);
    const pos = fromWest
      ? new Vector3(cx - Math.sin(polar) * dist, target.y + Math.cos(polar) * dist, cz)
      : new Vector3(cx, target.y + Math.cos(polar) * dist, cz + Math.sin(polar) * dist);
    return { target, pos };
  }

  private lookQuat(pos: Vector3, target: Vector3): Quaternion {
    const m = new PerspectiveCamera();
    m.position.copy(pos);
    m.lookAt(target);
    return m.quaternion.clone();
  }

  private buildFlight(h: SceneHole): Flight {
    const ga = this.host.groundAt;
    const path = h.path;
    // densify the centreline
    const dense: Vector3[] = [];
    for (let i = 0; i < path.length - 1; i++) {
      const [ax, az] = path[i]!, [bx, bz] = path[i + 1]!;
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 20));
      for (let k = 0; k < n; k++) dense.push(new Vector3(ax + ((bx - ax) * k) / n, 0, az + ((bz - az) * k) / n));
    }
    const last = path[path.length - 1]!;
    dense.push(new Vector3(last[0], 0, last[1]));
    const along: number[] = [0];
    for (let i = 1; i < dense.length; i++) along.push(along[i - 1]! + dense[i]!.distanceTo(dense[i - 1]!));
    const total = along[along.length - 1]!;
    for (const p of dense) p.y = ga(p.x, p.z);

    const dir0 = dense[1]!.clone().sub(dense[0]!).setY(0).normalize();
    const dirN = dense[dense.length - 1]!.clone().sub(dense[dense.length - 2]!).setY(0).normalize();
    const green = dense[dense.length - 1]!;

    // terrain-following camera heights: max ground in a window, then smoothed
    const raw = dense.map((p, i) => {
      let m = p.y;
      for (let j = 0; j < dense.length; j++) if (Math.abs(along[j]! - along[i]!) < 45) m = Math.max(m, dense[j]!.y);
      return m + FLY_HEIGHT;
    });
    const smooth = raw.map((_, i) => {
      let s = 0, n = 0;
      for (let j = Math.max(0, i - 2); j <= Math.min(raw.length - 1, i + 2); j++) { s += raw[j]!; n++; }
      return s / n;
    });

    const camPts: Vector3[] = [];
    const start = dense[0]!.clone().addScaledVector(dir0, -35);
    start.y = Math.max(ga(start.x, start.z), dense[0]!.y) + 20;
    camPts.push(start);
    for (let i = 0; i < dense.length; i++) {
      if (along[i]! > total - 45) break;
      if (i === 0) continue;
      camPts.push(new Vector3(dense[i]!.x, smooth[i]!, dense[i]!.z));
    }
    const end = green.clone().addScaledVector(dirN, -62);
    end.y = Math.max(green.y, ga(end.x, end.z)) + 50;
    camPts.push(end);
    if (camPts.length < 3) camPts.splice(1, 0, camPts[0]!.clone().lerp(end, 0.5));

    const lookPts = dense.map((p) => new Vector3(p.x, p.y + 1.5, p.z));
    if (lookPts.length < 3) lookPts.splice(1, 0, lookPts[0]!.clone().lerp(lookPts[1]!, 0.5));
    const cam = new CatmullRomCurve3(camPts, false, "centripetal");
    const look = new CatmullRomCurve3(lookPts, false, "centripetal");
    return { hole: h, cam, look, aheadFrac: Math.min(0.92, 150 / Math.max(1, total)), t0: 0, dur: clamp(total / 28, 7, 16) * 1000 };
  }

  /**
   * Course tour for overview-only scenes (holes not mapped): one loop over the whole course on an
   * ellipse inside the course bounds, ~140 m above the highest ground nearby, looking down and
   * ahead at an inner ring so the real relief scrolls past. Starts and ends on the west side,
   * where the overview camera sits for long north–south courses.
   */
  private buildCourseTour(h: SceneHole): Flight {
    if (this.host.tour?.length) return this.buildCorridorTour(h, this.host.tour);
    const ga = this.host.groundAt;
    const b = this.host.overviewBounds!;
    const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
    const rx = ((b.maxX - b.minX) / 2) * 0.72, rz = ((b.maxZ - b.minZ) / 2) * 0.72;
    const N = 64, PHASE = 0.11; // look target leads the camera by ~11% of the loop
    const ring = (s: number, th: number) => new Vector3(cx + s * rx * Math.cos(th), 0, cz + s * rz * Math.sin(th));
    const th0 = Math.PI; // west
    const camRaw: Vector3[] = [];
    for (let i = 0; i <= N; i++) {
      const p = ring(1, th0 + (2 * Math.PI * i) / N);
      let m = -Infinity;
      for (let a = 0; a < 8; a++) m = Math.max(m, ga(p.x + 150 * Math.cos(a * 0.785), p.z + 150 * Math.sin(a * 0.785)), ga(p.x, p.z));
      p.y = m + 140;
      camRaw.push(p);
    }
    // smooth the heights so the camera glides instead of tracking every ridge
    const camPts = camRaw.map((p, i) => {
      let s = 0, n = 0;
      for (let j = -3; j <= 3; j++) { s += camRaw[(i + j + camRaw.length) % camRaw.length]!.y; n++; }
      return new Vector3(p.x, s / n, p.z);
    });
    const lookPts: Vector3[] = [];
    for (let i = 0; i <= N; i++) {
      const p = ring(0.3, th0 + 2 * Math.PI * (i / N + PHASE));
      p.y = ga(p.x, p.z);
      lookPts.push(p);
    }
    const perimeter = Math.PI * (3 * (rx + rz) - Math.sqrt((3 * rx + rz) * (rx + 3 * rz)));
    const cam = new CatmullRomCurve3(camPts, false, "centripetal");
    const look = new CatmullRomCurve3(lookPts, false, "centripetal");
    return { hole: h, cam, look, aheadFrac: 0, t0: 0, dur: clamp(perimeter / 45, 30, 70) * 1000 };
  }

  /**
   * Corridor flyover: follow each mapped golf corridor's centreline ~60 m above the ground, looking
   * ~220 m ahead, and climb to ~130 m for the hops between corridors (over housing). Heights follow
   * the terrain (max ground in a window), smoothed so the camera glides.
   */
  private buildCorridorTour(h: SceneHole, tour: [number, number][][]): Flight {
    const ga = this.host.groundAt;
    const pts: { x: number; z: number; hop: boolean }[] = [];
    const addLeg = (ax: number, az: number, bx: number, bz: number, hop: boolean) => {
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 15));
      for (let k = 0; k < n; k++) pts.push({ x: ax + ((bx - ax) * k) / n, z: az + ((bz - az) * k) / n, hop });
    };
    tour.forEach((line, li) => {
      if (li > 0) { const p = tour[li - 1]!, e = p[p.length - 1]!; addLeg(e[0], e[1], line[0]![0], line[0]![1], true); }
      for (let i = 0; i < line.length - 1; i++) addLeg(line[i]![0], line[i]![1], line[i + 1]![0], line[i + 1]![1], false);
    });
    const last = tour[tour.length - 1]!, lp = last[last.length - 1]!;
    pts.push({ x: lp[0], z: lp[1], hop: false });
    const along: number[] = [0];
    for (let i = 1; i < pts.length; i++) along.push(along[i - 1]! + Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.z - pts[i - 1]!.z));
    const total = along[along.length - 1]!;
    const ground = pts.map((p) => ga(p.x, p.z));
    const raw = pts.map((p, i) => {
      let m = ground[i]!;
      for (let j = Math.max(0, i - 8); j <= Math.min(pts.length - 1, i + 8); j++) if (Math.abs(along[j]! - along[i]!) < 90) m = Math.max(m, ground[j]!);
      return m + (p.hop ? 130 : 60);
    });
    const W = 6;
    const camPts = pts.map((p, i) => {
      let s = 0, n = 0;
      for (let j = Math.max(0, i - W); j <= Math.min(raw.length - 1, i + W); j++) { s += raw[j]!; n++; }
      return new Vector3(p.x, s / n, p.z);
    });
    const lookPts = pts.map((p, i) => new Vector3(p.x, ground[i]! + 2, p.z));
    const cam = new CatmullRomCurve3(camPts, false, "centripetal");
    const look = new CatmullRomCurve3(lookPts, false, "centripetal");
    return { hole: h, cam, look, aheadFrac: Math.min(0.5, 220 / Math.max(1, total)), t0: 0, dur: clamp(total / 32, 20, 120) * 1000 };
  }

  private flightPose(f: Flight, u: number): Pose {
    const pos = f.cam.getPointAt(u);
    const target = f.look.getPointAt(Math.min(1, u + f.aheadFrac * (1 - u * 0.35)));
    return { pos, quat: this.lookQuat(pos, target), fov: this.baseFov("flyover") };
  }

  // ------------------------------------------------------------------ public
  set(holeNumber: number | undefined, mode: ViewMode | undefined, now: number) {
    const hole = this.host.holes.find((h) => h.number === holeNumber) ?? this.hole;
    mode = mode ?? this.mode;
    this.flight = null;
    this.anim = null;
    this.dragging = null;
    this.controls.enabled = false;
    this.mode = mode;
    this.hole = hole;
    this.yawOff = 0;
    this.pitchOff = 0;
    this.host.onViewChosen(hole, mode);

    let to: Pose;
    let done: () => void;
    if (isTeeMode(mode)) {
      const p = this.teePose(hole, mode);
      this.teeYaw = p.yaw;
      this.teePitch = p.pitch;
      to = p;
      done = () => this.host.onSettled(hole, mode!);
    } else if (mode === "overview") {
      const f = this.overviewFrame();
      to = { pos: f.pos, quat: this.lookQuat(f.pos, f.target), fov: this.baseFov("overview") };
      done = () => {
        this.controls.target.copy(f.target);
        this.controls.enabled = true;
        this.controls.update();
        this.host.onSettled(hole, "overview");
      };
    } else {
      const flight = this.host.overviewBounds ? this.buildCourseTour(hole) : this.buildFlight(hole);
      to = this.flightPose(flight, 0);
      done = () => {
        this.host.onSettled(hole, "flyover");
        if (this.captureMode) {
          const end = this.flightPose(flight, 1);
          this.applyPose(end);
          this.host.onFlyoverDone(hole);
          return;
        }
        flight.t0 = performance.now();
        this.flight = flight;
      };
    }

    if (this.instantMode) {
      this.applyPose(to);
      done();
      return;
    }
    const from: Pose = { pos: this.camera.position.clone(), quat: this.camera.quaternion.clone(), fov: this.camera.fov };
    const dist = from.pos.distanceTo(to.pos);
    const angle = from.quat.angleTo(to.quat);
    const dur = dist < 2 ? clamp(400 + angle * 500, 450, 1100) : clamp(900 + dist * 0.55, 1000, 2400);
    const lift = dist > 60 ? Math.min(380, dist * 0.32) : 0;
    this.anim = { from, to, t0: now, dur, lift, done };
  }

  /** Recompute the current pose for a new aspect ratio (no animation). */
  refit() {
    if (this.anim || this.flight) return;
    if (isTeeMode(this.mode)) {
      this.camera.fov = this.baseFov(this.mode);
    } else if (this.mode === "overview") {
      this.camera.fov = this.baseFov("overview");
    } else this.camera.fov = this.baseFov("flyover");
    this.camera.updateProjectionMatrix();
  }

  private applyPose(p: Pose) {
    this.camera.position.copy(p.pos);
    this.camera.quaternion.copy(p.quat);
    if (this.camera.fov !== p.fov) {
      this.camera.fov = p.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  /** Advance animations; returns true when the camera moved this frame. */
  update(now: number): boolean {
    let moved = this.dirty;
    this.dirty = false;
    const a = this.anim;
    if (a) {
      const raw = clamp((now - a.t0) / a.dur, 0, 1);
      const t = easeInOutCubic(raw);
      const p = new Vector3().lerpVectors(a.from.pos, a.to.pos, t);
      if (a.lift > 0) p.y += a.lift * 4 * t * (1 - t);
      const floor = this.host.groundAt(p.x, p.z) + 1.5;
      if (p.y < floor) p.y = floor;
      this.camera.position.copy(p);
      this.camera.quaternion.slerpQuaternions(a.from.quat, a.to.quat, t);
      this.camera.fov = a.from.fov + (a.to.fov - a.from.fov) * t;
      this.camera.updateProjectionMatrix();
      moved = true;
      if (raw >= 1) {
        this.anim = null;
        a.done();
      }
    }
    const f = this.flight;
    if (f) {
      const raw = clamp((now - f.t0) / f.dur, 0, 1);
      this.applyPose(this.flightPose(f, easeInOutSine(raw)));
      moved = true;
      if (raw >= 1) {
        this.flight = null;
        this.host.onFlyoverDone(f.hole);
      }
    }
    return moved;
  }

  /** Progress 0..1 of the active transition (for blending the sun). */
  get transitionT(): number | null {
    if (!this.anim) return null;
    return easeInOutCubic(clamp((performance.now() - this.anim.t0) / this.anim.dur, 0, 1));
  }
}
