import {
  BackSide,
  Color,
  DirectionalLight,
  FogExp2,
  HemisphereLight,
  Mesh,
  PMREMGenerator,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
  type Texture,
  type WebGLRenderer,
} from "three";

/**
 * Atmosphere: a gradient sky with sun glow and soft procedural clouds whose horizon colour is
 * exactly the fog colour (seamless haze), a hemisphere + sun light pair tuned so the aerial
 * photo keeps its own brightness on flat ground, and a soft shadow-casting sun.
 */

const HORIZON = new Color("#d3dde4");
const ZENITH = new Color("#4f86c6");
const SUN = new Color("#fff1d6");

const vert = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * p;
}`;

const frag = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSun;
uniform vec3 uSunDir;
uniform float uLinearOut;
varying vec3 vDir;

float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), u.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { s += a * vn(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return s;
}

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  float t = pow(clamp(h, 0.0, 1.0), 0.42);
  vec3 col = mix(uHorizon, uZenith, t);
  float sd = max(dot(d, uSunDir), 0.0);
  // warm forward-scatter glow + disc
  col += uSun * (pow(sd, 5.0) * 0.12 + pow(sd, 48.0) * 0.28) * smoothstep(-0.05, 0.1, h);
  col = mix(col, vec3(1.0, 0.99, 0.95), smoothstep(0.99965, 0.9999, sd));
  // clouds on a virtual plane
  if (h > 0.0) {
    vec2 uv = d.xz / (h + 0.06) * 1.25;
    float c = fbm(uv + vec2(3.1, 7.4));
    float cov = smoothstep(0.5, 0.74, c);
    float fadeH = smoothstep(0.015, 0.22, h);
    vec3 shade = mix(vec3(0.80, 0.83, 0.88), vec3(1.0, 0.995, 0.98), smoothstep(0.52, 0.85, fbm(uv * 1.7 + 4.0)));
    shade += uSun * pow(sd, 3.0) * 0.12;
    col = mix(col, shade, cov * fadeH * 0.88);
  }
  // below the horizon: pure haze, identical to the fog colour
  col = mix(uHorizon, col, smoothstep(-0.02, 0.012, h));
  if (uLinearOut > 0.5) col = pow(col, vec3(2.2));
  gl_FragColor = vec4(col, 1.0);
}`;

function srgbVec(c: Color): Vector3 {
  const o = { r: 0, g: 0, b: 0 };
  c.getRGB(o, SRGBColorSpace);
  return new Vector3(o.r, o.g, o.b);
}

export class Atmosphere {
  readonly sky: Mesh;
  readonly fog: FogExp2;
  readonly hemi: HemisphereLight;
  readonly sun: DirectionalLight;
  readonly sunDir = new Vector3(0.4, 0.6, 0.5).normalize();
  private readonly mat: ShaderMaterial;

  constructor(shadowSize: number) {
    this.mat = new ShaderMaterial({
      uniforms: {
        uZenith: { value: srgbVec(ZENITH) },
        uHorizon: { value: srgbVec(HORIZON) },
        uSun: { value: srgbVec(SUN) },
        uSunDir: { value: this.sunDir.clone() },
        uLinearOut: { value: 0 },
      },
      vertexShader: vert,
      fragmentShader: frag,
      side: BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
    });
    this.sky = new Mesh(new SphereGeometry(100, 32, 16), this.mat);
    this.sky.renderOrder = -1000;
    this.sky.frustumCulled = false;
    this.sky.name = "sky";

    this.fog = new FogExp2(HORIZON.clone(), 0.0004);

    this.hemi = new HemisphereLight(new Color("#e8eef5"), new Color("#5d5a44"), Math.PI * 0.6);
    this.sun = new DirectionalLight(SUN.clone(), Math.PI * 0.62);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(shadowSize, shadowSize);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    this.sun.shadow.radius = 3;
    this.sun.shadow.camera.near = 50;
    this.sun.shadow.camera.far = 6000;
  }

  addTo(scene: Scene) {
    scene.add(this.sky, this.hemi, this.sun, this.sun.target);
    scene.fog = this.fog;
  }

  setSunDir(dir: Vector3) {
    this.sunDir.copy(dir).normalize();
    (this.mat.uniforms.uSunDir!.value as Vector3).copy(this.sunDir);
  }

  /** Fit the sun's orthographic shadow camera around a ground circle. */
  fitShadow(center: Vector3, radius: number) {
    const cam = this.sun.shadow.camera;
    cam.left = -radius;
    cam.right = radius;
    cam.top = radius;
    cam.bottom = -radius;
    cam.updateProjectionMatrix();
    this.sun.target.position.copy(center);
    this.sun.position.copy(center).addScaledVector(this.sunDir, 2500);
    this.sun.target.updateMatrixWorld();
    this.sun.updateMatrixWorld();
  }

  follow(cameraPos: Vector3) {
    this.sky.position.copy(cameraPos);
  }

  /** Pre-filtered sky environment for reflective water. */
  makeEnvironment(renderer: WebGLRenderer): Texture {
    const s = new Scene();
    const m = new Mesh(new SphereGeometry(50, 32, 16), this.mat);
    s.add(m);
    this.mat.uniforms.uLinearOut!.value = 1;
    const pm = new PMREMGenerator(renderer);
    const rt = pm.fromScene(s, 0.02, 0.1, 200);
    this.mat.uniforms.uLinearOut!.value = 0;
    pm.dispose();
    m.geometry.dispose();
    return rt.texture;
  }
}
