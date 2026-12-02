/**
 * Course analytics events (architecture §4.10): `track_course_event(place,
 * kind, channel)`. Aggregate counts only — no user ids stored; the server
 * dedupes per user/place/kind/day. Fire-and-forget: never awaited, never
 * surfaces an error, never blocks a tap.
 */
import { getSupabase } from "./supabase";

export type CourseEventKind = "view" | "save" | "booking_click" | "tour_view";

export function trackCourseEvent(placeId: string | undefined, kind: CourseEventKind, channel = ""): void {
  if (!placeId) return;
  const s = getSupabase();
  if (!s) return;
  try {
    // A PostgREST builder only executes once .then() is attached.
    s.rpc("track_course_event", { place: placeId, kind, channel }).then(
      () => {},
      () => {},
    );
  } catch {
    /* analytics must never break the app */
  }
}
