/**
 * img2img providers. Each takes the raw viewer capture (JPEG) plus a prompt
 * and returns the rendered JPEG and the model id to record in hole_views.
 *
 *   local     (default) our own SDXL+ControlNet server on the local GPU
 *             (tooling/gpu/, not ours): GET /health → {ok, model};
 *             POST /img2img {image_b64, prompt, negative_prompt?, seed,
 *             strength, control_scale, steps} → {image_b64, model, seconds}.
 *             Base URL: LOCAL_RENDER_URL (default http://localhost:7860).
 *   replicate paid: REPLICATE_API_TOKEN + REPLICATE_MODEL ("owner/name" or
 *             "owner/name:version"); REPLICATE_EXTRA_INPUT (JSON) is merged
 *             into the input for model-specific knobs.
 *   none      pass-through copy of the capture (pipeline testing only).
 */

export interface RenderRequest {
  image: Buffer;
  prompt: string;
  negativePrompt?: string;
  seed: number;
  strength: number;
  controlScale: number;
  steps: number;
}

export interface Provider {
  name: "local" | "replicate" | "none";
  /** Called once before any image is processed; throws with a clear message when unusable. */
  check(): Promise<string>;
  render(req: RenderRequest): Promise<{ image: Buffer; model: string | null; seconds: number }>;
}

export const DEFAULTS = { strength: 0.68, controlScale: 0.45, steps: 30, maxStrength: 0.72 };
/**
 * Overviews see whole neighbourhoods, roads and hillsides from high up. At the tee-view settings
 * SDXL repainted Talega's housing as bare dirt and invented a giant green (2026-12-01), so overviews
 * keep more of the capture: lower strength, tighter edge guide.
 */
export const OVERVIEW_DEFAULTS = { strength: 0.45, controlScale: 0.7 };

export function noneProvider(): Provider {
  return {
    name: "none",
    async check() {
      return "capture-passthrough";
    },
    async render(req) {
      return { image: req.image, model: "capture-passthrough", seconds: 0 };
    },
  };
}

export function localProvider(): Provider {
  const base = (process.env.LOCAL_RENDER_URL ?? "http://localhost:7860").replace(/\/$/, "");
  return {
    name: "local",
    async check() {
      let body: { ok?: boolean; model?: string };
      try {
        const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(10_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        body = (await res.json()) as { ok?: boolean; model?: string };
      } catch (e) {
        throw new Error(
          `local render server not reachable at ${base}/health (${e instanceof Error ? e.message : e}). ` +
            "Start tooling/gpu's server, set LOCAL_RENDER_URL, or use --provider none.",
        );
      }
      if (!body.ok) throw new Error(`local render server at ${base} reports not ok: ${JSON.stringify(body)}`);
      return body.model ?? "local";
    },
    async render(req) {
      const res = await fetch(`${base}/img2img`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          image_b64: req.image.toString("base64"),
          prompt: req.prompt,
          ...(req.negativePrompt ? { negative_prompt: req.negativePrompt } : {}),
          seed: req.seed,
          strength: req.strength,
          control_scale: req.controlScale,
          steps: req.steps,
        }),
        signal: AbortSignal.timeout(300_000),
      });
      if (!res.ok) throw new Error(`local img2img HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const out = (await res.json()) as { image_b64?: string; model?: string; seconds?: number };
      if (!out.image_b64) throw new Error("local img2img: response has no image_b64");
      return { image: Buffer.from(out.image_b64, "base64"), model: out.model ?? null, seconds: out.seconds ?? 0 };
    },
  };
}

export function replicateProvider(): Provider {
  const token = process.env.REPLICATE_API_TOKEN;
  const model = process.env.REPLICATE_MODEL;
  const headers = () => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "wait=60" });
  return {
    name: "replicate",
    async check() {
      if (!token) throw new Error("REPLICATE_API_TOKEN is not set");
      if (!model) throw new Error('REPLICATE_MODEL is not set (e.g. "owner/name:version")');
      return model;
    },
    async render(req) {
      const t0 = Date.now();
      const extra = process.env.REPLICATE_EXTRA_INPUT ? (JSON.parse(process.env.REPLICATE_EXTRA_INPUT) as Record<string, unknown>) : {};
      const input = {
        image: `data:image/jpeg;base64,${req.image.toString("base64")}`,
        prompt: req.prompt,
        ...(req.negativePrompt ? { negative_prompt: req.negativePrompt } : {}),
        seed: req.seed,
        prompt_strength: req.strength,
        num_inference_steps: req.steps,
        controlnet_conditioning_scale: req.controlScale,
        ...extra,
      };
      const [name, version] = model!.split(":");
      const url = version ? "https://api.replicate.com/v1/predictions" : `https://api.replicate.com/v1/models/${name}/predictions`;
      let res = await fetch(url, { method: "POST", headers: headers(), body: JSON.stringify(version ? { version, input } : { input }) });
      if (!res.ok) throw new Error(`replicate HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
      let pred = (await res.json()) as { status: string; output?: string | string[]; error?: string; urls?: { get: string } };
      while (pred.status === "starting" || pred.status === "processing") {
        await new Promise((r) => setTimeout(r, 2_000));
        res = await fetch(pred.urls!.get, { headers: headers() });
        pred = (await res.json()) as typeof pred;
      }
      if (pred.status !== "succeeded" || !pred.output) throw new Error(`replicate: ${pred.status} ${pred.error ?? ""}`);
      const outUrl = Array.isArray(pred.output) ? pred.output[0]! : pred.output;
      const img = Buffer.from(await (await fetch(outUrl)).arrayBuffer());
      return { image: img, model: model!, seconds: (Date.now() - t0) / 1000 };
    },
  };
}
