#!/usr/bin/env node
/**
 * Dev server for the viewer: http://localhost:8787/viewer/?scene=/fixtures/demo/scene.json
 *   /viewer/            → dist/index.html (run `pnpm --filter @marker/viewer build` first)
 *   /fixtures/...       → packages/viewer/fixtures
 *   /scenes/<slug>/...  → tooling/etl/data/scenes/<slug>/ (real ETL output, when present)
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT ?? 8787);
const TYPES = { ".html": "text/html; charset=utf-8", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".js": "text/javascript" };
const roots = [
  ["/viewer/", join(here, "dist")],
  ["/fixtures/", join(here, "fixtures")],
  ["/scenes/", resolve(here, "../../tooling/etl/data/scenes")],
];

createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  let path = decodeURIComponent(url.pathname);
  if (path === "/viewer") path = "/viewer/";
  for (const [prefix, dir] of roots) {
    if (!path.startsWith(prefix)) continue;
    let rel = normalize(path.slice(prefix.length));
    if (rel.startsWith("..")) break;
    if (rel === "." || rel === "") rel = "index.html";
    const file = join(dir, rel);
    if (!existsSync(file) || !statSync(file).isFile()) break;
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
    createReadStream(file).pipe(res);
    return;
  }
  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("not found");
}).listen(port, () => console.log(`viewer dev server http://localhost:${port}/viewer/?scene=/fixtures/demo/scene.json`));
