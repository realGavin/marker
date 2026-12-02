/**
 * 3D viewer + static course assets served by the tile worker (architecture §2, §5.1).
 * URL builders, plus `useSceneInfo`, which reads a course's static scene.json.
 */
import type { ViewMode } from "@marker/skin-golf";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { env } from "./env";

/** True when the tile worker origin is configured (no viewer, scenes or hole views without it). */
export const isViewerConfigured = env.tileBase.startsWith("http");

export function sceneUrl(slug: string): string | null {
  if (!isViewerConfigured) return null;
  return `${env.tileBase}/scenes/${encodeURIComponent(slug)}/scene.json`;
}

/**
 * Viewer URL for the in-app WebView. The app always passes `chrome=0` and
 * drives the viewer by messages (see `setViewScript`), drawing its own hole
 * strip and mode buttons.
 */
export function viewerUrl(slug: string, opts: { hole?: number; mode?: ViewMode; chrome?: 0 | 1 } = {}): string | null {
  const scene = sceneUrl(slug);
  if (!scene) return null;
  const params = [
    `scene=${encodeURIComponent(scene)}`,
    `hole=${opts.hole ?? 1}`,
    `mode=${opts.mode ?? "tee_ahead"}`,
    `chrome=${opts.chrome ?? 0}`,
    "embed=0",
  ];
  return `${env.tileBase}/viewer/?${params.join("&")}`;
}

/**
 * JS to inject into the viewer WebView to change view (§5.1 message in:
 * `{type:'setView', hole, mode}` via window.postMessage). The trailing `true;`
 * is required by react-native-webview's injectJavaScript on iOS.
 */
export function setViewScript(hole: number, mode: ViewMode): string {
  const msg = JSON.stringify({ type: "setView", hole, mode });
  return `try { window.postMessage(${msg}, "*"); } catch (e) {} true;`;
}

/** Messages the viewer posts back (§5.1 messages out). */
export type ViewerMessage =
  | { type: "ready"; holes: number[] }
  | { type: "viewChanged"; hole: number; mode: ViewMode }
  | { type: "flyoverDone"; hole: number }
  | { type: "error"; message: string };

const MODES = new Set(["tee_ahead", "tee_left", "tee_right", "flyover", "overview"]);

/** Parses a WebView onMessage payload; tolerant of junk (returns null). */
export function parseViewerMessage(data: string): ViewerMessage | null {
  let m: unknown;
  try {
    m = JSON.parse(data);
  } catch {
    return null;
  }
  if (!m || typeof m !== "object") return null;
  const o = m as Record<string, unknown>;
  switch (o.type) {
    case "ready":
      return {
        type: "ready",
        holes: Array.isArray(o.holes) ? o.holes.filter((h): h is number => typeof h === "number") : [],
      };
    case "viewChanged":
      if (typeof o.hole === "number" && typeof o.mode === "string" && MODES.has(o.mode))
        return { type: "viewChanged", hole: o.hole, mode: o.mode as ViewMode };
      return null;
    case "flyoverDone":
      return typeof o.hole === "number" ? { type: "flyoverDone", hole: o.hole } : null;
    case "error":
      return { type: "error", message: typeof o.message === "string" ? o.message : "error" };
    default:
      return null;
  }
}

/**
 * `hole_views.asset_url` / `course_photos.public_url` may be absolute or a
 * worker-relative path (`views/...`, `/ugc/...`); resolve the latter against
 * the tile base. Null when it can't be resolved.
 */
export function resolveAssetUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (/^https?:\/\//i.test(url)) return url;
  if (!isViewerConfigured) return null;
  return `${env.tileBase}/${url.replace(/^\/+/, "")}`;
}

// ---------------------------------------------------------------- scene availability

/**
 * What the course's 3D scene holds, read from its static `scene.json`
 * (architecture §3), so the app can offer the 3D view even when the
 * database has no hole rows: overview-only scenes (`holes: []`, OSM has no
 * hole lines) still give a full-course overview and, with `tour`, a course
 * flyover. null = no scene for this course (or no tile server configured).
 */
export interface SceneInfo {
  holes: { number: number; par: number | null }[];
  /** True when the scene carries a course-flyover route (overview-only scenes). */
  hasTour: boolean;
}

const sceneSchema = z.object({
  holes: z.array(z.object({ number: z.number(), par: z.number().nullable().optional() })).default([]),
  tour: z.array(z.unknown()).optional(),
});

export function useSceneInfo(slug: string | undefined) {
  return useQuery({
    queryKey: ["scene-info", slug],
    enabled: !!slug && isViewerConfigured,
    staleTime: 6 * 3600_000, // static ETL output on R2
    queryFn: async (): Promise<SceneInfo | null> => {
      try {
        const res = await fetch(sceneUrl(slug!)!);
        if (!res.ok) return null;
        const parsed = sceneSchema.safeParse(await res.json());
        if (!parsed.success) return null;
        return {
          holes: parsed.data.holes.map((h) => ({ number: h.number, par: h.par ?? null })),
          hasTour: (parsed.data.tour?.length ?? 0) > 0,
        };
      } catch {
        return null;
      }
    },
  });
}
