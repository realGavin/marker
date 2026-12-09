import { copyFile, mkdir, readFile, writeFile, access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { z } from "zod";
import { startStaticServer } from "./server.js";
import { ViewerCapture, type ViewKind } from "./capture.js";
import { DEFAULTS, OVERVIEW_DEFAULTS, localProvider, noneProvider, replicateProvider, type Provider } from "./providers.js";
import { overviewPrompt, seedFor, teePrompt, type CourseFacts, type HoleFacts, type SceneJson } from "./prompt.js";

/**
 * `pnpm --filter @marker/render render --slug <slug> [--provider local|none|replicate]
 *    [--max-images N] [--holes 1,2,3] [--kinds tee_ahead,overview] [--strength 0.68]
 *    [--control-scale 0.45] [--steps 30] [--viewer-dir DIR]`
 *
 * 1. serves the built viewer (packages/viewer/dist) and tooling/etl/data/scenes
 *    from a local static server;
 * 2. captures every hole's tee_ahead / tee_left / tee_right and the course
 *    overview in headless Chromium (capture=1, contract §5.1);
 * 3. runs the provider (default `local` = our GPU img2img server) with a
 *    prompt naming the hole's real features and a fixed per-view seed;
 * 4. writes tooling/etl/data/views/{slug}/{hole}-{kind}.jpg, overview.jpg,
 *    the raw captures under capture/, and rows.json — `hole_views` rows
 *    (source ai_render; hole null exactly when kind = overview) that
 *    `etl load-v2` inserts after pushing the images to R2 views/{slug}/.
 *
 * Budget: --max-images (default 100) caps provider calls per run and is
 * applied to the plan BEFORE the first call; anything beyond it is skipped
 * and reported.
 */

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const ETL_DATA = ROOT + "tooling/etl/data/";
const KINDS: ViewKind[] = ["tee_ahead", "tee_left", "tee_right"];

const argSchema = z.object({
  slug: z.string().min(1),
  provider: z.enum(["local", "none", "replicate"]).default("local"),
  maxImages: z.coerce.number().int().min(0).default(100),
  holes: z.array(z.number().int()).optional(),
  kinds: z.array(z.enum(["tee_ahead", "tee_left", "tee_right", "overview"])).optional(),
  // unset → per-kind defaults (DEFAULTS for tee views, OVERVIEW_DEFAULTS for the overview)
  strength: z.coerce.number().min(0.05).max(DEFAULTS.maxStrength).optional(),
  controlScale: z.coerce.number().min(0).max(2).optional(),
  steps: z.coerce.number().int().min(1).max(150).default(DEFAULTS.steps),
  negative: z.string().optional(),
  viewerDir: z.string().default(ROOT + "packages/viewer/dist"),
});

function parse(argv: string[]) {
  const raw: Record<string, unknown> = {};
  for (let i = 0; i < argv.length; i++) {
    const m = argv[i]!.match(/^--([a-z-]+)(?:=(.*))?$/);
    if (!m) continue;
    const key = m[1]!.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    const val = m[2] ?? (argv[i + 1] && !argv[i + 1]!.startsWith("--") ? argv[++i] : "true");
    raw[key] = val;
  }
  if (typeof raw.holes === "string") raw.holes = raw.holes.split(",").map(Number);
  if (typeof raw.kinds === "string") raw.kinds = raw.kinds.split(",");
  return argSchema.parse(raw);
}

const exists = (p: string) => access(p).then(() => true, () => false);

interface PlaceLite {
  slug: string;
  attrs: { dna?: { style?: string; treeCoverPct?: number } };
}

async function courseFacts(slug: string): Promise<{ course: CourseFacts; holes: Map<number, HoleFacts> }> {
  let style: string | null = null, treeCoverPct: number | null = null;
  if (await exists(ETL_DATA + "places.json")) {
    const rows = JSON.parse(await readFile(ETL_DATA + "places.json", "utf8")) as PlaceLite[];
    const dna = rows.find((r) => r.slug === slug)?.attrs.dna;
    style = dna?.style ?? null;
    treeCoverPct = dna?.treeCoverPct ?? null;
  }
  const holes = new Map<number, HoleFacts>();
  let leafType: CourseFacts["leafType"] = null;
  const hfPath = `${ETL_DATA}holes/${slug}.json`;
  if (await exists(hfPath)) {
    const hf = JSON.parse(await readFile(hfPath, "utf8")) as { leafType?: CourseFacts["leafType"]; holes: HoleFacts[] };
    leafType = hf.leafType ?? null;
    for (const h of hf.holes) holes.set(h.number, h);
  }
  if (!style) console.warn(`render: no attrs.dna for ${slug} — run \`etl dna\` first for better prompts (tee views assume parkland; the overview names no style)`);
  return { course: { style, treeCoverPct, leafType }, holes };
}

function makeProvider(name: "local" | "none" | "replicate"): Provider {
  return name === "local" ? localProvider() : name === "replicate" ? replicateProvider() : noneProvider();
}

async function main(): Promise<void> {
  const args = parse(process.argv.slice(2));
  const sceneDir = `${ETL_DATA}scenes/${args.slug}/`;
  if (!(await exists(sceneDir + "scene.json"))) throw new Error(`no scene for ${args.slug} — run \`etl scene --slug ${args.slug}\` first`);
  if (!(await exists(args.viewerDir + "/index.html"))) {
    throw new Error(`viewer not built: ${args.viewerDir}/index.html missing — run \`pnpm --filter @marker/viewer build\``);
  }
  const scene = JSON.parse(await readFile(sceneDir + "scene.json", "utf8")) as SceneJson;
  const facts = await courseFacts(args.slug);

  // ---- plan + budget (before any provider call)
  type Job = { hole: number | null; kind: ViewKind };
  let jobs: Job[] = [];
  for (const h of scene.holes) {
    if (args.holes && !args.holes.includes(h.number)) continue;
    for (const kind of KINDS) if (!args.kinds || args.kinds.includes(kind)) jobs.push({ hole: h.number, kind });
  }
  if (!args.kinds || args.kinds.includes("overview")) jobs.push({ hole: null, kind: "overview" });
  if (jobs.length > args.maxImages) {
    console.warn(`render: plan has ${jobs.length} images but --max-images is ${args.maxImages}; only the first ${args.maxImages} will be rendered`);
    jobs = jobs.slice(0, args.maxImages);
  }
  if (!jobs.length) {
    console.log("render: nothing to do");
    return;
  }

  const provider = makeProvider(args.provider);
  const providerModel = await provider.check();
  console.log(`render ${args.slug}: ${jobs.length} images via ${provider.name} (${providerModel}), strength ${args.strength ?? `${DEFAULTS.strength} (overview ${OVERVIEW_DEFAULTS.strength})`}, control ${args.controlScale ?? `${DEFAULTS.controlScale} (overview ${OVERVIEW_DEFAULTS.controlScale})`}, steps ${args.steps}`);

  const outDir = `${ETL_DATA}views/${args.slug}/`;
  await mkdir(outDir + "capture/", { recursive: true });
  const { server, origin } = await startStaticServer([
    ["/viewer/", args.viewerDir],
    ["/scenes/", ETL_DATA + "scenes"],
  ]);
  const cap = new ViewerCapture(`${origin}/viewer/`, `${origin}/scenes/${args.slug}/scene.json`);
  const rows: { hole: number | null; kind: ViewKind; source: "ai_render"; file: string; assetPath: string; model: string | null; prompt: string; seed: number }[] = [];
  let done = 0, failed = 0;
  try {
    await cap.open();
    for (const job of jobs) {
      const file = job.kind === "overview" ? "overview.jpg" : `${job.hole}-${job.kind}.jpg`;
      try {
        const t0 = Date.now();
        const shot = await cap.shot(job.hole, job.kind);
        await writeFile(outDir + "capture/" + file, shot);
        const prompt = job.kind === "overview" ? overviewPrompt(scene, facts.course) : teePrompt(scene, job.hole!, facts.course, facts.holes.get(job.hole!));
        const seed = seedFor(args.slug, job.hole, job.kind);
        const out = await provider.render({
          image: shot,
          prompt,
          negativePrompt: args.negative,
          seed,
          strength: args.strength ?? (job.kind === "overview" ? OVERVIEW_DEFAULTS.strength : DEFAULTS.strength),
          controlScale: args.controlScale ?? (job.kind === "overview" ? OVERVIEW_DEFAULTS.controlScale : DEFAULTS.controlScale),
          steps: args.steps,
        });
        if (provider.name === "none") await copyFile(outDir + "capture/" + file, outDir + file);
        else await writeFile(outDir + file, await sharp(out.image).jpeg({ quality: 86, mozjpeg: true }).toBuffer());
        rows.push({ hole: job.hole, kind: job.kind, source: "ai_render", file, assetPath: `views/${args.slug}/${file}`, model: out.model ?? providerModel, prompt, seed });
        done++;
        console.log(`  ${file}: ${((Date.now() - t0) / 1000).toFixed(1)} s (provider ${out.seconds.toFixed(1)} s)`);
      } catch (e) {
        failed++;
        console.error(`  ${file}: ${(e as Error).message}`);
      }
    }
  } finally {
    await cap.close();
    server.close();
  }
  // merge with earlier runs (partial --holes/--kinds runs must not drop other views)
  const prev = (await exists(outDir + "rows.json")) ? (JSON.parse(await readFile(outDir + "rows.json", "utf8")) as typeof rows) : [];
  const merged = [...prev.filter((r) => !rows.some((n) => n.file === r.file)), ...rows];
  await writeFile(outDir + "rows.json", JSON.stringify(merged, null, 1));
  console.log(`render ${args.slug}: ${done} images written to tooling/etl/data/views/${args.slug}/ (${failed} failed); rows.json has ${merged.length} hole_views rows`);
  if (failed) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
