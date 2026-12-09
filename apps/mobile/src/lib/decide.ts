/**
 * "Where should I play?" (architecture §4.8): golfer preferences, the
 * deterministic `rank_courses` RPC, and the drive-time ESTIMATE used
 * everywhere a drive time appears. No routing API — always labelled "≈ … est.".
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { sb } from "./data";
import { useAuth } from "../providers/auth";

/** Great-circle distance in km. */
export function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Contract formula (§4.8): minutes = 4 + km_great_circle × 1.25 / 72 × 60. */
export function estimateDriveMinutes(aLat: number, aLng: number, bLat: number, bLng: number): number {
  return Math.round(4 + ((haversineKm(aLat, aLng, bLat, bLng) * 1.25) / 72) * 60);
}

/** Display form: "≈ 35 min drive (est.)" / "≈ 1 h 20 min drive (est.)". */
export function formatDriveEstimate(minutes: number, opts: { short?: boolean } = {}): string {
  const m = Math.max(0, Math.round(minutes));
  const t = m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
  return opts.short ? `≈ ${t} est.` : `≈ ${t} drive (est.)`;
}

/** Max-drive choices offered by the preference sheet (minutes). */
export const DRIVE_CHOICES = [30, 60, 90, 120, 180] as const;

export interface GolferPreferences {
  styles: string[];
  difficulty: string | null;
  price_bands: string[];
  max_drive_min: number | null;
  walkable: boolean;
}

export const DEFAULT_PREFERENCES: GolferPreferences = {
  styles: [],
  difficulty: null,
  price_bands: [],
  max_drive_min: 60,
  walkable: false,
};

const prefsRow = z.object({
  styles: z.array(z.string()).nullable().optional(),
  difficulty: z.string().nullable().optional(),
  price_bands: z.array(z.string()).nullable().optional(),
  max_drive_min: z.number().int().nullable().optional(),
  walkable: z.boolean().nullable().optional(),
});

/** The caller's saved preferences (`golfer_preferences`, RLS own row); defaults when none saved. */
export function useGolferPreferences() {
  const { session } = useAuth();
  return useQuery({
    queryKey: ["golfer-preferences", session?.user.id],
    enabled: !!session,
    queryFn: async (): Promise<GolferPreferences & { saved: boolean }> => {
      try {
        const { data, error } = await sb()
          .from("golfer_preferences")
          .select("styles,difficulty,price_bands,max_drive_min,walkable")
          .maybeSingle();
        if (error) throw error;
        if (!data) return { ...DEFAULT_PREFERENCES, saved: false };
        const p = prefsRow.parse(data);
        return {
          styles: p.styles ?? [],
          difficulty: p.difficulty ?? null,
          price_bands: p.price_bands ?? [],
          max_drive_min: p.max_drive_min ?? null,
          walkable: p.walkable ?? false,
          saved: true,
        };
      } catch {
        return { ...DEFAULT_PREFERENCES, saved: false };
      }
    },
  });
}

export function useSaveGolferPreferences() {
  const qc = useQueryClient();
  const { session } = useAuth();
  return useMutation({
    mutationFn: async (prefs: GolferPreferences) => {
      if (!session) throw new Error("not signed in");
      const maxDrive = prefs.max_drive_min == null ? null : Math.max(10, Math.min(240, prefs.max_drive_min));
      const { error } = await sb()
        .from("golfer_preferences")
        .upsert(
          {
            user_id: session.user.id,
            styles: prefs.styles,
            difficulty: prefs.difficulty,
            price_bands: prefs.price_bands,
            max_drive_min: maxDrive,
            walkable: prefs.walkable,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "user_id" },
        );
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["golfer-preferences"] }),
  });
}

const rankRow = z.object({
  place_id: z.string(),
  slug: z.string(),
  name: z.string(),
  city: z.string().nullable().optional(),
  region: z.string().nullable().optional(),
  score: z.coerce.number(),
  drive_min_est: z.number().nullable().optional(),
  reasons: z.array(z.string()).nullable().optional(),
  is_featured: z.boolean().nullable().optional(),
});
export type RankedCourse = z.infer<typeof rankRow>;

export interface RankResult {
  /** At most one paid row, rendered ONLY in its labelled slot — never merged into `organic`. */
  featured: RankedCourse | null;
  /** Organic results in server order. */
  organic: RankedCourse[];
}

/**
 * Ranks courses near a location via RPC `rank_courses`. A mutation (not a
 * query): it's an on-demand action keyed by a location we never store or
 * cache. The featured row is split out client-side as well, so even a
 * misbehaving server can't slip it into the organic order.
 */
export function useRankCourses() {
  return useMutation({
    mutationFn: async (input: { lat: number; lng: number; prefs: GolferPreferences; limit?: number }): Promise<RankResult> => {
      const { data, error } = await sb().rpc("rank_courses", {
        lat: input.lat,
        lng: input.lng,
        max_drive_min: input.prefs.max_drive_min ?? 240,
        styles: input.prefs.styles,
        difficulty: input.prefs.difficulty,
        price_bands: input.prefs.price_bands,
        walkable: input.prefs.walkable,
        lim: input.limit ?? 20,
      });
      if (error) throw error;
      const rows = z.array(rankRow).parse(data ?? []);
      const featured = rows.find((r) => r.is_featured === true) ?? null;
      return { featured, organic: rows.filter((r) => r.is_featured !== true) };
    },
  });
}
