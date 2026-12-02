/**
 * Hole-by-hole data (architecture §4.1, §4.2, §4.4): holes, best still
 * views, hole ratings, and the "on a tee" lookup for the photo prompt.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { sb } from "./data";
import { useAuth } from "../providers/auth";

const latLng = z.object({ lat: z.number(), lng: z.number() });

const holeSchema = z.object({
  id: z.string(),
  number: z.number().int(),
  par: z.number().int().nullable().optional(),
  handicap: z.number().int().nullable().optional(),
  lengthYds: z.number().nullable().optional(),
  lengthSource: z.string().nullable().optional(),
  /** Tee minus green, feet; + = tee above green. Derived from terrain. */
  elevChangeFt: z.number().nullable().optional(),
  tee: latLng.nullable().optional(),
  green: latLng.nullable().optional(),
  tees: z
    .array(
      z.object({
        name: z.string(),
        color: z.string().nullable().optional(),
        yards: z.number().nullable().optional(),
      }),
    )
    .nullable()
    .optional(),
  rating: z.object({ avg: z.number(), count: z.number() }).nullable().optional(),
});

export type CourseHole = z.infer<typeof holeSchema>;

/** Length measured off the mapped hole line rather than read from a scorecard → shown with "≈". */
export const isLengthDerived = (h: CourseHole) => h.lengthSource === "geometry";

/** "Tee 46 ft above green" / "Green 12 ft above tee" / "Level"; null when unknown. Derived. */
export function elevationPhrase(ft: number | null | undefined): string | null {
  if (ft == null || !Number.isFinite(ft)) return null;
  const r = Math.round(ft);
  if (Math.abs(r) < 3) return "Tee and green about level";
  return r > 0 ? `Tee ${r} ft above green` : `Green ${-r} ft above tee`;
}

/** Compact "+46 ft" / "−12 ft" for list rows (positive = downhill to the green). */
export function elevationShort(ft: number | null | undefined): string | null {
  if (ft == null || !Number.isFinite(ft)) return null;
  const r = Math.round(ft);
  if (Math.abs(r) < 3) return "Level";
  return r > 0 ? `${r} ft down` : `${-r} ft up`;
}

/** Ordered holes for a course via RPC `course_holes(place)`. Empty when the course has no mapped holes. */
export function useCourseHoles(placeId: string | undefined) {
  return useQuery({
    queryKey: ["course-holes", placeId],
    enabled: !!placeId,
    staleTime: 6 * 3600_000, // ETL data; changes between batch loads only
    queryFn: async (): Promise<CourseHole[]> => {
      try {
        const { data, error } = await sb().rpc("course_holes", { place: placeId });
        if (error) throw error;
        const parsed = z.array(holeSchema).safeParse(data ?? []);
        if (!parsed.success) return [];
        return [...parsed.data].sort((a, b) => a.number - b.number);
      } catch {
        return []; // hide the holes UI rather than error
      }
    },
  });
}

const viewSchema = z.object({
  hole_id: z.string().nullable(),
  kind: z.enum(["tee_ahead", "tee_left", "tee_right", "overview"]),
  source: z.string(),
  asset_url: z.string(),
});
export type HoleView = z.infer<typeof viewSchema>;
export type HoleViewKind = HoleView["kind"];

/** Key for looking up a still: `${holeId or "course"}:${kind}`. Plain object, not a Map (the query cache persists as JSON). */
export const viewKey = (holeId: string | null, kind: HoleViewKind) => `${holeId ?? "course"}:${kind}`;

/** Best still per (hole, kind) from the `best_hole_views` view (photo > drone > AI render). */
export function useBestHoleViews(placeId: string | undefined) {
  return useQuery({
    queryKey: ["best-hole-views", placeId],
    enabled: !!placeId,
    staleTime: 3600_000,
    queryFn: async (): Promise<Record<string, HoleView>> => {
      try {
        const { data, error } = await sb()
          .from("best_hole_views")
          .select("hole_id,kind,source,asset_url")
          .eq("place_id", placeId);
        if (error) throw error;
        const out: Record<string, HoleView> = {};
        for (const row of data ?? []) {
          const v = viewSchema.safeParse(row);
          if (v.success) out[viewKey(v.data.hole_id, v.data.kind)] = v.data;
        }
        return out;
      } catch {
        return {};
      }
    },
  });
}

export interface HoleRatingStat {
  hole_id: string;
  avg_rating: number; // 0-20, same scale as place_logs.rating
  rating_count: number;
}

/** Community hole ratings from `hole_rating_stats` (rows only exist at ≥3 ratings). Keyed by hole id. */
export function useHoleRatingStats(holeIds: string[]) {
  const key = holeIds.join(",");
  return useQuery({
    queryKey: ["hole-rating-stats", key],
    enabled: holeIds.length > 0,
    queryFn: async (): Promise<Record<string, HoleRatingStat>> => {
      try {
        const { data, error } = await sb()
          .from("hole_rating_stats")
          .select("hole_id,avg_rating,rating_count")
          .in("hole_id", holeIds);
        if (error) throw error;
        const out: Record<string, HoleRatingStat> = {};
        for (const r of (data ?? []) as Array<{ hole_id: string; avg_rating: number | string; rating_count: number }>) {
          out[r.hole_id] = { hole_id: r.hole_id, avg_rating: Number(r.avg_rating), rating_count: r.rating_count };
        }
        return out;
      } catch {
        return {};
      }
    },
  });
}

/** The caller's own hole ratings for a set of holes (RLS: own rows only). Keyed by hole id. */
export function useMyHoleRatings(holeIds: string[]) {
  const { session } = useAuth();
  const key = holeIds.join(",");
  return useQuery({
    queryKey: ["my-hole-ratings", session?.user.id, key],
    enabled: !!session && holeIds.length > 0,
    queryFn: async (): Promise<Record<string, number>> => {
      try {
        const { data, error } = await sb().from("hole_ratings").select("hole_id,rating").in("hole_id", holeIds);
        if (error) throw error;
        const out: Record<string, number> = {};
        for (const r of (data ?? []) as Array<{ hole_id: string; rating: number }>) out[r.hole_id] = r.rating;
        return out;
      } catch {
        return {};
      }
    },
  });
}

/** Upserts (or with rating null, deletes) the caller's rating for one hole. */
export function useRateHole() {
  const qc = useQueryClient();
  const { session } = useAuth();
  return useMutation({
    mutationFn: async (input: { holeId: string; rating: number | null }) => {
      if (!session) throw new Error("not signed in");
      if (input.rating == null) {
        const { error } = await sb().from("hole_ratings").delete().eq("hole_id", input.holeId);
        if (error) throw error;
        return;
      }
      const { error } = await sb()
        .from("hole_ratings")
        .upsert(
          { user_id: session.user.id, hole_id: input.holeId, rating: input.rating, updated_at: new Date().toISOString() },
          { onConflict: "user_id,hole_id" },
        );
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["my-hole-ratings"] });
      qc.invalidateQueries({ queryKey: ["hole-rating-stats"] });
      qc.invalidateQueries({ queryKey: ["my-rewards"] });
    },
  });
}

const nearSchema = z.object({
  hole_id: z.string(),
  place_id: z.string(),
  slug: z.string(),
  place_name: z.string(),
  number: z.number().int(),
  distance_m: z.number(),
});
export type NearbyTee = z.infer<typeof nearSchema>;

/**
 * Tee boxes near a position via RPC `holes_near` (authenticated only). Used
 * solely to decide whether to offer a tee photo — `distance_m` is for picking
 * the closest tee and must never be displayed (no rangefinder, CLAUDE.md §6).
 */
export async function fetchHolesNear(lat: number, lng: number, radiusM = 60): Promise<NearbyTee[]> {
  const { data, error } = await sb().rpc("holes_near", { lat, lng, radius_m: radiusM });
  if (error) throw error;
  const parsed = z.array(nearSchema).safeParse(data ?? []);
  if (!parsed.success) return [];
  return [...parsed.data].sort((a, b) => a.distance_m - b.distance_m);
}
