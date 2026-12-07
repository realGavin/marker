import type { TripDay, TripItinerary, TripStop } from "./data";

export const MAX_TRIP_DAYS = 14;
export const MAX_DAY_STOPS = 8;

export function appendTripStop(days: TripDay[], stop: TripStop): TripDay[] | null {
  const last = days.at(-1);
  if (last && last.places.length < MAX_DAY_STOPS) {
    return [...days.slice(0, -1), { ...last, places: [...last.places, stop] }];
  }
  if (days.length >= MAX_TRIP_DAYS) return null;
  return [...days, { day: days.length + 1, note: "", places: [stop] }];
}

export function moveTripStop(days: TripDay[], dayIndex: number, stopIndex: number, direction: -1 | 1): TripDay[] {
  const day = days[dayIndex];
  const stop = day?.places[stopIndex];
  if (!day || !stop) return days;
  const target = stopIndex + direction;
  const crossesDay = target < 0 || target >= day.places.length;
  const destination = crossesDay ? dayIndex + direction : dayIndex;
  const nextDay = days[destination];
  if (!nextDay || (crossesDay && nextDay.places.length >= MAX_DAY_STOPS)) return days;
  const insertion = crossesDay ? (direction < 0 ? nextDay.places.length : 0) : target;
  const next = days.map(d => ({ ...d, places: [...d.places] }));
  next[dayIndex]!.places.splice(stopIndex, 1);
  next[destination]!.places.splice(insertion, 0, stop);
  return next;
}

export function sameTripStops(expected: TripItinerary, stored: TripItinerary): boolean {
  return expected.days.length === stored.days.length && expected.days.every((day, i) => {
    const actual = stored.days[i];
    return actual?.day === day.day && actual.places.length === day.places.length &&
      day.places.every((stop, j) => stop.id === actual.places[j]?.id);
  });
}

// Preview a single swap that reduces straight-line distance between consecutive stops.
// Day sizes and locked slots stay fixed. The first and last stops may move if unlocked.
export function shorterItinerary(
  itinerary: TripItinerary,
  locks: readonly string[],
  distance: (a: TripStop, b: TripStop) => number,
) {
  const stops = itinerary.days.flatMap(day => day.places);
  let best: { a: number; b: number; saving: number } | undefined;
  for (let a = 0; a < stops.length - 1; a++) {
    if (locks.includes(stops[a]!.id)) continue;
    for (let b = a + 1; b < stops.length; b++) {
      if (locks.includes(stops[b]!.id)) continue;
      const swapped = (i: number) => stops[i === a ? b : i === b ? a : i]!;
      let saving = 0;
      for (const i of new Set([a - 1, a, b - 1, b])) {
        if (i < 0 || i + 1 >= stops.length) continue;
        saving += distance(stops[i]!, stops[i + 1]!) - distance(swapped(i), swapped(i + 1));
      }
      if (saving > (best?.saving ?? 1)) best = { a, b, saving };
    }
  }
  if (!best) return null;
  const first = stops[best.a]!, second = stops[best.b]!;
  [stops[best.a], stops[best.b]] = [second, first];
  let index = 0;
  const days = itinerary.days.map(day => ({
    ...day, seasonNote: undefined,
    places: day.places.map(() => {
      const { nextHopKm, why, ...course } = stops[index++]!;
      return course;
    }),
  }));
  return { first, second, saving:best.saving, itinerary:{summary:"",days} };
}
