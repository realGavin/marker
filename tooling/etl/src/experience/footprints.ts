import { createHash } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { LngLat } from "../v2/geo.js";
import { routingLandCover } from "./land-cover.js";

export type Footprint = {
  marineAreaM2?: number;
  marineShare?: number;
  coastalSettingAreaM2?: number;
  coastalSettingShare?: number;
  surfacePoints?: LngLat[];
};

export function footprintIsCoastal(footprint: Footprint) {
  const area = footprint.marineAreaM2 ?? 0;
  return area >= 100_000 || (area >= 30_000 && (footprint.marineShare ?? 0) >= 0.1);
}

export function footprintHasCoastalSetting(footprint: Footprint) {
  return (footprint.coastalSettingShare ?? 0) >= 0.5 &&
    (footprint.coastalSettingAreaM2 ?? 0) >= 30_000;
}

type FootprintDesert = { sampled: string[]; desert: string[]; failed: number };

export async function measureDesertFootprints(
  region: string,
  candidates: readonly [string, LngLat[]][],
  cacheDir: string,
  refresh?: boolean,
): Promise<FootprintDesert> {
  const result: FootprintDesert = { sampled: [], desert: [], failed: 0 };
  if (!candidates.length) return result;
  const key = createHash("sha256").update("footprint-desert-1").update(JSON.stringify(candidates)).digest("hex").slice(0, 16);
  const path = join(cacheDir, `desert-${region}-${key}.json`);
  if (!refresh) {
    const cached = await readFile(path, "utf8").then((data) => JSON.parse(data) as FootprintDesert)
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      });
    if (cached) return cached;
  }

  let next = 0;
  const work = async () => {
    while (next < candidates.length) {
      const [slug, sides] = candidates[next++]!;
      try {
        const [cover] = await routingLandCover([{ sides }]);
        if (!cover) continue;
        result.sampled.push(slug);
        if (cover.desertGround >= 0.25) result.desert.push(slug);
      } catch (error) {
        if (!result.failed) console.warn(`${region}: could not read desert footprint for ${slug}: ${error}`);
        result.failed++;
      }
    }
  };
  await Promise.all(Array.from({ length: 8 }, work));
  result.sampled.sort();
  result.desert.sort();
  if (!result.failed) {
    const pending = `${path}.${process.pid}.tmp`;
    await writeFile(pending, JSON.stringify(result) + "\n");
    await rename(pending, path);
  }
  return result;
}
