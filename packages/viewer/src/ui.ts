import type { ViewMode } from "./protocol";
import type { SceneHole } from "./scene";

/** "Machined Light": paper-white surfaces, black controls, hairlines, sharp corners, one gold signal. */
export const CSS = `
:root{--ink:#141414;--paper:#fff;--bg:#F5F5F3;--mute:#85858A;--hair:#DADAD6;--gold:#C9A227;
  --font:-apple-system,BlinkMacSystemFont,"Helvetica Neue",Helvetica,Arial,sans-serif}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:100%;height:100%;overflow:hidden;background:#d3dde4;font-family:var(--font);color:var(--ink);
  -webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none}
canvas{display:block;touch-action:none;outline:none}
.mk-top{position:absolute;left:12px;top:12px;max-width:calc(100% - 24px);background:var(--paper);
  border:1px solid var(--hair);padding:10px 14px 9px}
.mk-course{font-size:10px;letter-spacing:1.5px;text-transform:uppercase;color:var(--mute);white-space:nowrap;
  overflow:hidden;text-overflow:ellipsis}
.mk-facts{margin-top:4px;font-size:13px;font-weight:500;letter-spacing:1.1px;text-transform:uppercase;white-space:nowrap;
  overflow:hidden;text-overflow:ellipsis}
.mk-facts b{font-weight:500;color:var(--ink)}
.mk-facts .sep{color:var(--hair);margin:0 7px}
.mk-facts .der{color:var(--mute)}
.mk-bottom{position:absolute;left:0;right:0;bottom:12px;display:flex;flex-direction:column;align-items:center;gap:8px;
  padding:0 12px;pointer-events:none}
.mk-row{display:flex;pointer-events:auto;max-width:100%;overflow-x:auto;scrollbar-width:none;background:var(--paper);
  border:1px solid var(--ink)}
.mk-row::-webkit-scrollbar{display:none}
.mk-btn{flex:0 0 auto;appearance:none;border:0;border-right:1px solid var(--hair);background:var(--paper);color:var(--ink);
  font:500 11px/1 var(--font);letter-spacing:1.3px;text-transform:uppercase;padding:11px 14px;cursor:pointer;border-radius:0}
.mk-btn:last-child{border-right:0}
.mk-btn:hover{background:var(--bg)}
.mk-btn[aria-pressed=true]{background:var(--ink);color:var(--paper)}
.mk-hole{flex:0 0 auto;width:36px;height:36px;appearance:none;border:0;border-right:1px solid var(--hair);background:var(--paper);
  color:var(--ink);font:300 15px/36px var(--font);cursor:pointer;position:relative;border-radius:0;font-variant-numeric:tabular-nums}
.mk-hole:last-child{border-right:0}
.mk-hole:hover{background:var(--bg)}
.mk-hole[aria-pressed=true]{background:var(--ink);color:var(--paper);font-weight:500}
.mk-hole[aria-pressed=true]::after{content:"";position:absolute;left:0;right:0;bottom:0;height:3px;background:var(--gold)}
.mk-attr{position:absolute;right:6px;bottom:2px;font-size:9px;letter-spacing:.3px;color:rgba(20,20,20,.6);
  background:rgba(255,255,255,.55);padding:1px 4px;pointer-events:auto}
.mk-attr a{color:inherit;text-decoration:none}
.mk-chrome .mk-attr{bottom:auto;top:12px;right:12px}
.mk-brand{position:absolute;right:12px;top:12px;font-size:10px;letter-spacing:2px;text-transform:uppercase;background:var(--ink);
  color:var(--paper);padding:7px 10px;text-decoration:none}
.mk-brand i{font-style:normal;color:var(--gold)}
.mk-embed .mk-attr{top:auto;bottom:2px;right:6px}
.mk-load{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none}
.mk-load span{background:var(--paper);border:1px solid var(--hair);font-size:10px;letter-spacing:2px;text-transform:uppercase;
  padding:10px 14px;color:var(--mute)}
.mk-load span::before{content:"";display:inline-block;width:6px;height:6px;background:var(--gold);margin-right:10px;
  vertical-align:1px;animation:mkp 1s ease-in-out infinite alternate}
@keyframes mkp{from{opacity:.25}to{opacity:1}}
.mk-err{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:var(--bg);padding:24px}
.mk-err div{background:var(--paper);border:1px solid var(--hair);border-top:3px solid var(--gold);padding:20px 22px;max-width:360px}
.mk-err h1{font-size:14px;font-weight:500;letter-spacing:1.2px;text-transform:uppercase}
.mk-err p{margin-top:8px;font-size:13px;line-height:1.45;color:var(--mute);word-break:break-word}
.mk-short{display:none}
.mk-modes-2 .mk-btn{padding:11px 18px}
@media (max-width:560px){.mk-modes{width:100%}.mk-btn{flex:1 1 0;padding:11px 4px;letter-spacing:1px}
  .mk-long{display:none}.mk-short{display:inline}
  .mk-facts{font-size:12px;white-space:normal;line-height:1.5}
  .mk-chrome .mk-attr{top:auto;bottom:2px;right:4px}}
`;

const MODE_LABELS: [ViewMode, string][] = [
  ["tee_ahead", "Tee view"],
  ["tee_left", "Look left"],
  ["tee_right", "Look right"],
  ["flyover", "Flyover"],
  ["overview", "Overview"],
];

const SHORT: Record<ViewMode, string> = { tee_ahead: "Tee", tee_left: "Left", tee_right: "Right", flyover: "Fly", overview: "Course" };

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** "Tee 46 ft above green" etc. — elevation change is derived from the DEM. */
export function elevText(ft: number | null): string | null {
  if (ft === null) return null;
  const a = Math.round(Math.abs(ft));
  if (a < 3) return "Level tee to green";
  return `Tee ${a} ft ${ft > 0 ? "above" : "below"} green`;
}

export function factsParts(h: SceneHole): { text: string; derived: boolean }[] {
  const parts: { text: string; derived: boolean }[] = [{ text: `Hole ${h.number}`, derived: false }];
  if (h.par !== null) parts.push({ text: `Par ${h.par}`, derived: false });
  if (h.lengthYds !== null) {
    const est = h.lengthSource === "geometry";
    parts.push({ text: `${est ? "≈" : ""}${h.lengthYds} yds`, derived: est });
  }
  const e = elevText(h.elevChangeFt);
  if (e) parts.push({ text: e, derived: true });
  return parts;
}

export class Chrome {
  private facts: HTMLElement;
  private holeBtns = new Map<number, HTMLButtonElement>();
  private modeBtns = new Map<ViewMode, HTMLButtonElement>();
  private overviewOnly = false;
  private modeLabel: HTMLElement | null = null;

  constructor(
    root: HTMLElement,
    courseName: string,
    holes: SceneHole[],
    opts: { showHoleStrip: boolean; embed: boolean; overviewOnly?: { elevFt: [number, number] | null } },
    onPick: (hole: number | undefined, mode: ViewMode | undefined) => void,
  ) {
    root.classList.add("mk-chrome");
    if (opts.embed) root.classList.add("mk-embed");
    const top = el("div", "mk-top");
    top.append(el("div", "mk-course", courseName));
    this.facts = el("div", "mk-facts");
    top.append(this.facts);
    root.append(top);
    if (opts.overviewOnly) {
      // Holes not mapped yet: no tee/flyover modes or hole strip, just the course in 3D.
      const parts: { text: string; derived: boolean }[] = [{ text: "Course overview", derived: false }];
      const e = opts.overviewOnly.elevFt;
      if (e) parts.push({ text: `Elevation ${e[0]}–${e[1]} ft`, derived: true }, { text: `${e[1] - e[0]} ft of relief`, derived: true });
      parts.forEach((p, i) => {
        if (i) this.facts.append(el("span", "sep", "/"));
        const s = el("span", p.derived ? "der" : "", p.text);
        if (p.derived) s.title = "Derived from open data";
        if (i === 0) this.modeLabel = s;
        this.facts.append(s);
      });
      this.overviewOnly = true;
      // Overview + a flyover tour of the whole course (no hole data, so no tee views or hole strip).
      const bottom = el("div", "mk-bottom");
      const modes = el("div", "mk-row mk-modes mk-modes-2");
      modes.setAttribute("role", "toolbar");
      for (const [m, label] of [["overview", "Overview"], ["flyover", "Course flyover"]] as [ViewMode, string][]) {
        const b = el("button", "mk-btn", label);
        b.type = "button";
        b.setAttribute("aria-pressed", "false");
        b.addEventListener("click", () => onPick(undefined, m));
        modes.append(b);
        this.modeBtns.set(m, b);
      }
      bottom.append(modes);
      root.append(bottom);
      if (opts.embed) this.brand(root);
      return;
    }

    const bottom = el("div", "mk-bottom");
    const modes = el("div", "mk-row mk-modes");
    modes.setAttribute("role", "toolbar");
    for (const [m, label] of MODE_LABELS) {
      const b = el("button", "mk-btn");
      b.append(el("span", "mk-long", label), el("span", "mk-short", SHORT[m]));
      b.setAttribute("aria-label", label);
      b.type = "button";
      b.setAttribute("aria-pressed", "false");
      b.addEventListener("click", () => onPick(undefined, m));
      modes.append(b);
      this.modeBtns.set(m, b);
    }
    bottom.append(modes);
    if (opts.showHoleStrip && holes.length > 1) {
      const strip = el("div", "mk-row");
      strip.setAttribute("role", "toolbar");
      strip.setAttribute("aria-label", "Holes");
      for (const h of holes) {
        const b = el("button", "mk-hole", String(h.number));
        b.type = "button";
        b.setAttribute("aria-label", `Hole ${h.number}`);
        b.setAttribute("aria-pressed", "false");
        b.addEventListener("click", () => onPick(h.number, undefined));
        strip.append(b);
        this.holeBtns.set(h.number, b);
      }
      bottom.append(strip);
    }
    root.append(bottom);
    if (opts.embed) this.brand(root);
  }

  private brand(root: HTMLElement) {
    const brand = el("a", "mk-brand");
    brand.href = "https://markergolf.app";
    brand.target = "_blank";
    brand.rel = "noopener";
    brand.innerHTML = "Marker <i>Golf</i>";
    root.append(brand);
  }

  update(h: SceneHole, mode: ViewMode) {
    if (this.overviewOnly) {
      for (const [m, b] of this.modeBtns) b.setAttribute("aria-pressed", String(m === mode));
      if (this.modeLabel) this.modeLabel.textContent = mode === "flyover" ? "Course flyover" : "Course overview";
      return;
    }
    this.facts.replaceChildren();
    factsParts(h).forEach((p, i) => {
      if (i) this.facts.append(el("span", "sep", "/"));
      const s = el("span", p.derived ? "der" : "", p.text);
      if (p.derived) s.title = "Derived from open data";
      this.facts.append(s);
    });
    for (const [n, b] of this.holeBtns) b.setAttribute("aria-pressed", String(n === h.number));
    for (const [m, b] of this.modeBtns) b.setAttribute("aria-pressed", String(m === mode));
    this.holeBtns.get(h.number)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}

export function attribution(root: HTMLElement, elevation: "usgs-3dep" | "aws-terrarium" = "aws-terrarium") {
  const a = el("div", "mk-attr");
  a.innerHTML =
    '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · USDA NAIP · ' +
    (elevation === "usgs-3dep" ? "USGS 3DEP" : "AWS Terrain Tiles");
  root.append(a);
}

export function showLoading(root: HTMLElement): () => void {
  const d = el("div", "mk-load");
  d.append(el("span", "", "Loading course"));
  root.append(d);
  return () => d.remove();
}

export function showError(root: HTMLElement, message: string) {
  root.querySelector(".mk-load")?.remove();
  const d = el("div", "mk-err");
  const box = el("div", "");
  box.append(el("h1", "", "Course model unavailable"), el("p", "", message));
  d.append(box);
  root.append(d);
}
