/**
 * Tile server: GET /<archive>/<z>/<x>/<y>.mvt -> vector tile from the PMTiles
 * archive in R2, via HTTP range reads. Edge-cached aggressively: after warmup
 * most requests never touch R2, keeping cost flat regardless of user count.
 */
import { PMTiles, ResolvedValueCache, type RangeResponse, type Source } from "pmtiles";
import { PRIVACY_HTML, SUPPORT_HTML, TERMS_HTML } from "./privacy";
import { embedPage, managePage, type EmbedScene, type TourManifest } from "./pages";
// Built viewer, bundled at deploy time (wrangler rule: *.html → Text). Build it first:
//   pnpm --filter @marker/viewer build
import VIEWER_HTML from "../../../packages/viewer/dist/index.html";

interface Env {
  BUCKET: R2Bucket;
  /** public: edge function URL that counts anonymous embed views (supabase functions track-embed) */
  TRACK_EMBED_URL?: string;
  /** public Supabase project URL + anon key for the /manage dashboard */
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
}

class R2Source implements Source {
  constructor(
    private bucket: R2Bucket,
    private archive: string,
  ) {}
  getKey() {
    return this.archive;
  }
  async getBytes(offset: number, length: number): Promise<RangeResponse> {
    const obj = await this.bucket.get(this.archive, { range: { offset, length } });
    if (!obj) throw new Error(`archive ${this.archive} not found`);
    return { data: await (obj as R2ObjectBody).arrayBuffer() };
  }
}

// Header/directory cache persists across requests on a warm isolate.
const pmCache = new ResolvedValueCache(64, true);

const TILE_PATH = /^\/([0-9a-z-_]+)\/(\d+)\/(\d+)\/(\d+)\.mvt$/i;
const PHOTO_PATH = /^\/photos\/([0-9a-z-]+)\.jpg$/i;
// V2 static assets (docs/v2/architecture.md §2)
const ASSET_PATH = /^\/(scenes|views|tours)\/([a-z0-9][a-z0-9-]{0,119})\/([a-z0-9][a-z0-9._-]{0,119})$/;
const UGC_PATH = /^\/ugc\/([0-9a-f-]{8,64})\.jpg$/i;
const EMBED_PATH = /^\/embed\/([a-z0-9][a-z0-9-]{0,119})\/?$/;

const CONTENT_TYPES: Record<string, string> = {
  json: "application/json; charset=utf-8",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  mp4: "video/mp4",
  webm: "video/webm",
  m3u8: "application/vnd.apple.mpegurl",
  ts: "video/mp2t",
  glb: "model/gltf-binary",
  b3dm: "application/octet-stream",
  bin: "application/octet-stream",
};
/** Mutable manifests revalidate hourly; everything else is content-addressed (new content = new filename). */
const MUTABLE = new Set(["scene.json", "manifest.json"]);

function assetHeaders(key: string, obj: R2Object): Headers {
  const file = key.slice(key.lastIndexOf("/") + 1);
  const ext = file.slice(file.lastIndexOf(".") + 1).toLowerCase();
  const h = new Headers({
    "Access-Control-Allow-Origin": "*",
    "Content-Type": CONTENT_TYPES[ext] ?? obj.httpMetadata?.contentType ?? "application/octet-stream",
    "Cache-Control": MUTABLE.has(file) || ext === "json" ? "public, max-age=3600" : "public, max-age=31536000, immutable",
    "Accept-Ranges": "bytes",
    ETag: obj.httpEtag,
  });
  return h;
}

/** R2 read with edge caching; Range requests (video scrubbing) bypass the cache and return 206. */
async function serveAsset(key: string, request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const range = request.headers.get("Range");
  if (range) {
    const obj = await env.BUCKET.get(key, { range: request.headers });
    if (!obj) return new Response("not found", { status: 404, headers: { "Access-Control-Allow-Origin": "*" } });
    const h = assetHeaders(key, obj);
    const r = (obj as R2ObjectBody).range as { offset?: number; length?: number } | undefined;
    if (r && typeof r.offset === "number" && typeof r.length === "number") {
      h.set("Content-Range", `bytes ${r.offset}-${r.offset + r.length - 1}/${obj.size}`);
      h.set("Content-Length", String(r.length));
      return new Response((obj as R2ObjectBody).body, { status: 206, headers: h });
    }
    return new Response((obj as R2ObjectBody).body, { headers: h });
  }
  const cache = caches.default;
  const cacheKey = new Request(new URL(request.url).origin + "/" + key);
  const hit = await cache.match(cacheKey);
  if (hit) return hit;
  const obj = await env.BUCKET.get(key);
  if (!obj) return new Response("not found", { status: 404, headers: { "Access-Control-Allow-Origin": "*" } });
  const resp = new Response(obj.body, { headers: assetHeaders(key, obj) });
  ctx.waitUntil(cache.put(cacheKey, resp.clone()));
  return resp;
}

function html(body: string, cache: string, extra: Record<string, string> = {}): Response {
  return new Response(body, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": cache, "X-Content-Type-Options": "nosniff", ...extra },
  });
}

async function readJson<T>(env: Env, key: string): Promise<T | null> {
  const obj = await env.BUCKET.get(key);
  if (!obj) return null;
  try {
    return (await obj.json()) as T;
  } catch {
    return null;
  }
}

async function serveEmbed(slug: string, url: URL, env: Env): Promise<Response> {
  const manifest = await readJson<TourManifest>(env, `tours/${slug}/manifest.json`);
  if (!manifest || typeof manifest !== "object") return new Response("not found", { status: 404 });
  const raw = await readJson<{ name?: unknown; holes?: unknown }>(env, `scenes/${slug}/scene.json`);
  let scene: EmbedScene | null = null;
  if (raw && typeof raw === "object") {
    const holes = Array.isArray(raw.holes)
      ? raw.holes
          .filter((h): h is { number: number; par?: unknown } => typeof h === "object" && h !== null && typeof (h as { number?: unknown }).number === "number")
          .map((h) => ({ number: h.number, par: typeof h.par === "number" ? h.par : null }))
          .sort((a, b) => a.number - b.number)
      : [];
    scene = { name: typeof raw.name === "string" ? raw.name : slug, holes };
  }
  const holeParam = Number(url.searchParams.get("hole"));
  const page = embedPage({
    origin: url.origin,
    slug,
    hole: Number.isInteger(holeParam) ? holeParam : null,
    manifest,
    scene,
    trackUrl: env.TRACK_EMBED_URL || null,
  });
  return html(page, "public, max-age=300");
}

/** Aerial place photos: straight R2 reads, edge-cached hard (immutable data). */
async function servePhoto(slug: string, env: Env): Promise<Response> {
  const obj = await env.BUCKET.get(`photos/${slug}.jpg`);
  if (!obj) return new Response("not found", { status: 404 });
  return new Response(obj.body, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=31536000, immutable",
      "Content-Type": "image/jpeg",
    },
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (request.method === "HEAD") {
      const r = await handle(new Request(request.url, { headers: request.headers }), env, ctx);
      return new Response(null, { status: r.status, headers: r.headers });
    }
    return handle(request, env, ctx);
  },
};

async function handle(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (request.method !== "GET") return new Response("method not allowed", { status: 405 });
  const url = new URL(request.url);

  if (url.pathname === "/viewer") return Response.redirect(`${url.origin}/viewer/${url.search}`, 301);
  if (url.pathname === "/viewer/" || url.pathname === "/viewer/index.html") {
    return html(VIEWER_HTML, "public, max-age=300", { "Access-Control-Allow-Origin": "*" });
  }

  const asset = ASSET_PATH.exec(url.pathname);
  if (asset) return serveAsset(`${asset[1]}/${asset[2]}/${asset[3]}`, request, env, ctx);
  const ugc = UGC_PATH.exec(url.pathname);
  if (ugc) return serveAsset(`ugc/${ugc[1]!.toLowerCase()}.jpg`, request, env, ctx);

  const embed = EMBED_PATH.exec(url.pathname);
  if (embed) return serveEmbed(embed[1]!, url, env);

  if (url.pathname === "/manage" || url.pathname === "/manage/") {
    return html(
      managePage({ origin: url.origin, supabaseUrl: env.SUPABASE_URL || null, supabaseAnonKey: env.SUPABASE_ANON_KEY || null }),
      "no-store",
      { "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin" },
    );
  }

  if (url.pathname === "/privacy" || url.pathname === "/support" || url.pathname === "/terms") {
    const html =
      url.pathname === "/privacy" ? PRIVACY_HTML :
      url.pathname === "/support" ? SUPPORT_HTML :
      TERMS_HTML;
    return new Response(html, {
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=3600" },
    });
  }

  const photo = PHOTO_PATH.exec(url.pathname);
  if (photo) {
    const cache = caches.default;
    const cacheKey = new Request(url.toString());
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
    const resp = await servePhoto(photo[1]!, env);
    if (resp.ok) ctx.waitUntil(cache.put(cacheKey, resp.clone()));
    return resp;
  }

  const m = TILE_PATH.exec(url.pathname);
  if (!m) return new Response("not found", { status: 404 });
  const [, archive, zs, xs, ys] = m;
  const z = Number(zs), x = Number(xs), y = Number(ys);
  if (z > 15) return new Response("zoom out of range", { status: 404 });

  const cache = caches.default;
  const cacheKey = new Request(url.toString());
  const hit = await cache.match(cacheKey);
  if (hit) return hit;

  const pm = new PMTiles(new R2Source(env.BUCKET, `${archive}.pmtiles`), pmCache);
  let tile;
  try {
    tile = await pm.getZxy(z, x, y);
  } catch {
    return new Response("archive not found", { status: 404 });
  }

  const headers = new Headers({
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "public, max-age=86400, s-maxage=2592000",
    "Content-Type": "application/x-protobuf",
  });
  const resp = tile?.data
    ? new Response(tile.data, { headers })
    : new Response(null, { status: 204, headers });
  ctx.waitUntil(cache.put(cacheKey, resp.clone()));
  return resp;
}
