/**
 * Weather from the National Weather Service (architecture §1, §4.5): free,
 * keyless, US-only, fetched on-device, nothing stored server-side.
 * points/{lat},{lng} provides the daily outlook and hourly tee-time forecast.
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
    forecast: z.string().url().optional(),
    timeZone: z.string().optional(),
    gridId: z.string(),
    gridX: z.number(),
    gridY: z.number(),
  }),
});

const forecastSchema = z.object({
  properties: z.object({
    periods: z.array(
      z.object({
        startTime: z.string().datetime({ offset: true }),
        endTime: z.string().datetime({ offset: true }),
        isDaytime: z.boolean().optional(),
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
type Period = z.infer<typeof forecastSchema>["properties"]["periods"][number];

export interface HourForecast {
  /** ISO start of the forecast hour. */
  at: string;
  tempF: number;
  windMph: number | null;
  windDirection: string | null;
  precipPct: number | null;
  shortForecast: string;
  isDaytime?: boolean;
}

// In-memory caches (per app session). Points → gridpoint rarely changes, so
// it's cached for the session; forecast periods per URL for 30 minutes.
type Point = z.infer<typeof pointsSchema>["properties"];
const pointsCache = new Map<string, Point>();
const periodCache = new Map<string, { fetchedAt: number; periods: Period[] }>();
const FORECAST_TTL_MS = 30 * 60_000;

/** NWS rejects more than 4 decimals; 3 (~100 m) also lets nearby lookups share a cache entry. */
const coordKey = (lat: number, lng: number) => `${lat.toFixed(3)},${lng.toFixed(3)}`;

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: headers() });
  if (!res.ok) throw new Error(`nws_${res.status}`);
  return res.json();
}

async function forecastPoint(lat: number, lng: number): Promise<Point> {
  const key = coordKey(lat, lng);
  const cached = pointsCache.get(key);
  if (cached) return cached;
  const reply = await getJson(`${NWS}/points/${lat.toFixed(4)},${lng.toFixed(4)}`);
  const point = pointsSchema.parse(reply).properties;
  pointsCache.set(key, point);
  return point;
}

async function forecastPeriods(url: string): Promise<Period[]> {
  const cached = periodCache.get(url);
  if (cached && Date.now() - cached.fetchedAt < FORECAST_TTL_MS) return cached.periods;
  const periods = forecastSchema.parse(await getJson(url)).properties.periods;
  periodCache.set(url, { fetchedAt: Date.now(), periods });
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
function toHour(period: Period): HourForecast {
  const tempF =
    period.temperatureUnit.toUpperCase() === "C"
      ? Math.round((period.temperature * 9) / 5 + 32)
      : period.temperature;
  return {
    at: period.startTime,
    tempF,
    windMph: parseWindMph(period.windSpeed),
    windDirection: period.windDirection ?? null,
    precipPct: period.probabilityOfPrecipitation?.value ?? null,
    shortForecast: period.shortForecast,
    isDaytime: period.isDaytime,
  };
}

function closestPeriod(periods: Period[], time: number): Period | null {
  const current = periods.find((p) => Date.parse(p.startTime) <= time && time < Date.parse(p.endTime));
  if (current) return current;
  let best: Period | null = null;
  let bestGap = 90 * 60_000;
  for (const period of periods) {
    const gap = Math.min(Math.abs(time - Date.parse(period.startTime)), Math.abs(time - Date.parse(period.endTime)));
    if (gap >= bestGap) continue;
    bestGap = gap;
    best = period;
  }
  return best;
}

export async function forecastAt(lat: number, lng: number, at: Date): Promise<HourForecast | null> {
  const point = await forecastPoint(lat, lng);
  const periods = await forecastPeriods(point.forecastHourly);
  const period = closestPeriod(periods, at.getTime());
  return period ? toHour(period) : null;
}

function forecastCoords(lat: number | undefined, lng: number | undefined) {
  return lat != null && lng != null && (lat !== 0 || lng !== 0) ? coordKey(lat, lng) : null;
}

type DayForecast = {
  date: string;
  outlook: HourForecast | null;
  ended: boolean;
};

const DAY_MS = 24 * 60 * 60_000;

function courseCalendarTime(now: Date, periods: Period[], timeZone?: string) {
  if (timeZone) {
    try {
      const fields = new Intl.DateTimeFormat("en-US", {
        timeZone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", hourCycle: "h23",
      }).formatToParts(now);
      const read = (type: Intl.DateTimeFormatPartTypes) => Number(fields.find((field) => field.type === type)?.value);
      return new Date(Date.UTC(read("year"), read("month") - 1, read("day"), read("hour")));
    } catch {
      // Fall back to the forecast's local offset when the named zone is unavailable.
    }
  }
  const active = periods.find((period) => Date.parse(period.startTime) <= +now && +now < Date.parse(period.endTime));
  const reference = active?.startTime ?? periods[0]?.startTime;
  if (!reference) return now;
  const wallTime = Date.parse(`${reference.slice(0, 19)}Z`);
  return new Date(+now + wallTime - Date.parse(reference));
}

function daytimeWeek(periods: Period[], now: Date, timeZone?: string): DayForecast[] {
  // Count calendar dates in a UTC representation of the course's local clock,
  // so the labels stay consecutive over daylight saving changes.
  const local = courseCalendarTime(now, periods, timeZone);
  const start = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const nowMs = now.getTime();

  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(start + index * DAY_MS).toISOString().slice(0, 10);
    const periodsOnDate = periods.filter((period) => period.startTime.startsWith(date));
    const daytime = periodsOnDate.find((period) => period.isDaytime === true && Date.parse(period.endTime) > nowMs);
    const ended = index === 0 && !daytime && (
      periodsOnDate.some((period) => period.isDaytime === true && Date.parse(period.endTime) <= nowMs)
      || local.getUTCHours() >= 18
    );
    return { date, outlook: daytime ? toHour(daytime) : null, ended };
  });
}

export function useCourseWeather(lat: number | undefined, lng: number | undefined, expanded: boolean) {
  const key = forecastCoords(lat, lng);
  return useQuery({
    queryKey: ["nws-course-days", key],
    enabled: expanded && key !== null,
    retry: false,
    staleTime: 60_000,
    refetchInterval: 60_000,
    queryFn: async () => {
      const point = await forecastPoint(lat!, lng!);
      const periods = point.forecast ? await forecastPeriods(point.forecast) : [];
      return periods.length > 0 ? daytimeWeek(periods, new Date(), point.timeZone) : [];
    },
  });
}

export function forecastTime(iso: string, options: Intl.DateTimeFormatOptions, timeZone?: string) {
  // NWS timestamps include a local UTC offset. Without a named timezone,
  // format the wall-clock part of the timestamp instead of the phone's zone.
  return timeZone
    ? new Date(iso).toLocaleString([], { ...options, timeZone })
    : new Date(`${iso.slice(0, 19)}Z`).toLocaleString([], { ...options, timeZone: "UTC" });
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
    staleTime: FORECAST_TTL_MS,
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
