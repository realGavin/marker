import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { LngLat } from "../v2/geo.js";
import { readPlaces } from "../places-io.js";
import { buildCoastLookup } from "./coastline.js";
import { footprintHasCoastalSetting, footprintIsCoastal, measureDesertFootprints, type Footprint } from "./footprints.js";
import { routingLandCover } from "./land-cover.js";
import { localRelief } from "./mountains.js";
import { loadStateRoutings } from "./routings.js";
import { landscapeMatches, type LandscapeMatch } from "./rules.js";

const DATA = new URL("../../data/", import.meta.url).pathname;
const CACHE = join(DATA, "experience");
const APP_ASSET = new URL("../../../../apps/mobile/assets/data/course-experience-matches.json", import.meta.url).pathname;
const RULES_VERSION = 5;
// Coast-only evidence is recomputed independently of the raster checkpoints.
const LANDSCAPE_CACHE_VERSION = 2;

type StateResult = {
  matches: Record<string, LandscapeMatch[]>;
  coverage: { courses: number; routing: number; land: number; mountains: number; failed: number };
};

async function writeJson(path: string, value: unknown) {
  const temp = `${path}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(value) + "\n");
  await rename(temp, path);
}

export async function buildExperience({ state, out, refresh }: { state?: string; out?: string; refresh?: boolean }) {
  if (state && !/^[A-Z]{2}$/.test(state)) throw new Error("Use a two-letter postal code with --state.");
  if (state && !out) throw new Error("Regional runs need --out so the nationwide app asset stays complete.");

  const path = join(DATA, "geo/experience");
  const [coastJson, mountainJson, desertJson, footprintJson, courses] = await Promise.all([
    readFile(join(path, "marine-coastline.json"), "utf8"),
    readFile(join(path, "mountain-ranges.json"), "utf8"),
    readFile(join(path, "desert-regions.json"), "utf8"),
    readFile(join(path, "course-footprints.json"), "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") throw new Error("Prepare the mapped course footprints before rebuilding Experience. See architecture §6.2.");
      throw error;
    }),
    readPlaces(),
  ]);
  const nearShore = buildCoastLookup(JSON.parse(coastJson) as LngLat[][]);
  const mountainRanges = new Set(JSON.parse(mountainJson) as string[]);
  const desertRegions = new Set(JSON.parse(desertJson) as string[]);
  const revision = createHash("sha256").update(`rules-${LANDSCAPE_CACHE_VERSION}`).update(coastJson).update(mountainJson).update(desertJson);
  const sourceVersion = revision.digest("hex").slice(0, 16);
  const footprints = JSON.parse(footprintJson) as Record<string, Footprint>;
  if (!Object.values(footprints).some(({ coastalSettingShare }) => coastalSettingShare !== undefined)) {
    throw new Error("Regenerate course footprints with the coastal setting layer before rebuilding Experience.");
  }
  const states = new Set(courses.flatMap((course) => course.country === "US" && course.region ? [course.region] : []));
  if (state && !states.has(state)) throw new Error(`No catalogue courses found for ${state}.`);
  await mkdir(CACHE, { recursive: true });
  const output: Record<string, LandscapeMatch[]> = {};
  const coverage = { courses: 0, routing: 0, land: 0, mountains: 0, failed: 0 };

  const footprintCoverage = { mapped: 0, coastal: 0, desertAssessed: 0, desert: 0, failed: 0 };
  const coastalSettings: string[] = [];
  let additionalCoastal = 0;

  const append = (slug: string, tag: LandscapeMatch) => {
    const tags = output[slug] ?? [];
    if (tags.includes(tag)) return false;
    output[slug] = [...tags, tag];
    return true;
  };

  for (const region of state ? [state] : [...states].sort()) {
    const places = courses.filter((course) => course.country === "US" && course.region === region);
    const regionHash = createHash("sha256").update(sourceVersion)
      .update(JSON.stringify(places.map(({ slug, lat, lng, attrs }) => [slug, lat, lng, attrs.holes, attrs.holesEst])))
      .update(await readFile(join(DATA, "raw-holes-geom", `${region}.json`)).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT" && state) return "";
        if (error.code === "ENOENT") throw new Error(`The nationwide snapshot needs the ${region} hole-geometry extract.`);
        throw error;
      })).digest("hex").slice(0, 16);
    const cache = join(CACHE, `${region}-${regionHash}.json`);
    let chunk: StateResult | undefined;
    if (!refresh) {
      chunk = await readFile(cache, "utf8").then((data) => JSON.parse(data) as StateResult)
        .catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return undefined;
          throw error;
        });
    }
    const { routings, shoreCourses } = await loadStateRoutings(region, places, nearShore, !chunk);
    if (!chunk) {
      const candidates = places.filter(({ slug }) => mountainRanges.has(slug) || routings.has(slug));
      const counts = { courses: places.length, routing: routings.size, land: 0, mountains: 0, failed: 0 };
      const matches: Record<string, LandscapeMatch[]> = {};
      let next = 0;
      let firstFailure = "";
      const work = async () => {
        while (next < candidates.length) {
          const place = candidates[next++]!;
          const routing = routings.get(place.slug);
          const [surface, relief] = await Promise.allSettled([
            routing ? routingLandCover(routing.holes) : undefined,
            mountainRanges.has(place.slug) ? localRelief(place) : undefined,
          ]);
          const land = surface.status === "fulfilled" ? surface.value : undefined;
          const mountainReliefM = relief.status === "fulfilled" ? relief.value : undefined;
          if (surface.status === "rejected" || relief.status === "rejected") {
            counts.failed++;
            const error = surface.status === "rejected" ? surface.reason : relief.status === "rejected" ? relief.reason : undefined;
            firstFailure ||= String(error);
          }
          if (land?.some(Boolean)) counts.land++;
          if (mountainReliefM !== undefined) counts.mountains++;
          const holes = routing?.holes.map(({ center, lengthM }, index) => ({
            coast: center.filter(nearShore).length / center.length,
            lengthM,
            land: land?.[index],
          })) ?? [];
          const tags = landscapeMatches({ holes, desertRegion: desertRegions.has(place.slug), mountainReliefM });
          if (tags.length) matches[place.slug] = tags;
        }
      };
      await Promise.all(Array.from({ length: 8 }, work));
      if (counts.failed) {
        console.warn(`${region}: ${counts.failed} source reads failed. Example: ${firstFailure}`);
        if (!state || counts.failed >= candidates.length * 0.1) throw new Error(`${region}: source coverage too incomplete for this run. Retry the batch.`);
      }
      chunk = { matches, coverage: counts };
      if (!counts.failed) await writeJson(cache, chunk);
    }
    Object.assign(output, chunk.matches);
    for (const slug of shoreCourses) if (append(slug, "near-coast")) additionalCoastal++;

    const desertCandidates: [string, LngLat[]][] = [];
    for (const { slug } of places) {
      const footprint = footprints[slug];
      if (!footprint) continue;
      footprintCoverage.mapped++;
      if (footprintIsCoastal(footprint)) {
        if (append(slug, "near-coast")) footprintCoverage.coastal++;
      } else if (footprintHasCoastalSetting(footprint) && append(slug, "near-coast")) {
        coastalSettings.push(slug);
      }
      if (footprint.surfacePoints && !output[slug]?.includes("arid")) {
        desertCandidates.push([slug, footprint.surfacePoints]);
      }
    }
    const desert = await measureDesertFootprints(region, desertCandidates, CACHE, refresh);
    footprintCoverage.desertAssessed += desert.sampled.length;
    footprintCoverage.failed += desert.failed;
    for (const slug of desert.desert) if (append(slug, "arid")) footprintCoverage.desert++;

    for (const key of Object.keys(coverage) as (keyof typeof coverage)[]) coverage[key] += chunk.coverage[key];
    console.log(`${region}: ${Object.keys(chunk.matches).length} matched, ${chunk.coverage.routing} routings, ${chunk.coverage.land} with land cover, ${chunk.coverage.mountains} mountain relief samples`);
  }

  if (footprintCoverage.failed) throw new Error("Some desert footprints could not be evaluated. Retry to preserve coverage.");
  const matches = Object.fromEntries(Object.entries(output).sort(([a], [b]) => a.localeCompare(b)));
  const totals = { ...coverage, additionalCoastal, footprints: footprintCoverage, coastalSettings: coastalSettings.length };
  await writeJson(out ?? APP_ASSET, { version: RULES_VERSION, coverage: totals, matches, coastalSettings: coastalSettings.sort() });
  console.log(JSON.stringify(totals));
}
