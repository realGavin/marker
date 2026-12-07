import { readFile } from "node:fs/promises";
import type { OsmElement, PlaceRow } from "../types.js";
import { LocalFrame, samplePolyline, type LngLat, type XY } from "../v2/geo.js";

import { hasShoreHoleEvidence } from "./rules.js";

type Hole = { number: number; line: NonNullable<OsmElement["geometry"]> };

const HOLES_DIR = new URL("../../data/raw-holes-geom/", import.meta.url);

type Routing = {
  /** One group per mapped hole, with points roughly 75 m apart. */
  holes: { center: LngLat[]; sides: LngLat[]; lengthM: number }[];
};

/** Only use a routing with distinct numbers and at least two thirds of the expected holes. */
function hasCompleteRouting(course: PlaceRow, holes: Hole[]): boolean {
  const reported = course.attrs.holes;
  const refMax = Math.max(0, ...holes.map((hole) => hole.number));
  const unique = new Set(holes.map((hole) => hole.number));
  const estimate = course.attrs.holesEst ?? 0;
  // The old directory estimate can count an extra green. Round to the
  // nearest standard routing, then cross-check numbered OSM lines against it.
  const hinted = estimate >= 32 ? 36 : estimate >= 23 ? 27 : estimate >= 14 ? 18 : estimate >= 7 ? 9 : undefined;
  const inferred = [9, 18, 27, 36].find((count) => count >= refMax);
  const expected = reported ?? (hinted && inferred ? Math.max(hinted, inferred) : inferred);
  const minimum = reported || hinted ? 2 / 3 : 1;
  return !!expected && refMax <= expected && unique.size === holes.length &&
    holes.length >= Math.ceil(expected * minimum) &&
    (expected !== 9 || !!reported || hinted === 9);
}

function sampleHoles(course: PlaceRow, holes: Hole[], sampleSides: boolean) {
  const frame = new LocalFrame({ lat: course.lat, lng: course.lng });
  return holes.flatMap(({ line }) => {
    const points = line.map(({ lon, lat }) => frame.toXY([lon, lat]));
    const steps = samplePolyline(points, 75);
    const length = steps[steps.length - 1]?.along ?? 0;
    if (length < 45 || length > 850) return [];
    const center: LngLat[] = [];
    const sides: LngLat[] = [];
    for (const { pt, dir: [east, north] } of steps) {
      center.push(frame.toLngLat(pt));
      if (!sampleSides) continue;
      for (const offset of [-95, -65, -35, 35, 65, 95]) {
        const point: XY = [pt[0] - north * offset, pt[1] + east * offset];
        sides.push(frame.toLngLat(point));
      }
    }
    return center.length ? [{ center, sides, lengthM: length }] : [];
  });
}

export async function loadStateRoutings(
  state: string,
  courses: readonly PlaceRow[],
  nearShore: (point: LngLat) => boolean,
  sampleCompleteRoutings: boolean,
) {
  const routings = new Map<string, Routing>();
  const shoreCourses = new Set<string>();
  const path = new URL(`${state}.json`, HOLES_DIR);
  let raw: { elements: OsmElement[] };
  try {
    raw = JSON.parse(await readFile(path, "utf8")) as { elements: OsmElement[] };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { routings, shoreCourses };
    throw error;
  }

  const assigned = new Map<string, Hole[]>();
  const seen = new Set<number>();
  for (const element of raw.elements) {
    const line = element.geometry;
    const ref = element.tags?.ref ?? "";
    if (seen.has(element.id) || !line || line.length < 2 || !/^[1-9]\d?$/.test(ref)) continue;
    seen.add(element.id);
    const lat = line.reduce((sum, point) => sum + point.lat, 0) / line.length;
    const lon = line.reduce((sum, point) => sum + point.lon, 0) / line.length;
    const xScale = Math.cos(lat * Math.PI / 180) * 111_320;
    let closest: PlaceRow | undefined;
    let distance = 2_000 ** 2;
    for (const course of courses) {
      const squared = ((course.lat - lat) * 111_320) ** 2 + ((course.lng - lon) * xScale) ** 2;
      if (squared >= distance) continue;
      distance = squared;
      closest = course;
    }
    if (!closest) continue;
    const holes = assigned.get(closest.slug) ?? [];
    holes.push({ number: Number(ref), line });
    assigned.set(closest.slug, holes);
  }

  for (const course of courses) {
    const holes = assigned.get(course.slug);
    if (!holes?.length) continue;
    const complete = sampleCompleteRoutings && hasCompleteRouting(course, holes);
    const couldBeCoastal = nearShore([course.lng, course.lat]) ||
      holes.some(({ line }) => line.some(({ lon, lat }) => nearShore([lon, lat])));
    if (!complete && !couldBeCoastal) continue;
    const sampled = sampleHoles(course, holes, complete);
    if (complete && sampled.length === holes.length) routings.set(course.slug, { holes: sampled });
    // Repeated numbers can mix neighbouring layouts at a resort.
    if (couldBeCoastal && new Set(holes.map(({ number }) => number)).size === holes.length &&
      hasShoreHoleEvidence(sampled.map(({ center, lengthM }) => ({
        coast: center.filter(nearShore).length / center.length, lengthM,
      })))) shoreCourses.add(course.slug);
  }
  return { routings, shoreCourses };
}
