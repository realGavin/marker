import { readFile, writeFile, mkdir } from "node:fs/promises";
import type { PlaceRow } from "./types.js";

const DATA = new URL("../data/", import.meta.url).pathname;
// Bundled into the app: the entire pin directory ships offline, zero fetches.
const APP_ASSET = new URL("../../../apps/mobile/assets/data/", import.meta.url).pathname;

/**
 * Filter tags matching the golf skin's pinFilters keys. Explicit OSM tags win;
 * holesEst (counted mapped holes/greens) and name signals fill the gaps.
 * These drive discovery chips only — displayed facts stay strictly tag-sourced.
 */
function tags(r: PlaceRow): string[] {
  const t: string[] = [];
  const holes = r.attrs.holes ?? r.attrs.holesEst;
  if (holes != null) {
    if (holes >= 14) t.push("18");
    else if (holes >= 4) t.push("9");
  }
  // Complementary access tags: "private" = explicit tag or Country Club name;
  // "public" = everything else (most US courses are public; explicit public
  // tagging is ~2.5%, so absence-of-private-signal is the honest proxy).
  const name = r.name.toLowerCase();
  const isPrivate = r.attrs.access === "private" || /\bcountry club\b/.test(name);
  t.push(isPrivate ? "private" : "public");

  // Course Intelligence Pack signals (enrich-elevation/-wind/-setting/-length) —
  // emitted verbatim/derived when present, omitted otherwise (partial coverage
  // while those streams are still batching is expected and fine).
  // Setting signals get their OWN keys (decision 0005): they describe where the
  // course sits (near the ocean, arid climate, big rise), not its style, and
  // must not share keys with the DNA style tags below. "mountain" (50 m+ rise)
  // overlaps "hilly", so it isn't emitted as a separate tag.
  const SETTING_TAG: Record<string, string | null> = { coastal: "near-coast", desert: "arid", mountain: null, wooded: "wooded", open: "open" };
  for (const s of r.attrs.setting ?? []) {
    const k = SETTING_TAG[s] ?? null;
    if (k) t.push(k);
  }
  if (r.attrs.windMs != null && r.attrs.windMs > 4) t.push("windy"); // top ~5% of US mean winds
  if (r.attrs.elevRangeM != null && r.attrs.elevRangeM > 40) t.push("hilly");
  // lengthYds is a full-course total (see enrich-length.ts's guard); a
  // 9-hole course's lengthYds is a 9-hole total, so "short"/"long" would
  // mislabel it against the 18-hole thresholds below.
  if ((holes ?? 0) >= 14 && r.attrs.lengthYds != null) {
    if (r.attrs.lengthYds < 5800) t.push("short");
    else if (r.attrs.lengthYds > 6800) t.push("long");
  }

  // V2 map filters (contract §6.1). Style from the derived course DNA only.
  const dna = r.attrs.dna;
  if (dna) {
    t.push(dna.style);
    t.push(dna.difficulty); // easy | moderate | hard
  }
  const band = r.attrs.greenFeeBand;
  if (band) t.push(`price${band.length}`); // $..$$$$ → price1..price4
  return t;
}

/**
 * Emit the compact pin dataset the map renders from.
 * Format: [slug, name, lat, lng, region, tags, city] tuples (~1.4 MB for 12.6k).
 */
export async function pins(outFile?: string): Promise<void> {
  const rows: PlaceRow[] = JSON.parse(await readFile(DATA + "places.json", "utf8"));
  const tuples = rows.map((r) => [r.slug, r.name, r.lat, r.lng, r.region, tags(r), r.city]);
  // --out=<file> writes somewhere other than the bundled app asset (e.g. for a
  // single-course bootstrap run that must not clobber the nationwide pin file).
  const target = outFile ?? APP_ASSET + "pins.json";
  await mkdir(target.slice(0, target.lastIndexOf("/")), { recursive: true });
  const json = JSON.stringify(tuples);
  await writeFile(target, json);
  console.log(`pins: ${tuples.length} written to ${outFile ?? "apps/mobile/assets/data/pins.json"} (${(json.length / 1e6).toFixed(2)} MB)`);
}
