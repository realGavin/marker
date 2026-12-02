import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join, normalize } from "node:path";

/**
 * Tiny static server for captures: /viewer/ → the built viewer dist,
 * /scenes/ → tooling/etl/data/scenes. Bound to 127.0.0.1 on an ephemeral port.
 */

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".js": "text/javascript",
  ".css": "text/css",
};

export async function startStaticServer(roots: [prefix: string, dir: string][]): Promise<{ server: Server; origin: string }> {
  const server = createServer((req, res) => {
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
      res.writeHead(200, {
        "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store",
      });
      createReadStream(file).pipe(res);
      return;
    }
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("not found");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("static server: no port");
  return { server, origin: `http://127.0.0.1:${addr.port}` };
}
