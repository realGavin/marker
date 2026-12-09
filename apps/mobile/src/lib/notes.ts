/**
 * "Share my note in the course summary" (architecture §4.6): the golfer's
 * round note (`place_logs.note`) may feed the per-course AI summary only when
 * they set `place_logs.note_public = true`. Default false; never inferred.
 *
 * Kept out of useMyLogs/useUpsertLog on purpose: useUpsertLog is a full-row
 * upsert used from several screens, and routing this flag through it would
 * let any of them silently reset it.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { sb } from "./data";
import { useAuth } from "../providers/auth";

export function useNotePublic(placeId: string | undefined) {
  const { session } = useAuth();
  return useQuery({
    queryKey: ["note-public", session?.user.id, placeId],
    enabled: !!session && !!placeId,
    queryFn: async (): Promise<boolean> => {
      try {
        const { data, error } = await sb()
          .from("place_logs")
          .select("note_public")
          .eq("place_id", placeId)
          .maybeSingle();
        if (error) throw error;
        return (data as { note_public?: boolean } | null)?.note_public === true;
      } catch {
        return false;
      }
    },
  });
}

/** Sets the flag on the caller's existing log row for this course (no-op if there's no row yet). */
export function useSetNotePublic() {
  const qc = useQueryClient();
  const { session } = useAuth();
  return useMutation({
    mutationFn: async (input: { placeId: string; isPublic: boolean }) => {
      if (!session) throw new Error("not signed in");
      const { error } = await sb()
        .from("place_logs")
        .update({ note_public: input.isPublic })
        .eq("user_id", session.user.id)
        .eq("place_id", input.placeId);
      if (error) throw error;
    },
    onSuccess: (_d, v) => qc.invalidateQueries({ queryKey: ["note-public", session?.user.id, v.placeId] }),
  });
}
