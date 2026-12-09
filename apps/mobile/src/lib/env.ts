/**
 * Public runtime config. EXPO_PUBLIC_* vars are compiled into the app bundle —
 * only ever put publishable values here (the Supabase anon key is designed to
 * be public; real protection is RLS). Secrets live server-side only.
 */
export const env = {
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL ?? "",
  supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "",
  /** Marker-hosted vector tiles by default. Local development can override the URL. */
  tileUrl:
    process.env.EXPO_PUBLIC_TILE_URL?.trim() ||
    "https://marker-tiles.shuozeng21.workers.dev/basemap-us/{z}/{x}/{y}.mvt",
  /** Optional self-hosted USGS/NAIP-derived XYZ tiles for the Explore aerial view. */
  exploreAerialTileUrl: process.env.EXPO_PUBLIC_EXPLORE_AERIAL_TILE_URL ?? "",
  /** Aerial photo endpoint; {slug} is replaced per place. Empty = no photos. */
  photoUrl: process.env.EXPO_PUBLIC_PHOTO_URL ?? "",
  /**
   * Tile-worker origin (architecture §2/§7), e.g. https://marker-tiles.example.workers.dev.
   * Serves /viewer/, /scenes/, /views/ and /ugc/. Empty = no 3D viewer or hole images.
   */
  tileBase: (process.env.EXPO_PUBLIC_TILE_BASE ?? "").replace(/\/+$/, ""),
  /** Public GolfNow affiliate id (not a secret); empty = no affiliate param appended. */
  golfnowAffiliateId: process.env.EXPO_PUBLIC_GOLFNOW_AFFILIATE_ID ?? "",
  /** User-Agent sent to api.weather.gov, which asks clients to identify themselves. */
  nwsUserAgent: process.env.EXPO_PUBLIC_NWS_USER_AGENT || "MarkerGolf/2.0 (weather lookup)",
};

/** Aerial photo URL for a place, or null when photos aren't configured. */
export function photoUrl(slug: string): string | null {
  return env.photoUrl ? env.photoUrl.replace("{slug}", slug) : null;
}

export const isBackendConfigured =
  env.supabaseUrl.startsWith("https://") && env.supabaseAnonKey.length > 20;
