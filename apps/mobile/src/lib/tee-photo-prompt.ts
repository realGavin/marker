/**
 * "On a tee? Add a tee photo" prompt (architecture §4.1 holes_near, §5.2).
 *
 * Rules (CLAUDE.md §6 — GPS only to prompt a tee photo, never to show distance):
 * - Opt-in, OFF by default, persisted; asked once with a clear explanation.
 * - Foreground only: the position watch runs only while the app is active
 *   and stops when it backgrounds. No background location permission.
 * - Balanced accuracy; `holes_near` is called only after the golfer has
 *   moved more than 30 m since the last lookup.
 * - At most one prompt per hole per day.
 * - The prompt names the hole and course, never a distance.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Location from "expo-location";
import { fetchHolesNear, type NearbyTee } from "./holes";
import { haversineKm } from "./decide";
import { localDateString } from "./dates";

const OPT_IN_KEY = "marker-tee-photo-prompt:v1";
const PROMPTED_KEY = "marker-tee-photo-prompted:v1";
const MOVE_THRESHOLD_M = 30;

export type OptInState = "unknown" | "unasked" | "on" | "off";

/** Local calendar day — "once per hole per day" means the golfer's day, not UTC's. */
const today = () => localDateString(new Date());

async function readOptIn(): Promise<OptInState> {
  try {
    const v = await AsyncStorage.getItem(OPT_IN_KEY);
    return v === "on" || v === "off" ? v : "unasked";
  } catch {
    return "unasked";
  }
}

async function alreadyPromptedToday(holeId: string): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem(PROMPTED_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    return map[holeId] === today();
  } catch {
    return false;
  }
}

async function markPrompted(holeId: string): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(PROMPTED_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    const d = today();
    // Keep only today's entries so this never grows.
    const next: Record<string, string> = {};
    for (const [k, v] of Object.entries(map)) if (v === d) next[k] = v;
    next[holeId] = d;
    await AsyncStorage.setItem(PROMPTED_KEY, JSON.stringify(next));
  } catch {
    /* worst case: a second prompt for the same hole */
  }
}

// Tiny pub/sub so the Profile toggle and the tabs-layout hook stay in sync
// without a context provider.
const listeners = new Set<(s: OptInState) => void>();

/** Persist the opt-in choice. Turning it on asks for foreground location; returns the resulting state. */
export async function setTeePhotoPromptOptIn(on: boolean): Promise<OptInState> {
  let state: OptInState = on ? "on" : "off";
  if (on) {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== "granted") state = "off";
  }
  try {
    await AsyncStorage.setItem(OPT_IN_KEY, state);
  } catch {
    /* keep the in-memory state anyway */
  }
  listeners.forEach((l) => l(state));
  return state;
}

/** Current opt-in state, live-updating. */
export function useTeePhotoOptIn(): OptInState {
  const [state, setState] = useState<OptInState>("unknown");
  useEffect(() => {
    let alive = true;
    readOptIn().then((s) => alive && setState(s));
    listeners.add(setState);
    return () => {
      alive = false;
      listeners.delete(setState);
    };
  }, []);
  return state;
}

export interface TeePrompt {
  holeId: string;
  placeId: string;
  slug: string;
  placeName: string;
  number: number;
}

/**
 * Mount once (tabs layout). Returns the opt-in state, the current prompt (if
 * any) and a dismiss function. Never exposes a distance.
 */
export function useTeePhotoPrompt(enabled: boolean) {
  const optIn = useTeePhotoOptIn();
  const [prompt, setPrompt] = useState<TeePrompt | null>(null);
  const lastLookup = useRef<{ lat: number; lng: number } | null>(null);
  const busy = useRef(false);

  const onPosition = useCallback(async (loc: Location.LocationObject) => {
    const { latitude: lat, longitude: lng } = loc.coords;
    const prev = lastLookup.current;
    if (prev && haversineKm(prev.lat, prev.lng, lat, lng) * 1000 <= MOVE_THRESHOLD_M) return;
    if (busy.current) return;
    busy.current = true;
    lastLookup.current = { lat, lng };
    try {
      const near: NearbyTee[] = await fetchHolesNear(lat, lng);
      const closest = near[0];
      if (!closest) return;
      if (await alreadyPromptedToday(closest.hole_id)) return;
      await markPrompted(closest.hole_id);
      setPrompt({
        holeId: closest.hole_id,
        placeId: closest.place_id,
        slug: closest.slug,
        placeName: closest.place_name,
        number: closest.number,
      });
    } catch {
      /* lookup failed: try again after the next 30 m move */
    } finally {
      busy.current = false;
    }
  }, []);

  useEffect(() => {
    if (!enabled || optIn !== "on") return;
    let sub: Location.LocationSubscription | null = null;
    let starting = false;
    let cancelled = false;

    const start = async () => {
      if (sub || starting || cancelled) return;
      starting = true;
      try {
        const perm = await Location.getForegroundPermissionsAsync();
        if (!perm.granted || cancelled) return;
        const s = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.Balanced, distanceInterval: MOVE_THRESHOLD_M, timeInterval: 15_000 },
          (loc) => {
            onPosition(loc);
          },
        );
        // The app may have backgrounded (or unmounted) while we awaited.
        if (cancelled || AppState.currentState !== "active") s.remove();
        else sub = s;
      } finally {
        starting = false;
      }
    };
    const stop = () => {
      sub?.remove();
      sub = null;
    };

    if (AppState.currentState === "active") start().catch(() => {});
    const appSub = AppState.addEventListener("change", (st) => {
      if (st === "active") start().catch(() => {});
      else stop();
    });
    return () => {
      cancelled = true;
      appSub.remove();
      stop();
    };
  }, [enabled, optIn, onPosition]);

  // Signed out (or opted out): drop any prompt already showing, so a guest
  // can't tap through to the sign-in-only tee-photo screen.
  useEffect(() => {
    if (!enabled || optIn !== "on") setPrompt(null);
  }, [enabled, optIn]);

  return { optIn, prompt, dismiss: () => setPrompt(null) };
}
