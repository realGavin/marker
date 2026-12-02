#!/usr/bin/env node
/**
 * Builds the viewer into ONE self-contained file: dist/index.html with the JS bundle inlined.
 * The only network requests the page makes are for the scene files named by ?scene=.
 *
 *   node build.mjs            # production (minified)
 *   node build.mjs --dev      # unminified, inline sourcemap
 */
import { build } from "esbuild";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const dev = process.argv.includes("--dev");

const result = await build({
  entryPoints: [join(here, "src/main.ts")],
  bundle: true,
  write: false,
  format: "iife",
  target: ["es2020", "safari15"],
  minify: !dev,
  sourcemap: dev ? "inline" : false,
  legalComments: "none",
  define: { "process.env.NODE_ENV": dev ? '"development"' : '"production"' },
  logLevel: "warning",
});

// "</script" inside the bundle would end the inline <script> early
const js = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex">
<title>Marker Golf · 3D course</title>
</head>
<body>
<script>${js}</script>
</body>
</html>
`;
mkdirSync(join(here, "dist"), { recursive: true });
writeFileSync(join(here, "dist/index.html"), html);
console.log(`dist/index.html  ${(html.length / 1024).toFixed(0)} KB${dev ? " (dev)" : ""}`);
