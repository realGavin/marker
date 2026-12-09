/**
 * Golf copy owned by the config module: the words for codes the backend
 * returns (rank reasons, notice kinds, view sources, greenness status) so
 * every screen renders them the same way.
 */

/** Reason codes returned by `rank_courses` (architecture §4.8). */
export const RANK_REASON_CODES = [
  "style_match",
  "difficulty_match",
  "price_match",
  "walkable",
  "close",
  "greens_green",
  "greens_brown",
  "recent_good_conditions",
  "recent_poor_conditions",
  "highly_rated",
  "aeration_soon",
  "on_want_list",
] as const;
export type RankReasonCode = (typeof RANK_REASON_CODES)[number];

export type ReasonTone = "positive" | "neutral" | "caution";

/** Chip copy per reason. Satellite-derived ones say so ("est."). */
export const RANK_REASON_COPY: Record<RankReasonCode, { label: string; tone: ReasonTone }> = {
  style_match: { label: "Your style", tone: "positive" },
  difficulty_match: { label: "Your challenge level", tone: "positive" },
  price_match: { label: "In your price range", tone: "positive" },
  walkable: { label: "Walkable", tone: "positive" },
  close: { label: "Short drive", tone: "positive" },
  greens_green: { label: "Turf looks green (est.)", tone: "positive" },
  greens_brown: { label: "Turf looks brown (est.)", tone: "caution" },
  recent_good_conditions: { label: "Golfers report good conditions", tone: "positive" },
  recent_poor_conditions: { label: "Recent poor condition reports", tone: "caution" },
  highly_rated: { label: "Highly rated by golfers", tone: "positive" },
  aeration_soon: { label: "Aeration soon", tone: "caution" },
  on_want_list: { label: "On your want-to-play list", tone: "neutral" },
};

/** Unknown codes (a newer backend) render nothing rather than a raw code. */
export function rankReasonCopy(code: string): { label: string; tone: ReasonTone } | null {
  return (RANK_REASON_COPY as Record<string, { label: string; tone: ReasonTone }>)[code] ?? null;
}

/** `course_notices.kind` labels (architecture §4.5). */
export const NOTICE_KIND_LABELS: Record<string, string> = {
  aeration: "Aeration",
  maintenance: "Maintenance",
  closure: "Closure",
  event: "Event",
  conditions: "Conditions",
};

/** Ionicons per notice kind. */
export const NOTICE_KIND_ICONS: Record<string, string> = {
  aeration: "ellipsis-horizontal-circle-outline",
  maintenance: "construct-outline",
  closure: "close-circle-outline",
  event: "flag-outline",
  conditions: "leaf-outline",
};

export const noticeKindLabel = (kind: string) => NOTICE_KIND_LABELS[kind] ?? "Notice";

/** Badge text for a still image, by `hole_views.source` (architecture §5.2). */
export const VIEW_SOURCE_BADGES: Record<string, string> = {
  photo: "Photo by a golfer",
  drone: "Drone photo",
  ai_render: "AI-rendered",
};

export const viewSourceBadge = (source: string) => VIEW_SOURCE_BADGES[source] ?? "AI-rendered";

/** Satellite greenness status words (architecture §4.5). */
export const GREENNESS_STATUS_LABELS: Record<string, string> = {
  green: "Green",
  brown: "Browning",
  dormant: "Dormant",
};

/** Green-fee bands: the stored vocabulary (`attrs.greenFeeBand`, price reports) and the pin tags (§6.1). */
export const PRICE_BANDS = ["$", "$$", "$$$", "$$$$"] as const;
export type PriceBand = (typeof PRICE_BANDS)[number];
export const PRICE_BAND_TAG: Record<PriceBand, string> = {
  $: "price1",
  $$: "price2",
  $$$: "price3",
  $$$$: "price4",
};

/** Viewer modes (architecture §5.1) with the app's button labels. */
export const VIEW_MODES = [
  { key: "tee_ahead", label: "Tee view" },
  { key: "tee_left", label: "Look left" },
  { key: "tee_right", label: "Look right" },
  { key: "flyover", label: "Flyover" },
  { key: "overview", label: "Overview" },
] as const;
export type ViewMode = (typeof VIEW_MODES)[number]["key"];

/** Reward levels (architecture §4.9). Index = level - 1. */
export const REWARD_LEVEL_THRESHOLDS = [0, 50, 150, 400, 1000] as const;
export const REWARD_LEVEL_NAMES = ["Rookie", "Regular", "Local", "Course scout", "Club legend"] as const;

/** How points are earned, for the profile card. */
export const REWARD_RULES = [
  { label: "Approved tee photo", points: 25 },
  { label: "Condition report", points: 5 },
  { label: "Hole rating", points: 1 },
] as const;
