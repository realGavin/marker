import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { chromium, type Browser, type Page } from "playwright";

/**
 * Headless capture of the built viewer (contract §5.1): `capture=1` gives a
 * fixed 1280×800 canvas without chrome and sets `window.__markerReady = true`
 * once terrain, texture and trees are drawn. We load the page once per
 * course, then switch views with the `setView` message (the viewer drops
 * __markerReady while it moves and raises it again when settled); if a view
 * never settles we fall back to a fresh page load with URL params.
 *
 * Chromium runs on SwiftShader (software WebGL), so it works on GPU-less
 * servers. Extra shared libraries can be supplied via CHROME_LD_LIBRARY_PATH
 * (or the ~/.local/chromelibs bundle when present).
 */

export type ViewKind = "tee_ahead" | "tee_left" | "tee_right" | "overview";

const LAUNCH_ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];
const READY_TIMEOUT_MS = Number(process.env.RENDER_READY_TIMEOUT_MS ?? 180_000);

function chromeEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v != null) env[k] = v;
  const extra = process.env.CHROME_LD_LIBRARY_PATH ?? `${homedir()}/.local/chromelibs/root/usr/lib/x86_64-linux-gnu`;
  if (existsSync(extra)) env.LD_LIBRARY_PATH = [extra, env.LD_LIBRARY_PATH].filter(Boolean).join(":");
  return env;
}

export class ViewerCapture {
  private browser: Browser | null = null;
  private page: Page | null = null;
  private loaded = false;

  constructor(
    private readonly viewerUrl: string,
    private readonly sceneUrl: string,
  ) {}

  async open(): Promise<void> {
    this.browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS, env: chromeEnv() });
    this.page = await this.browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    this.page.on("pageerror", (e) => console.warn(`[viewer] ${e.message}`));
    this.page.on("console", (m) => {
      if (m.type() === "error") console.warn(`[viewer] ${m.text()}`);
    });
  }

  private url(hole: number | null, mode: ViewKind): string {
    const q = new URLSearchParams({ scene: this.sceneUrl, mode, capture: "1", chrome: "0" });
    if (hole != null) q.set("hole", String(hole));
    return `${this.viewerUrl}?${q.toString()}`;
  }

  private async waitReady(page: Page): Promise<void> {
    await page.waitForFunction(
      () => {
        const w = window as unknown as { __markerReady?: boolean; __markerError?: string };
        if (w.__markerError) throw new Error(w.__markerError);
        return w.__markerReady === true;
      },
      undefined,
      { timeout: READY_TIMEOUT_MS, polling: 250 },
    );
  }

  private async load(hole: number | null, mode: ViewKind): Promise<void> {
    const page = this.page!;
    await page.goto(this.url(hole, mode), { waitUntil: "load", timeout: 60_000 });
    await this.waitReady(page);
    this.loaded = true;
  }

  /** Capture one view as JPEG bytes. */
  async shot(hole: number | null, mode: ViewKind): Promise<Buffer> {
    const page = this.page;
    if (!page) throw new Error("capture: call open() first");
    if (!this.loaded || hole == null) {
      await this.load(hole, mode);
    } else {
      try {
        await page.evaluate(
          ([h, m]) => {
            (window as unknown as { __markerReady?: boolean }).__markerReady = false;
            window.postMessage({ type: "setView", hole: h, mode: m }, "*");
          },
          [hole, mode] as const,
        );
        await this.waitReady(page);
      } catch (e) {
        console.warn(`capture: setView ${hole}/${mode} did not settle (${(e as Error).message.slice(0, 80)}); reloading`);
        await this.load(hole, mode);
      }
    }
    return page.screenshot({ type: "jpeg", quality: 92, clip: { x: 0, y: 0, width: 1280, height: 800 } });
  }

  async close(): Promise<void> {
    await this.browser?.close();
  }
}
