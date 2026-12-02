import {
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Vector3,
} from "three";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import type { ViewMode } from "./protocol";
import type { SceneHole } from "./scene";

const INK = "#141414";
const GOLD = "#C9A227";
const PAPER = "#FFFFFF";

function labelTexture(text: string, active: boolean): CanvasTexture {
  const s = 128;
  const c = document.createElement("canvas");
  c.width = c.height = s;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = active ? GOLD : INK;
  ctx.fillRect(8, 8, s - 16, s - 16);
  ctx.strokeStyle = active ? INK : PAPER;
  ctx.lineWidth = 4;
  ctx.strokeRect(8, 8, s - 16, s - 16);
  ctx.fillStyle = active ? INK : PAPER;
  ctx.font = `${active ? 500 : 300} 64px "Helvetica Neue", Helvetica, Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, s / 2, s / 2 + 4);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

function dotTexture(): CanvasTexture {
  const s = 64;
  const c = document.createElement("canvas");
  c.width = c.height = s;
  const ctx = c.getContext("2d")!;
  ctx.beginPath();
  ctx.arc(s / 2, s / 2, s / 2 - 6, 0, Math.PI * 2);
  ctx.fillStyle = PAPER;
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = INK;
  ctx.stroke();
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** Tee-view pin marker: a small gold diamond on a hairline stem. */
function pinTexture(): CanvasTexture {
  const w = 64, h = 128;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.fillRect(w / 2 - 1.5, 40, 3, h - 40);
  ctx.beginPath();
  ctx.moveTo(w / 2, 4);
  ctx.lineTo(w - 12, 24);
  ctx.lineTo(w / 2, 44);
  ctx.lineTo(12, 24);
  ctx.closePath();
  ctx.fillStyle = GOLD;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = INK;
  ctx.stroke();
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

interface HoleObjects {
  hole: SceneHole;
  line: Line2;
  lineMat: LineMaterial;
  label: Sprite;
  labelMat: SpriteMaterial;
  texIdle: CanvasTexture;
  texActive: CanvasTexture;
  leader: Line;
  greenDot: Sprite;
  pin: Sprite;
  teeMarkers: Group;
}

export class HoleOverlay {
  readonly group = new Group();
  private items: HoleObjects[] = [];
  private mode: ViewMode = "tee_ahead";
  private current = -1;
  private aspectScale = 1;

  constructor(holes: SceneHole[], groundAt: (x: number, z: number) => number) {
    this.group.name = "holes";
    const dotTex = dotTexture();
    const pinTex = pinTexture();
    const flagMat = new MeshBasicMaterial({ color: new Color(GOLD), side: DoubleSide, fog: true });
    const poleMat = new MeshLambertMaterial({ color: new Color("#f4f4f2") });
    const poleGeo = new CylinderGeometry(0.03, 0.03, 2.4, 6);
    poleGeo.translate(0, 1.2, 0);
    const flagGeo = new BufferGeometry();
    flagGeo.setAttribute("position", new Float32BufferAttribute([0, 2.4, 0, 0.75, 2.2, 0, 0, 1.95, 0], 3));
    flagGeo.computeVertexNormals();
    const markerGeo = new SphereGeometry(0.11, 12, 8);

    for (const hole of holes) {
      // centreline, densified and draped on the ground
      const pts: number[] = [];
      for (let i = 0; i < hole.path.length - 1; i++) {
        const [ax, az] = hole.path[i]!, [bx, bz] = hole.path[i + 1]!;
        const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 4));
        for (let k = 0; k < n; k++) {
          const x = ax + ((bx - ax) * k) / n, z = az + ((bz - az) * k) / n;
          pts.push(x, groundAt(x, z) + 1.2, z);
        }
      }
      const last = hole.path[hole.path.length - 1]!;
      pts.push(last[0], groundAt(last[0], last[1]) + 1.2, last[1]);
      const lg = new LineGeometry();
      lg.setPositions(pts);
      const lineMat = new LineMaterial({ color: 0xffffff, linewidth: 2, worldUnits: false, transparent: true, opacity: 0.9, depthWrite: false });
      const line = new Line2(lg, lineMat);
      line.computeLineDistances();
      line.renderOrder = 5;

      const tee = new Vector3(hole.tee[0], groundAt(hole.tee[0], hole.tee[2]), hole.tee[2]);
      const green = new Vector3(hole.green[0], groundAt(hole.green[0], hole.green[2]), hole.green[2]);

      const texIdle = labelTexture(String(hole.number), false);
      const texActive = labelTexture(String(hole.number), true);
      const labelMat = new SpriteMaterial({ map: texIdle, depthTest: false, depthWrite: false, sizeAttenuation: false, transparent: true });
      const label = new Sprite(labelMat);
      label.center.set(0.5, 0);
      label.position.copy(tee).add(new Vector3(0, 26, 0));
      label.renderOrder = 20;

      const leaderGeo = new BufferGeometry().setFromPoints([tee.clone().add(new Vector3(0, 1, 0)), label.position.clone()]);
      const leader = new Line(leaderGeo, new LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false }));
      leader.renderOrder = 6;

      const greenDot = new Sprite(new SpriteMaterial({ map: dotTex, depthTest: false, depthWrite: false, sizeAttenuation: false, transparent: true }));
      greenDot.position.copy(green).add(new Vector3(0, 1.5, 0));
      greenDot.renderOrder = 19;

      const pin = new Sprite(new SpriteMaterial({ map: pinTex, depthTest: false, depthWrite: false, sizeAttenuation: false, transparent: true, opacity: 0.92 }));
      pin.center.set(0.5, 0);
      pin.position.copy(green).add(new Vector3(0, 3, 0));
      pin.renderOrder = 21;

      // flagstick on every green (real scale)
      const pole = new Mesh(poleGeo, poleMat);
      pole.position.copy(green);
      pole.castShadow = true;
      const flag = new Mesh(flagGeo, flagMat);
      flag.position.copy(green);
      this.group.add(pole, flag);

      // tee markers just ahead of the back tee, either side of the line of play
      const teeMarkers = new Group();
      const p1 = hole.path[1]!;
      const dir = new Vector3(p1[0] - tee.x, 0, p1[1] - tee.z).normalize();
      const side = new Vector3(-dir.z, 0, dir.x);
      const tColor = hole.tees[0]?.color ?? "#f2f2ee";
      const tMat = new MeshLambertMaterial({ color: new Color(tColor) });
      for (const s of [-1, 1]) {
        const m = new Mesh(markerGeo, tMat);
        const p = tee.clone().addScaledVector(dir, 8).addScaledVector(side, s * 3.2);
        p.y = groundAt(p.x, p.z) + 0.1;
        m.position.copy(p);
        teeMarkers.add(m);
      }

      this.group.add(line, label, leader, greenDot, pin, teeMarkers);
      this.items.push({ hole, line, lineMat, label, labelMat, texIdle, texActive, leader, greenDot, pin, teeMarkers });
    }
  }

  private viewH = 800;
  private fov = 42;

  setResolution(w: number, h: number) {
    for (const it of this.items) it.lineMat.resolution.set(w, h);
    this.viewH = h;
    this.rescale();
  }

  /** Sprite sizes are fractions of the viewport height × fov; keep labels ~constant in CSS px. */
  setFov(fov: number) {
    if (Math.abs(fov - this.fov) < 0.01) return;
    this.fov = fov;
    this.rescale();
  }

  private rescale() {
    const fovK = Math.tan((this.fov * Math.PI) / 360) / Math.tan((42 * Math.PI) / 360);
    this.aspectScale = Math.min(2.2, Math.max(0.6, (800 / this.viewH) * fovK));
    this.apply();
  }

  setState(mode: ViewMode, hole: number) {
    this.mode = mode;
    this.current = hole;
    this.apply();
  }

  private apply() {
    const tee = this.mode === "tee_ahead" || this.mode === "tee_left" || this.mode === "tee_right";
    const over = this.mode === "overview";
    const s = this.aspectScale;
    for (const it of this.items) {
      const cur = it.hole.number === this.current;
      it.line.visible = over || cur;
      it.lineMat.color.set(over && cur ? GOLD : "#ffffff");
      it.lineMat.linewidth = over ? (cur ? 3.5 : 2) : tee ? 1.25 : 2;
      it.lineMat.opacity = over ? 0.92 : tee ? 0.22 : 0.55;
      it.lineMat.dashed = tee;
      it.lineMat.dashSize = 6;
      it.lineMat.gapSize = 6;
      it.label.visible = over;
      it.labelMat.map = cur ? it.texActive : it.texIdle;
      it.labelMat.needsUpdate = true;
      it.label.scale.set(0.034 * s, 0.034 * s, 1);
      it.leader.visible = over;
      it.greenDot.visible = over;
      it.greenDot.scale.set(0.012 * s, 0.012 * s, 1);
      it.pin.visible = !over && cur;
      it.pin.scale.set(0.016 * s, 0.032 * s, 1);
      it.teeMarkers.visible = cur && tee;
    }
  }
}
