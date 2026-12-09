/** Browse facets derived from mapped terrain. Reviewed Links evidence lives in the app. */
export type LandscapeMatch = "near-coast" | "arid" | "wooded" | "mountain" | "open";

export type HoleLandscape = {
  /** Share of evenly spaced points within 500 m of marine shoreline. */
  coast: number;
  lengthM: number;
  /** Unknown when the raster does not cover enough samples around the hole. */
  land?: {
    trees: number;
    desertGround: number;
    openGround: number;
  };
};

/** Substantial measured shoreline play can qualify with a partial routing. */
export function hasShoreHoleEvidence(holes: readonly Pick<HoleLandscape, "coast" | "lengthM">[]) {
  const coastalHoles = holes.filter(({ coast }) => coast >= 0.5);
  return coastalHoles.length >= 2 &&
    coastalHoles.reduce((total, { coast, lengthM }) => total + coast * lengthM, 0) >= 250;
}

export function landscapeMatches({
  holes,
  desertRegion,
  mountainReliefM,
}: {
  holes: readonly HoleLandscape[];
  desertRegion: boolean;
  /** Present only for courses within a GMBA Standard mountain range. */
  mountainReliefM?: number;
}): LandscapeMatch[] {
  const tags: LandscapeMatch[] = [];
  if (mountainReliefM !== undefined && mountainReliefM >= 200) tags.push("mountain");
  if (!holes.length) return tags;

  const routeLength = holes.reduce((total, hole) => total + hole.lengthM, 0);
  const coastalLength = holes.reduce((total, hole) => total + hole.coast * hole.lengthM, 0);
  if (coastalLength / routeLength >= 0.2) tags.push("near-coast");

  const land = holes.flatMap((hole) => hole.land ?? []);
  // Each threshold uses the mapped routing as the denominator. Missing
  // observations cannot push a course over a threshold.
  const wooded = land.filter(({ trees }) => trees >= 0.4).length;
  const open = land.filter(({ trees, openGround }) => trees <= 0.15 && openGround >= 0.6).length;
  const desert = land.filter(({ desertGround }) => desertGround >= 0.3).length;
  if (wooded / holes.length >= 0.5) tags.push("wooded");
  if (open / holes.length >= 2 / 3) tags.push("open");
  if (desertRegion && desert / holes.length >= 0.5) tags.push("arid");
  return tags;
}
