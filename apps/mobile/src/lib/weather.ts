/**
 * Weather from the National Weather Service (architecture §1, §4.5): free,
 * keyless, US-only, fetched on-device, nothing stored server-side.
 * points/{lat},{lng} → forecastHourly → the hour nearest the time asked for.
 */
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { env } from "./env";

const NWS = "https://api.weather.gov";

const headers = () => ({
  "User-Agent": env.nwsUserAgent,
  Accept: "application/geo+json",
});

const pointsSchema = z.object({
  properties: z.object({
    forecastHourly: z.string().url(),
    gridId: z.string(),
    gridX: z.number(),
    gridY: z.number(),
  }),
});

const hourlySchema = z.object({
  properties: z.object({
    periods: z.array(
      z.object({
        startTime: z.string(),
        endTime: z.string(),
        temperature: z.number(),
        temperatureUnit: z.string(),
        windSpeed: z.string().nullable().optional(),
        windDirection: z.string().nullable().optional(),
        probabilityOfPrecipitation: z.object({ value: z.number().nullable() }).nullable().optional(),
        shortForecast: z.string(),
      }),
    ),
  }),
});
type Period = z.infer<typeof hourlySchema>["properties"]["periods"][number];

export interface HourForecast {
  /** ISO start of the forecast hour. */
  at: string;
  tempF: number;
  windMph: number | null;
  windDirection: string | null;
  precipPct: number | null;
  shortForecast: string;
}

// In-memory caches (per app session). Points → gridpoint rarely changes, so
// it's cached for the session; hourly forecasts per gridpoint for 30 min.
const pointsCache = new Map<string, { gridKey: string; hourlyUrl: string }>();
const hourlyCache = new Map<string, { fetchedAt: number; periods: Period[] }>();
const HOURLY_TTL_MS = 30 * 60_000;

/** NWS rejects more than 4 decimals; 3 (~100 m) also lets nearby lookups share a cache entry. */
const coordKey = (lat: number, lng: number) => `${lat.toFixed(3)},${lng.toFixed(3)}`;

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: headers() });
  if (!res.ok) throw new Error(`nws_${res.status}`);
  return res.json();
}

async function hourlyPeriods(lat: number, lng: number): Promise<Period[]> {
  const ck = coordKey(lat, lng);
  let point = pointsCache.get(ck);
  if (!point) {
    const p = pointsSchema.parse(await getJson(`${NWS}/points/${lat.toFixed(4)},${lng.toFixed(4)}`)).properties;
    point = { gridKey: `${p.gridId}/${p.gridX},${p.gridY}`, hourlyUrl: p.forecastHourly };
    pointsCache.set(ck, point);
  }
  const cached = hourlyCache.get(point.gridKey);
  if (cached && Date.now() - cached.fetchedAt < HOURLY_TTL_MS) return cached.periods;
  const periods = hourlySchema.parse(await getJson(point.hourlyUrl)).properties.periods;
  hourlyCache.set(point.gridKey, { fetchedAt: Date.now(), periods });
  return periods;
}

/** "5 to 10 mph" → 10; "8 mph" → 8; unparseable → null. */
function parseWindMph(s: string | null | undefined): number | null {
  if (!s) return null;
  const nums = s.match(/\d+/g);
  if (!nums?.length) return null;
  return Number(nums[nums.length - 1]);
}

/**
 * The forecast hour containing (or nearest to) `at`. Null when `at` falls
 * outside the forecast window (NWS hourly runs ~6–7 days ahead), so callers
 * can say "forecast not out yet" instead of showing the wrong hour.
 */
export async function forecastAt(lat: number, lng: number, at: Date): Promise<HourForecast | null> {
  const periods = await hourlyPeriods(lat, lng);
  const t = at.getTime();
  let best: Period | null = null;
  let bestGap = Infinity;
  for (const p of periods) {
    const s = new Date(p.startTime).getTime();
    const e = new Date(p.endTime).getTime();
    const gap = t >= s && t < e ? 0 : Math.min(Math.abs(t - s), Math.abs(t - e));
    if (gap < bestGap) {
      bestGap = gap;
      best = p;
    }
  }
  if (!best || bestGap > 90 * 60_000) return null;
  const tempF =
    best.temperatureUnit.toUpperCase() === "C" ? Math.round((best.temperature * 9) / 5 + 32) : best.temperature;
  return {
    at: best.startTime,
    tempF,
    windMph: parseWindMph(best.windSpeed),
    windDirection: best.windDirection ?? null,
    precipPct: best.probabilityOfPrecipitation?.value ?? null,
    shortForecast: best.shortForecast,
  };
}

/**
 * Hook form. `at` null = now. Keyed to the hour so a re-render doesn't refetch;
 * fails soft (null) — outside the US, offline, or an NWS hiccup just hides the card.
 */
export function useForecast(lat: number | undefined, lng: number | undefined, at: Date | null) {
  const hourKey = at ? Math.floor(at.getTime() / 3600_000) : "now";
  return useQuery({
    queryKey: ["nws-forecast", lat != null && lng != null ? coordKey(lat, lng) : null, hourKey],
    enabled: lat != null && lng != null && !(lat === 0 && lng === 0),
    staleTime: HOURLY_TTL_MS,
    retry: false,
    queryFn: async (): Promise<HourForecast | null> => {
      try {
        return await forecastAt(lat!, lng!, at ?? new Date());
      } catch {
        return null;
      }
    },
  });
}
