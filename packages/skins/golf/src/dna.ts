import { z } from "zod";

/**
 * Course DNA (architecture §4.6): a per-course character profile the ETL
 * derives from open map, elevation and land-cover data and writes into
 * `places.attrs.dna`. Every field is optional — open data is sparse — and
 * every number is DERIVED, so the app always shows it with the derived marker
 * ("≈" plus a provenance footnote), never as a fact the course published.
 */
export const DNA_STYLES = ["parkland", "desert", "links", "coastal", "mountain"] as const;
export type DnaStyle = (typeof DNA_STYLES)[number];

export const DNA_DIFFICULTIES = ["easy", "moderate", "hard"] as const;
export type DnaDifficulty = (typeof DNA_DIFFICULTIES)[number];

const score = z.number().min(0).max(100);

export const courseDna = z.object({
  style: z.enum(DNA_STYLES).optional(),
  hilliness: score.optional(),
  walkability: score.optional(),
  fairwayWidthYds: z.number().min(0).max(200).optional(),
  treeCoverPct: score.optional(),
  waterHoles: z.number().int().min(0).max(45).optional(),
  bunkerCount: z.number().int().min(0).max(500).optional(),
  difficulty: z.enum(DNA_DIFFICULTIES).optional(),
  difficultyIndex: score.optional(),
  method: z.string().optional(),
  computedAt: z.string().optional(),
});

export type CourseDna = z.infer<typeof courseDna>;

export const DNA_STYLE_LABELS: Record<DnaStyle, string> = {
  parkland: "Parkland",
  desert: "Desert",
  links: "Links-style",
  coastal: "Coastal",
  mountain: "Mountain",
};

/** One-line plain-English gloss per style, shown under the style label. */
export const DNA_STYLE_BLURBS: Record<DnaStyle, string> = {
  parkland: "Tree-lined fairways on grass-covered ground.",
  desert: "Target golf: turf corridors through native desert.",
  links: "Open, firm, few trees — the ground game matters.",
  coastal: "Holes along the water, often exposed to wind.",
  mountain: "Big elevation changes and long views.",
};

export const DNA_DIFFICULTY_LABELS: Record<DnaDifficulty, string> = {
  easy: "Easier",
  moderate: "Moderate",
  hard: "Demanding",
};

/**
 * A 0–100 meter on the Course DNA card. `value` returns null when the course
 * has no data for it (the meter is then hidden, never drawn empty). `display`
 * is the readable word/number beside the bar and already carries "≈" where a
 * number is shown. All meters are derived.
 */
export interface DnaMeter {
  key: string;
  label: string;
  /** Low-end and high-end captions under the bar. */
  lowLabel: string;
  highLabel: string;
  value: (dna: CourseDna) => number | null;
  display: (dna: CourseDna) => string;
  derived: true;
}

const band = (v: number, words: [string, string, string, string]) =>
  v < 25 ? words[0] : v < 50 ? words[1] : v < 75 ? words[2] : words[3];

/** Fairway width (yds) → 0–100 so it can share the meter visual: 20 yds = 0, 60 yds = 100. */
const widthScore = (yds: number) => Math.max(0, Math.min(100, ((yds - 20) / 40) * 100));

export const dnaMeters: DnaMeter[] = [
  {
    key: "hilliness",
    label: "Hilliness",
    lowLabel: "Flat",
    highLabel: "Hilly",
    value: (d) => d.hilliness ?? null,
    display: (d) => (d.hilliness == null ? "" : band(d.hilliness, ["Flat", "Gentle", "Rolling", "Hilly"])),
    derived: true,
  },
  {
    key: "walkability",
    label: "Walkability",
    lowLabel: "Cart advised",
    highLabel: "Easy walk",
    value: (d) => d.walkability ?? null,
    display: (d) =>
      d.walkability == null ? "" : band(d.walkability, ["Cart advised", "Tough walk", "Walkable", "Easy walk"]),
    derived: true,
  },
  {
    key: "fairwayWidth",
    label: "Fairway width",
    lowLabel: "Tight",
    highLabel: "Generous",
    value: (d) => (d.fairwayWidthYds == null ? null : widthScore(d.fairwayWidthYds)),
    display: (d) => (d.fairwayWidthYds == null ? "" : `≈${Math.round(d.fairwayWidthYds)} yds`),
    derived: true,
  },
  {
    key: "treeCover",
    label: "Tree cover",
    lowLabel: "Open",
    highLabel: "Wooded",
    value: (d) => d.treeCoverPct ?? null,
    display: (d) => (d.treeCoverPct == null ? "" : `≈${Math.round(d.treeCoverPct)}%`),
    derived: true,
  },
  {
    key: "difficulty",
    label: "Challenge",
    lowLabel: "Forgiving",
    highLabel: "Demanding",
    value: (d) => d.difficultyIndex ?? null,
    display: (d) =>
      d.difficulty
        ? DNA_DIFFICULTY_LABELS[d.difficulty]
        : d.difficultyIndex == null
          ? ""
          : band(d.difficultyIndex, ["Forgiving", "Moderate", "Testing", "Demanding"]),
    derived: true,
  },
];

/** Count facts shown under the meters ("Water on 5 holes", "64 bunkers"). */
export function dnaCountFacts(dna: CourseDna): Array<{ label: string; value: string }> {
  const out: Array<{ label: string; value: string }> = [];
  if (dna.waterHoles != null)
    out.push({
      label: "Water",
      value: dna.waterHoles === 0 ? "No water in play" : `≈${dna.waterHoles} hole${dna.waterHoles === 1 ? "" : "s"}`,
    });
  if (dna.bunkerCount != null) out.push({ label: "Bunkers", value: `≈${dna.bunkerCount}` });
  return out;
}

/** Safe read of `attrs.dna`; null when absent or malformed. */
export function readDna(attrs: unknown): CourseDna | null {
  const raw = (attrs as { dna?: unknown } | null | undefined)?.dna;
  if (raw == null) return null;
  const parsed = courseDna.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** True when the DNA blob has anything worth a card. */
export function hasDna(dna: CourseDna | null): dna is CourseDna {
  if (!dna) return false;
  return (
    dna.style != null ||
    dna.difficulty != null ||
    dnaMeters.some((m) => m.value(dna) != null) ||
    dna.waterHoles != null ||
    dna.bunkerCount != null
  );
}
