/**
 * Course conditions beyond golfer reports (architecture §4.5, §4.6):
 * satellite greenness, course-posted notices, and the AI summary of public
 * golfer notes. Golfer condition reports stay in data.ts (useConditions).
 */
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { sb } from "./data";
import { localDateString } from "./dates";

const greennessRow = z.object({
  observed_on: z.string(),
  ndvi: z.coerce.number(),
  status: z.enum(["green", "brown", "dormant"]),
});
export type GreennessPoint = z.infer<typeof greennessRow>;

/**
 * Weekly satellite greenness (NDVI from Sentinel-2) via RPC
 * `course_greenness_trend(place, weeks)`, oldest first. Derived — always
 * shown as an estimate.
 */
export function useGreennessTrend(placeId: string | undefined, weeks = 26) {
  return useQuery({
    queryKey: ["greenness", placeId, weeks],
    enabled: !!placeId,
    staleTime: 12 * 3600_000, // refreshed by a weekly batch
    queryFn: async (): Promise<GreennessPoint[]> => {
      try {
        const { data, error } = await sb().rpc("course_greenness_trend", { place: placeId, weeks });
        if (error) throw error;
        const parsed = z.array(greennessRow).safeParse(data ?? []);
        if (!parsed.success) return [];
        return [...parsed.data].sort((a, b) => a.observed_on.localeCompare(b.observed_on));
      } catch {
        return [];
      }
    },
  });
}

const noticeRow = z.object({
  id: z.string(),
  kind: z.string(),
  title: z.string(),
  body: z.string().nullable().optional(),
  starts_on: z.string(),
  ends_on: z.string().nullable().optional(),
  created_at: z.string().optional(),
});
export type CourseNotice = z.infer<typeof noticeRow>;

const todayIso = () => localDateString(new Date());

/**
 * Active notices the course has posted (`course_notices`). RLS already hides
 * rows that ended more than a day ago; we additionally drop anything ended
 * before today so a yesterday-ended notice doesn't read as current.
 */
export function useCourseNotices(placeId: string | undefined) {
  return useQuery({
    queryKey: ["course-notices", placeId],
    enabled: !!placeId,
    queryFn: async (): Promise<CourseNotice[]> => {
      try {
        const { data, error } = await sb()
          .from("course_notices")
          .select("id,kind,title,body,starts_on,ends_on,created_at")
          .eq("place_id", placeId)
          .order("starts_on", { ascending: true })
          .limit(20);
        if (error) throw error;
        const parsed = z.array(noticeRow).safeParse(data ?? []);
        if (!parsed.success) return [];
        const today = todayIso();
        return parsed.data.filter((n) => !n.ends_on || n.ends_on >= today);
      } catch {
        return [];
      }
    },
  });
}

const aspect = z
  .object({
    text: z.string(),
    tone: z.enum(["positive", "mixed", "negative"]),
  })
  .nullable()
  .optional();

const summaryRow = z.object({
  summary: z.string(),
  aspects: z
    .object({ views: aspect, vibe: aspect, crowds: aspect, pace: aspect })
    .partial()
    .nullable()
    .optional(),
  source_counts: z
    .object({
      notes: z.number().optional(),
      conditions: z.number().optional(),
      photos: z.number().optional(),
    })
    .partial()
    .nullable()
    .optional(),
  generated_at: z.string().nullable().optional(),
});
export type CourseSummary = z.infer<typeof summaryRow>;
export type SummaryAspectKey = "views" | "vibe" | "crowds" | "pace";

/** Per-course AI summary of PUBLIC golfer text (`course_summaries`); null below the 5-source floor. */
export function useCourseSummary(placeId: string | undefined) {
  return useQuery({
    queryKey: ["course-summary", placeId],
    enabled: !!placeId,
    staleTime: 12 * 3600_000,
    queryFn: async (): Promise<CourseSummary | null> => {
      try {
        const { data, error } = await sb()
          .from("course_summaries")
          .select("summary,aspects,source_counts,generated_at")
          .eq("place_id", placeId)
          .maybeSingle();
        if (error) throw error;
        if (!data) return null;
        const parsed = summaryRow.safeParse(data);
        return parsed.success ? parsed.data : null;
      } catch {
        return null;
      }
    },
  });
}
