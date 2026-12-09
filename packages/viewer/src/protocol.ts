/** Host message protocol (docs/v2/architecture.md §5.1). */

export const MODES = ["tee_ahead", "tee_left", "tee_right", "flyover", "overview"] as const;
export type ViewMode = (typeof MODES)[number];

export const isMode = (v: unknown): v is ViewMode => typeof v === "string" && (MODES as readonly string[]).includes(v);

export type OutMessage =
  | { type: "ready"; holes: number[] }
  | { type: "viewChanged"; hole: number; mode: ViewMode }
  | { type: "flyoverDone"; hole: number }
  | { type: "error"; message: string };

export interface SetViewMessage {
  type: "setView";
  hole?: number;
  mode?: ViewMode;
}

interface RNWindow {
  ReactNativeWebView?: { postMessage(data: string): void };
}

export function post(msg: OutMessage): void {
  const rn = (window as unknown as RNWindow).ReactNativeWebView;
  if (rn) {
    rn.postMessage(JSON.stringify(msg));
    return;
  }
  if (window.parent && window.parent !== window) window.parent.postMessage(msg, "*");
}

/** Accepts objects or JSON strings, from window or document (react-native-webview on Android). */
export function onSetView(cb: (m: SetViewMessage) => void): void {
  const handler = (ev: Event) => {
    let data: unknown = (ev as MessageEvent).data;
    if (typeof data === "string") {
      try {
        data = JSON.parse(data);
      } catch {
        return;
      }
    }
    if (typeof data !== "object" || data === null) return;
    const d = data as Record<string, unknown>;
    if (d.type !== "setView") return;
    const hole = typeof d.hole === "number" && Number.isFinite(d.hole) ? d.hole : undefined;
    const mode = isMode(d.mode) ? d.mode : undefined;
    cb({ type: "setView", hole, mode });
  };
  window.addEventListener("message", handler);
  document.addEventListener("message", handler);
}
