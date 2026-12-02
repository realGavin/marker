/**
 * Community rewards (architecture §4.9): `my_rewards()` →
 * {points, level, nextLevelAt, recent:[…5]}. Points are written only by
 * server triggers (approved photo +25, condition report +5, hole rating +1).
 */
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { REWARD_LEVEL_NAMES, REWARD_LEVEL_THRESHOLDS } from "@marker/skin-golf";
import { sb } from "./data";
import { useAuth } from "../providers/auth";

const rewardsSchema = z.object({
  points: z.coerce.number(),
  level: z.coerce.number().nullable().optional(),
  nextLevelAt: z.coerce.number().nullable().optional(),
  recent: z
    .array(
      z
        .object({
          kind: z.string(),
          points: z.coerce.number(),
          created_at: z.string().optional(),
        })
        .passthrough(),
    )
    .nullable()
    .optional(),
});

export interface MyRewards {
  points: number;
  /** 1-based level. */
  level: number;
  levelName: string;
  /** Points where the current level started. */
  levelStart: number;
  /** Points needed for the next level; null at the top level. */
  nextLevelAt: number | null;
  /** 0..1 progress from levelStart to nextLevelAt (1 at the top level). */
  progress: number;
  recent: Array<{ kind: string; points: number; created_at?: string }>;
}

/** Level derived from points with the contract thresholds; the server's level wins when present. */
export function levelFor(points: number): number {
  let level = 1;
  REWARD_LEVEL_THRESHOLDS.forEach((t, i) => {
    if (points >= t) level = i + 1;
  });
  return level;
}

export const REWARD_KIND_LABELS: Record<string, string> = {
  photo_approved: "Tee photo approved",
  condition_report: "Condition report",
  hole_rating: "Hole rating",
};

export function useMyRewards() {
  const { session } = useAuth();
  return useQuery({
    queryKey: ["my-rewards", session?.user.id],
    enabled: !!session,
    retry: false,
    queryFn: async (): Promise<MyRewards | null> => {
      try {
        const { data, error } = await sb().rpc("my_rewards");
        if (error) throw error;
        const parsed = rewardsSchema.safeParse(Array.isArray(data) ? data[0] : data);
        if (!parsed.success) return null;
        const r = parsed.data;
        const level = Math.max(1, Math.min(REWARD_LEVEL_THRESHOLDS.length, r.level ?? levelFor(r.points)));
        const levelStart = REWARD_LEVEL_THRESHOLDS[level - 1] ?? 0;
        const nextLevelAt =
          r.nextLevelAt !== undefined ? (r.nextLevelAt ?? null) : (REWARD_LEVEL_THRESHOLDS[level] ?? null);
        const progress =
          nextLevelAt == null ? 1 : Math.max(0, Math.min(1, (r.points - levelStart) / Math.max(1, nextLevelAt - levelStart)));
        return {
          points: r.points,
          level,
          levelName: REWARD_LEVEL_NAMES[level - 1] ?? `Level ${level}`,
          levelStart,
          nextLevelAt,
          progress,
          recent: (r.recent ?? []).slice(0, 5),
        };
      } catch {
        return null; // RPC not deployed yet → no card, no crash
      }
    },
  });
}
