/**
 * Booking-channel catalogue (architecture §4.7). Partners handle the booking:
 * Marker only ever links out to a URL that is STORED for the course in
 * `booking_channels` (detected from the course's own site, set by the course,
 * or supplied by a partner). Nothing here can build a URL from scratch — a
 * channel with no stored URL is simply not shown.
 */
export const BOOKING_CHANNEL_KEYS = [
  "golfnow",
  "supreme_golf",
  "teeitup",
  "foreup",
  "chronogolf",
  "lightspeed",
  "ezlinks",
  "course_site",
] as const;
export type BookingChannelKey = (typeof BOOKING_CHANNEL_KEYS)[number];

export interface BookingChannelDef {
  key: BookingChannelKey;
  /** Partner display name, used in "Booking handled by {label}". */
  label: string;
  /** Ionicons name. */
  icon: string;
  /**
   * Turns the stored URL into the URL we open. Only ever adds query params to
   * the stored URL (public affiliate params; a tee date where the partner is
   * known to accept one). Returns null when the stored URL isn't an http(s)
   * URL, so the row is dropped rather than opening something odd.
   */
  buildUrl: (storedUrl: string, teeTimeIso?: string) => string | null;
}

/**
 * Query-param name for the GolfNow affiliate id.
 * TODO(integrator): confirm against the GolfNow affiliate agreement before
 * launch; until EXPO_PUBLIC_GOLFNOW_AFFILIATE_ID is set nothing is appended.
 */
export const GOLFNOW_AFFILIATE_PARAM = "affiliate";

/** Appends `key=value` to a URL string, before any #fragment. Pure string work (no URL global needed). */
export function appendQueryParam(url: string, key: string, value: string): string {
  const hashAt = url.indexOf("#");
  const base = hashAt >= 0 ? url.slice(0, hashAt) : url;
  const hash = hashAt >= 0 ? url.slice(hashAt) : "";
  // Don't double-append if the stored URL already carries the param.
  const already = new RegExp(`[?&]${key}=`).test(base);
  if (already) return url;
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}${encodeURIComponent(key)}=${encodeURIComponent(value)}${hash}`;
}

const isHttp = (u: string) => /^https?:\/\//i.test(u.trim());

/**
 * Builds the catalogue. The affiliate id is passed in (the app reads it from
 * its public env) rather than read here, so this module stays a pure config
 * module with no runtime-environment assumptions.
 *
 * `teeTimeIso` is accepted by every builder so callers have one shape, but no
 * channel currently appends it: none of the partners' public deep-link date
 * formats are confirmed, and a guessed parameter is worse than none.
 */
export function createBookingCatalogue(opts: { golfnowAffiliateId?: string | null } = {}): BookingChannelDef[] {
  const passthrough = (storedUrl: string) => (isHttp(storedUrl) ? storedUrl.trim() : null);
  const affiliateId = opts.golfnowAffiliateId?.trim() || null;
  return [
    {
      key: "golfnow",
      label: "GolfNow",
      icon: "calendar-outline",
      buildUrl: (storedUrl) => {
        const url = passthrough(storedUrl);
        if (!url) return null;
        return affiliateId ? appendQueryParam(url, GOLFNOW_AFFILIATE_PARAM, affiliateId) : url;
      },
    },
    { key: "supreme_golf", label: "Supreme Golf", icon: "calendar-outline", buildUrl: passthrough },
    { key: "teeitup", label: "TeeItUp", icon: "calendar-outline", buildUrl: passthrough },
    { key: "foreup", label: "foreUP", icon: "calendar-outline", buildUrl: passthrough },
    { key: "chronogolf", label: "Chronogolf", icon: "calendar-outline", buildUrl: passthrough },
    { key: "lightspeed", label: "Lightspeed Golf", icon: "calendar-outline", buildUrl: passthrough },
    { key: "ezlinks", label: "EZLinks", icon: "calendar-outline", buildUrl: passthrough },
    { key: "course_site", label: "the course", icon: "globe-outline", buildUrl: passthrough },
  ];
}

/** Display name for a row title (course_site reads "Course website" as a title, "the course" in running copy). */
export function bookingRowTitle(def: BookingChannelDef): string {
  return def.key === "course_site" ? "Course website" : def.label;
}
