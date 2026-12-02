/**
 * Tee-time booking links (architecture §4.7). Partners handle the booking;
 * we only open the course's STORED channel URLs. A channel with no stored URL
 * (or one the catalogue doesn't know) is never shown.
 */
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { createBookingCatalogue, type BookingChannelDef } from "@marker/skin-golf";
import { sb } from "./data";
import { env } from "./env";

/** The golf config's channel catalogue, with the public affiliate id from env. */
export const bookingCatalogue: BookingChannelDef[] = createBookingCatalogue({
  golfnowAffiliateId: env.golfnowAffiliateId,
});

const row = z.object({ channel: z.string(), url: z.string().nullable() });

export interface BookingLink {
  def: BookingChannelDef;
  /** The stored URL as-is; build the outbound URL with `def.buildUrl(url, teeTimeIso)` at tap time. */
  url: string;
}

/** A course's booking channels from `booking_channels`, in catalogue order. */
export function useBookingChannels(placeId: string | undefined) {
  return useQuery({
    queryKey: ["booking-channels", placeId],
    enabled: !!placeId,
    staleTime: 6 * 3600_000,
    queryFn: async (): Promise<Array<{ channel: string; url: string }>> => {
      try {
        const { data, error } = await sb().from("booking_channels").select("channel,url").eq("place_id", placeId);
        if (error) throw error;
        const parsed = z.array(row).safeParse(data ?? []);
        if (!parsed.success) return [];
        return parsed.data
          .filter((r): r is { channel: string; url: string } => !!r.url && r.url.trim().length > 0)
          .map((r) => ({ channel: r.channel, url: r.url }));
      } catch {
        return [];
      }
    },
  });
}

/** Joins stored rows to the catalogue; drops unknown channels and URLs the builder rejects. */
export function bookingLinks(rows: Array<{ channel: string; url: string }> | undefined): BookingLink[] {
  if (!rows?.length) return [];
  const byKey = new Map(rows.map((r) => [r.channel, r.url]));
  return bookingCatalogue
    .filter((def) => byKey.has(def.key))
    .map((def) => ({ def, url: byKey.get(def.key)! }))
    .filter((l) => l.def.buildUrl(l.url) !== null);
}
