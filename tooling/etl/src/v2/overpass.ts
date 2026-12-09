import { USER_AGENT, sleep } from "./http.js";

/**
 * Polite Overpass client: one query at a time (callers await each call), the
 * same mirror rotation as extract.ts/holes.ts, and long backoff when a server
 * says it is busy (429/504/"at capacity"/timeouts).
 */

const MIRRORS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];

export interface OverpassElement {
  type: "node" | "way" | "relation" | "area";
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  bounds?: { minlat: number; minlon: number; maxlat: number; maxlon: number };
  geometry?: ({ lat: number; lon: number } | null)[];
  members?: {
    type: "node" | "way" | "relation";
    ref: number;
    role: string;
    lat?: number;
    lon?: number;
    geometry?: ({ lat: number; lon: number } | null)[];
  }[];
  tags?: Record<string, string>;
}

let lastCallAt = 0;
/** Start each query on the mirror that last answered successfully. */
let goodMirror = 0;

export async function overpass(query: string, label = "overpass", maxAttempts = 8): Promise<OverpassElement[]> {
  for (let attempt = 0; ; attempt++) {
    // at least 2s between any two queries we send, regardless of mirror
    const wait = lastCallAt + 2_000 - Date.now();
    if (wait > 0) await sleep(wait);
    lastCallAt = Date.now();
    const mirrorIdx = (goodMirror + attempt) % MIRRORS.length;
    const url = MIRRORS[mirrorIdx]!;
    try {
      const res = await fetch(url, {
        method: "POST",
        body: "data=" + encodeURIComponent(query),
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(150_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
      const text = await res.text();
      let json: { elements: OverpassElement[]; remark?: string };
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error(`non-JSON from ${url}: ${text.slice(0, 80).replace(/\s+/g, " ")}`);
      }
      if (json.remark && /error|timed out|out of memory/i.test(json.remark)) throw new Error(`remark: ${json.remark}`);
      goodMirror = mirrorIdx;
      return json.elements;
    } catch (e) {
      if (attempt + 1 >= maxAttempts) throw new Error(`${label}: giving up after ${attempt + 1} attempts: ${e}`);
      const busy = /429|504|502|capacity|timeout|timed out/i.test(String(e));
      const backoff = Math.min(120_000, (busy ? 15_000 : 5_000) * (attempt + 1));
      console.log(`${label}: retry ${attempt + 1} in ${backoff / 1000}s (${String(e).slice(0, 140)})`);
      await sleep(backoff);
    }
  }
}
