import React, { useEffect, useMemo, useRef, useState, useDeferredValue } from "react";
import { AccessibilityInfo, FlatList, Keyboard, Pressable, StyleSheet, View, Alert, Linking } from "react-native";
import { Text, TextInput } from "./Typography";
import {
  Camera,
  GeoJSONSource,
  Layer,
  Map as MapLibreMap,
  type CameraRef,
  type GeoJSONSourceRef,
} from "@maplibre/maplibre-react-native";
import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import { useMarkCoursePlayed } from "./PlayedStatus";
import { ExploreMapListSheet } from "./ExploreMapListSheet";
import {
  emptyMapFilters, ExploreMapFiltersSheet, mapFilterCount, type MapFilterGroup, type MapFilters,
} from "./ExploreMapFiltersSheet";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Location from "expo-location";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { skin } from "../skin";
import { colors, spacing, type, tripColors } from "./theme";
import { scoreColor } from "./ConditionScore";
import { buildExploreMapStyle } from "../lib/map-style";
import { env } from "../lib/env";
import { formatRating, pins, pinsGeoJSON, nearestWithin, searchAll, countByTag, toGeoJSON, type Pin, type SearchResult } from "../lib/pins";
import {
  useMyLogs,
  useProfile,
  usePlace,
  useRatedPlaces,
  useFlaggedPlaces,
  type FlaggedPlace,
} from "../lib/data";
import { TripPhoto } from "./TripPhoto";
import { estimateDriveMinutes } from "../lib/decide";
import { useAuth, useRequireSignIn } from "../providers/auth";
import { SaveSheet } from "./SaveSheet";

const NEARBY_LIST_RADIUS_KM = 80;

const US_CENTER: [number, number] = [-98.5, 39.8];

/** Rating stored as 0–20 (half steps); shown as 0–10. Matches log.tsx / place page. */
const shownRating = formatRating;

/** Always render condition labels from the skin — the engine never names one. */
const conditionLabel = (kind: string): string =>
  skin.conditionKinds.find((k) => k.key === kind)?.label ?? kind;

/** Compact star + numeral, matching the readout used in log.tsx rows. */
function RatingReadout({ avg, onMap = false }: { avg: number; onMap?: boolean }) {
  return (
    <View style={styles.rating}>
      <Ionicons name="star" size={13} color={colors.accent} />
      <Text style={[type.caption, { color: onMap ? "#FFFFFF" : colors.textPrimary }]}>{shownRating(avg)}</Text>
    </View>
  );
}

/**
 * Small warning glyph plus the poor-report count for a place worth flagging —
 * a 2-report flag should never read like an established fact, so the count
 * rides along rather than a bare glyph. Sourced entirely from
 * useFlaggedPlaces(), so it costs nothing beyond the one app-wide
 * flagged-places fetch. Renders nothing for the overwhelming majority of
 * places, which have no flag at all.
 */
function FlaggedIndicator({ flag, onMap = false }: { flag: FlaggedPlace; onMap?: boolean }) {
  return (
    <View style={styles.conditionIndicator}>
      <Ionicons name="warning" size={13} color={onMap ? "#FFD6A4" : scoreColor("poor")} />
      <Text style={[type.caption, { color: onMap ? "#FFD6A4" : scoreColor("poor") }]} numberOfLines={1}>
        {conditionLabel(flag.worstKind)} · {flag.poorCount}
      </Text>
    </View>
  );
}

/** Centroid of the user's home state, from the bundled pin data. */
function regionCenter(region: string | null | undefined): { center: [number, number]; zoom: number } {
  if (!region) return { center: US_CENTER, zoom: 3.2 };
  const rows = pins.filter((p) => p.region === region);
  if (rows.length === 0) return { center: US_CENTER, zoom: 3.2 };
  const lat = rows.reduce((s, p) => s + p.lat, 0) / rows.length;
  const lng = rows.reduce((s, p) => s + p.lng, 0) / rows.length;
  return { center: [lng, lat], zoom: 6 };
}

/** Something Discover asked the map to show (a course, a place, or a filter); `nonce` makes repeats re-apply. */
export type ExploreFocusRequest =
  | { kind: "place"; slug: string }
  | { kind: "point"; lng: number; lat: number; zoom: number }
  | { kind: "tag"; key: string; lng?: number; lat?: number; zoom?: number };
export type ExploreFocus = ExploreFocusRequest & { nonce: number };

/**
 * Explore → Map mode: the course map with search, filters and the pin preview
 * card. (Was the Map tab; V2 decision 0004 made it one of Explore's two modes.)
 */
export function ExploreMap({ focus, onBack }: { focus?: ExploreFocus | null; onBack: () => void }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const requireSignIn = useRequireSignIn();
  const camera = useRef<CameraRef>(null);
  const source = useRef<GeoJSONSourceRef>(null);
  const [query, setQuery] = useState("");
  const [locBusy, setLocBusy] = useState(false);
  const [preview, setPreview] = useState<Pin | null>(null);
  const { data: profile } = useProfile();
  const home = useMemo(() => regionCenter(profile?.home_region), [profile?.home_region]);
  // A focus that arrives with the map (Discover → "Show on map") becomes the
  // starting camera, because the camera ref isn't ready to fly yet.
  const initialFocus = useRef(focus);
  const initialView = useMemo(() => {
    const f = initialFocus.current;
    if (f?.kind === "point") return { center: [f.lng, f.lat] as [number, number], zoom: f.zoom };
    if (f?.kind === "tag" && f.lng != null && f.lat != null)
      return { center: [f.lng, f.lat] as [number, number], zoom: f.zoom ?? 7 };
    if (f?.kind === "place") {
      const p = pins.find((x) => x.slug === f.slug);
      if (p) return { center: [p.lng, p.lat] as [number, number], zoom: 13 };
    }
    return home;
  }, [home]);
  const [showAerial, setShowAerial] = useState(Boolean(env.exploreAerialTileUrl));
  const mapStyle = useMemo(() => buildExploreMapStyle(showAerial), [showAerial]);
  const [panel, setPanel] = useState<"search" | "list" | "filters" | null>(null);
  const [nearby, setNearby] = useState<Pin[]>([]);
  const [activeLayer, setActiveLayer] = useState<{ title: string; pins: Pin[]; viewerId?: string } | null>(null);
  const listLayer = activeLayer?.viewerId === session?.user.id ? activeLayer : null;
  const mapCenter = useRef(initialView.center);
  const [previewHeight, setPreviewHeight] = useState(132);
  const [reduceTransparency, setReduceTransparency] = useState(true);

  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceTransparencyEnabled().then((enabled) => {
      if (active) setReduceTransparency(enabled);
    }).catch(() => {});
    const subscription = AccessibilityInfo.addEventListener("reduceTransparencyChanged", setReduceTransparency);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  const glass = !reduceTransparency && isLiquidGlassAvailable();
  const previewBottom = insets.bottom + 10;
  const ornamentBottom = previewBottom + (preview && !panel ? previewHeight + 4 : 0);
  // Ranking runs over 12.6k courses; defer it so typing never stutters.
  const deferredQuery = useDeferredValue(query.trim());
  const results = useMemo<SearchResult[]>(
    () => panel === "search" ? searchAll(deferredQuery, { tags: skin.pinFilters }) : [],
    [deferredQuery, panel],
  );
  const { data: logs } = useMyLogs();
  // One flat-cost fetch of every rated place (see useRatedPlaces) — never
  // per-viewport, never per-search-keystroke. Slug-keyed, so search rows,
  // the map pins, and the preview card all read off this single cached
  // source of truth instead of each re-resolving slugs -> ids and
  // re-fetching place_rating_stats themselves. Refreshes roughly hourly.
  const { data: ratedPlaces } = useRatedPlaces();
  const ratingBySlug = useMemo(() => {
    if (!ratedPlaces) return undefined;
    const entries = Object.entries(ratedPlaces);
    if (entries.length === 0) return undefined;
    const m = new Map<string, number>();
    for (const [slug, r] of entries) m.set(slug, r.avg);
    return m;
  }, [ratedPlaces]);
  // Same single flat-cost, slug-keyed fetch pattern as useRatedPlaces —
  // shared by the search results list and the pin preview card below so
  // neither has to resolve a place id first.
  const { data: flaggedPlaces } = useFlaggedPlaces();
  const [filters, setFilters] = useState<MapFilters>(() => {
    const request = initialFocus.current;
    return request?.kind === "tag" ? { ...emptyMapFilters, tags: new Set([request.key]) } : emptyMapFilters;
  });
  const { radiusMi, driveMin } = filters;
  const [userLoc, setUserLoc] = useState<[number, number] | null>(null);
  const signedIn = !!session;
  const appliedFilters = useMemo(() => signedIn ? filters : {
    ...filters, tags: new Set([...filters.tags].filter((key) => key !== "visited" && key !== "want")),
  }, [signedIn, filters]);
  const selected = appliedFilters.tags;

  /** Current position, or null after telling the golfer why not (denied → Settings). */
  const currentPosition = async (accuracy: Location.Accuracy): Promise<[number, number] | null> => {
    try {
      const { status, canAskAgain } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        Alert.alert(
          "Location is off",
          "Turn on location for Marker to see courses near you. Your location is only used on this device.",
          canAskAgain ? [{ text: "OK" }] : [{ text: "Not now", style: "cancel" }, { text: "Open Settings", onPress: () => Linking.openSettings() }],
        );
        return null;
      }
      const loc = await Location.getCurrentPositionAsync({ accuracy });
      return [loc.coords.latitude, loc.coords.longitude];
    } catch {
      Alert.alert("Couldn't find your location", "Try again in a moment, or search for a town instead.");
      return null;
    }
  };

  // Rating-merged, unfiltered baseline. Rebuilds only when ratingBySlug
  // itself changes (roughly hourly, or once on first load) — not on every
  // render. Pre-launch, almost nothing clears the rating floor, so
  // ratingBySlug is usually undefined and this collapses to the static,
  // zero-cost pinsGeoJSON built once at import time.
  const ratedPinsGeoJSON = useMemo(
    () => (ratingBySlug ? toGeoJSON(pins, ratingBySlug) : pinsGeoJSON),
    [ratingBySlug],
  );

  const layerPins = listLayer?.pins ?? pins;
  const mapPins = useMemo(() => {
    // No filters active: return the same (referentially stable) object each
    // render so the GeoJSONSource `data` prop doesn't change and MapLibre
    // never re-pushes/re-indexes — this branch does NOT rebuild the 12.6k
    // features on every unrelated re-render (e.g. `logs` refetching).
    if (selected.size === 0 && !(radiusMi && userLoc) && !(driveMin && userLoc)) return layerPins;
    const statusSel = ["visited", "want"].filter((k) => selected.has(k));
    const statusSlugs = new Set(
      (logs ?? []).filter((l) => statusSel.includes(l.status)).map((l) => l.place.slug),
    );
    const tagGroups = new Map<string, string[]>();
    for (const f of skin.pinFilters) {
      if (!selected.has(f.key)) continue;
      tagGroups.set(f.group, [...(tagGroups.get(f.group) ?? []), f.key]);
    }
    // flat-earth distance is fine at these radii
    const maxDegSq = radiusMi ? (radiusMi * 1609.34 / 111_320) ** 2 : null;
    const cosLat = userLoc ? Math.cos((userLoc[0] * Math.PI) / 180) : 1;
    return layerPins.filter((p) => {
      if (statusSel.length > 0 && !statusSlugs.has(p.slug)) return false;
      for (const keys of tagGroups.values()) {
        if (!keys.some((k) => p.tags.includes(k))) return false;
      }
      if (maxDegSq && userLoc) {
        const d2 = (p.lat - userLoc[0]) ** 2 + ((p.lng - userLoc[1]) * cosLat) ** 2;
        if (d2 > maxDegSq) return false;
      }
      if (driveMin && userLoc && estimateDriveMinutes(userLoc[0], userLoc[1], p.lat, p.lng) > driveMin) return false;
      return true;
    });
  }, [layerPins, selected, logs, radiusMi, driveMin, userLoc]);
  const filteredGeoJSON = useMemo(() => {
    if (mapPins === pins) return ratedPinsGeoJSON;
    // Keep the directly selected course visible while the other pins stay filtered.
    const visiblePins = preview && !mapPins.includes(preview) ? [...mapPins, preview] : mapPins;
    return toGeoJSON(visiblePins, ratingBySlug);
  }, [mapPins, ratedPinsGeoJSON, ratingBySlug, preview]);

  useEffect(() => {
    if (!focus) return;
    setActiveLayer(null);
    setQuery("");
    setPanel(null);
    if (focus.kind === "tag") {
      setPreview(null);
      setFilters((current) => ({ ...current, tags: new Set([focus.key]) }));
      if (focus.lng != null && focus.lat != null && initialFocus.current !== focus)
        camera.current?.flyTo({ center: [focus.lng, focus.lat], zoom: focus.zoom ?? 7, duration: 800 });
      return;
    }
    if (focus.kind === "place") {
      const p = pins.find((x) => x.slug === focus.slug);
      if (!p) return;
      setPreview(p);
      if (initialFocus.current !== focus) camera.current?.flyTo({ center: [p.lng, p.lat], zoom: 13, duration: 800 });
      return;
    }
    if (initialFocus.current !== focus)
      camera.current?.flyTo({ center: [focus.lng, focus.lat], zoom: focus.zoom, duration: 800 });
  }, [focus]);

  const activeCount = mapFilterCount(appliedFilters);

  // "Your log" is an engine-level group; skin groups follow; Distance renders
  // separately (radio semantics + location fetch)
  const filterGroups: MapFilterGroup[] = [
    // a guest has no log to filter by
    ...(session
      ? [
          {
            key: "status",
            label: "My Golf",
            options: [
              { key: "visited", label: skin.vocab.visited },
              { key: "want", label: skin.vocab.wantTo },
            ],
          },
        ]
      : []),
    // Only filters that match at least one course (e.g. DNA style, difficulty
    // and green-fee bands appear once the data carries them).
    ...skin.pinFilterGroups
      .map((g) => ({
        key: g.key,
        label: g.label,
        options: skin.pinFilters.filter((f) => f.group === g.key && (countByTag[f.key] ?? 0) > 0),
      }))
      .filter((g) => g.options.length > 0),
  ];

  // color pins by the user's log status
  const pinColor = useMemo(() => {
    const visited = (logs ?? []).filter((l) => l.status === "visited").map((l) => l.place.slug);
    const want = (logs ?? []).filter((l) => l.status === "want").map((l) => l.place.slug);
    if (!visited.length && !want.length) return "#A78543";
    return [
      "case",
      ["in", ["get", "slug"], ["literal", visited]], colors.visitedPin,
      ["in", ["get", "slug"], ["literal", want]], colors.wantPin,
      "#A78543",
    ] as unknown;
  }, [logs]);

  const flyTo = (lng: number, lat: number, zoom = 13) => {
    const center: [number, number] = [lng, lat];
    // List can open before the camera animation reports its new center.
    mapCenter.current = center;
    camera.current?.flyTo({ center, zoom, duration: 800 });
  };

  const closePanel = () => {
    Keyboard.dismiss();
    setQuery("");
    setPanel(null);
  };

  const applyFilters = async (next: MapFilters) => {
    const locationChanged = radiusMi !== next.radiusMi || driveMin !== next.driveMin;
    const needsLocation = next.radiusMi !== null || next.driveMin !== null;
    if (needsLocation && (locationChanged || !userLoc)) {
      const position = await currentPosition(next.radiusMi ? Location.Accuracy.High : Location.Accuracy.Balanced);
      if (!position) return;
      setUserLoc(position);
      if (!listLayer) {
        const zoom = (next.radiusMi ?? 0) >= 100 || (next.driveMin ?? 0) >= 90 ? 7
          : (next.radiusMi ?? 0) >= 50 || (next.driveMin ?? 0) >= 60 ? 8 : 9;
        flyTo(position[1], position[0], zoom);
      }
    }
    if (!needsLocation) setUserLoc(null);
    setFilters(next);
    setPreview(null);
    closePanel();
  };

  const openList = () => {
    closePanel();
    if (panel === "list") return;
    const [lng, lat] = mapCenter.current;
    setNearby(nearestWithin(lat, lng, NEARBY_LIST_RADIUS_KM, 20, mapPins));
    setPanel("list");
  };

  const showListLayer = (title: string, members: Pin[]) => {
    const first = members[0];
    if (!first) return;
    closePanel();
    setPreview(null);
    setActiveLayer({ title, pins: members, viewerId: session?.user.id });
    const longitudes = members.map(({ lng }) => lng);
    const latitudes = members.map(({ lat }) => lat);
    const west = Math.min(...longitudes);
    const east = Math.max(...longitudes);
    const south = Math.min(...latitudes);
    const north = Math.max(...latitudes);
    if (west === east && south === north) {
      flyTo(first.lng, first.lat, 13);
      return;
    }
    mapCenter.current = [(west + east) / 2, (south + north) / 2];
    camera.current?.fitBounds([west, south, east, north], {
      padding: { top: 124, right: 62, bottom: 62, left: 48 },
      duration: 800,
    });
  };

  const pickResult = (r: SearchResult) => {
    closePanel();
    setPreview(null);
    if (r.kind === "place") {
      flyTo(r.pin.lng, r.pin.lat, 14); // past clusterMaxZoom, so the pin stands alone
      setPreview(r.pin);
    } else if (r.kind === "city") {
      flyTo(r.lng, r.lat, 10);
    } else if (r.kind === "region") {
      flyTo(r.lng, r.lat, 6);
    } else {
      setFilters((current) => ({ ...current, tags: new Set(current.tags).add(r.key) }));
    }
  };

  const nearMe = async () => {
    closePanel();
    setLocBusy(true);
    try {
      const pos = await currentPosition(Location.Accuracy.Balanced);
      if (pos) flyTo(pos[1], pos[0], 10);
    } finally {
      setLocBusy(false);
    }
  };

  const onPinPress = async (e: { nativeEvent: { features: GeoJSON.Feature[] } }) => {
    const f = e.nativeEvent.features[0];
    if (!f) return;
    const props = f.properties as { slug?: string; cluster?: boolean; cluster_id?: number };
    if (props.cluster && props.cluster_id != null) {
      const zoom = await source.current?.getClusterExpansionZoom(props.cluster_id).catch(() => null);
      const [lng, lat] = (f.geometry as GeoJSON.Point).coordinates;
      camera.current?.flyTo({ center: [lng!, lat!], zoom: (zoom ?? 8) + 0.5, duration: 500 });
    } else if (props.slug) {
      const pin = pins.find((p) => p.slug === props.slug);
      if (pin) setPreview(pin);
    }
  };

  return (
    <View style={styles.container}>
      <MapLibreMap
        style={StyleSheet.absoluteFill}
        mapStyle={mapStyle}
        logo={false}
        tintColor="#F5F6F7"
        attributionPosition={{ bottom: ornamentBottom - 24, right: 8 }}
        onRegionDidChange={(event) => { mapCenter.current = [...event.nativeEvent.center]; }}
        onPress={() => { if (panel) closePanel(); }}
      >
        <Camera ref={camera} initialViewState={{ center: initialView.center, zoom: initialView.zoom }} />
        <GeoJSONSource
          ref={source}
          id="places"
          data={filteredGeoJSON}
          cluster
          clusterRadius={45}
          clusterMaxZoom={13}
          onPress={onPinPress}
          hitbox={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Layer
            type="circle"
            id="clusters"
            filter={["has", "point_count"]}
            paint={{
              "circle-color": colors.primary,
              "circle-opacity": 0.85,
              "circle-radius": ["interpolate", ["linear"], ["get", "point_count"], 2, 14, 100, 22, 800, 30],
            }}
          />
          <Layer
            type="symbol"
            id="cluster-count"
            filter={["has", "point_count"]}
            layout={{
              "text-field": ["get", "point_count_abbreviated"],
              "text-size": 13,
              "text-font": ["Noto Sans Medium"],
            }}
            paint={{ "text-color": "#FFFFFF" }}
          />
          {/*
            Three stacked circle layers read as a marker rather than a flat
            dot, with no bundled image asset: a soft drop shadow underneath
            (offset down, so the pin reads as sitting above the map), a
            larger core circle with a thick light ring for contrast against
            aerial/terrain, and a small light center dot on top (the
            "bullseye" look common to pin glyphs). The log-status color
            semantics stay entirely on the core layer's circle-color
            (via pinColor), unchanged.
          */}
          <Layer
            type="circle"
            id="pin-shadow"
            filter={["!", ["has", "point_count"]]}
            paint={{
              "circle-color": colors.primary,
              "circle-opacity": 0.16,
              "circle-blur": 0.4,
              "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 6, 16, 11],
              "circle-translate": [0, 2],
            }}
          />
          <Layer
            type="circle"
            id="selected-course-ring"
            filter={["==", ["get", "slug"], preview?.slug ?? ""]}
            paint={{
              "circle-color": "#FFFFFF",
              "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 10, 16, 15],
            }}
          />
          <Layer
            type="circle"
            id="pin"
            filter={["!", ["has", "point_count"]]}
            paint={{
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              "circle-color": pinColor as any,
              "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 6, 16, 10],
              "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 8, 1.5, 16, 2.5],
              "circle-stroke-color": colors.surface,
            }}
          />
          <Layer
            type="circle"
            id="pin-core"
            filter={["!", ["has", "point_count"]]}
            paint={{
              "circle-color": colors.surface,
              "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 1.6, 16, 2.6],
            }}
          />
          {/*
            Names (+ rating, for the small set of places that clear the
            >=3-rating floor — see useRatedPlaces) beside the pin. Same
            cluster filter as the pin layers, so a label can only ever
            render on an actual unclustered leaf feature — never on a
            cluster bubble. minzoom 11 keeps them off the dense low-zoom
            view where clusterRadius (45px) still folds most points
            together and per-name labels would just be noise;
            textAllowOverlap:false lets MapLibre cull collisions natively
            as more points de-cluster on the way in to clusterMaxZoom (13).
          */}
          <Layer
            type="symbol"
            id="pin-label"
            filter={["!", ["has", "point_count"]]}
            minzoom={11}
            layout={{
              "text-field": ["get", "label"],
              "text-font": ["Noto Sans Medium"],
              "text-size": ["interpolate", ["linear"], ["zoom"], 11, 11, 16, 13],
              "text-anchor": "left",
              "text-offset": [0.9, 0],
              "text-max-width": 10,
              "text-allow-overlap": false,
              "text-optional": true,
            }}
            paint={{
              "text-color": "#F5F6F7",
              "text-halo-color": "#192421",
              "text-halo-width": 1.4,
              "text-halo-blur": 0.2,
            }}
          />
        </GeoJSONSource>
      </MapLibreMap>

      <View style={[styles.toolbar, { top: insets.top + 4 }]} pointerEvents="box-none">
        <MapControl glass={glass} label="Back to Explore" icon="chevron-back" onPress={() => { closePanel(); onBack(); }} />
        <View style={styles.searchBox}>
          <MapMaterial glass={glass} />
          <Ionicons name="search-outline" size={18} color="#FFFFFF" />
          <TextInput
            style={styles.searchInput}
            accessibilityLabel="Search courses or destinations"
            placeholder="Course or destination"
            placeholderTextColor="#E3EBE7"
            keyboardAppearance="dark"
            returnKeyType="search"
            value={query}
            onFocus={() => setPanel("search")}
            onChangeText={setQuery}
            autoCorrect={false}
            autoCapitalize="none"
            selectionColor="#E4CB96"
            onSubmitEditing={() => {
              if (deferredQuery === query.trim() && results[0]) pickResult(results[0]);
            }}
          />
          {query.length > 0 && (
            <Pressable accessibilityLabel="Clear search" accessibilityRole="button" style={styles.clearSearch}
              onPress={() => setQuery("")}>
              <Ionicons name="close-circle" size={18} color="#E3EBE7" />
            </Pressable>
          )}
        </View>
        <MapControl glass={glass} label="List view" text="List view"
          selected={panel === "list"} onPress={openList} />
      </View>

      {panel !== "search" && (
        <View style={[styles.mapTools, { top: insets.top + 62 }]} pointerEvents="box-none">
          <View style={styles.layerSlot} pointerEvents="box-none">
            {listLayer && panel !== "list" && (
              <Pressable accessibilityRole="button" accessibilityLabel={`Clear list layer, ${listLayer.title}`}
                onPress={() => setActiveLayer(null)} style={styles.listLayer}>
                <MapMaterial glass={glass} />
                <Ionicons name="layers-outline" size={18} color="#EBCB87" />
                <Text style={styles.listLayerTitle} numberOfLines={1}>{listLayer.title}</Text>
                <Ionicons name="close" size={18} color="#FFFFFF" />
              </Pressable>
            )}
          </View>
          <View style={styles.controls} pointerEvents="box-none">
            <MapControl glass={glass} label={activeCount ? `Filters, ${activeCount} applied` : "Filters"}
              text={activeCount ? `Filters · ${activeCount}` : "Filters"} selected={activeCount > 0}
              onPress={() => { closePanel(); setPanel("filters"); }}
            />
            {!!env.exploreAerialTileUrl && (
              <MapControl glass={glass} label="Aerial imagery" icon="layers-outline" selected={showAerial}
                onPress={() => setShowAerial((current) => !current)} />
            )}
            <MapControl glass={glass} label="Find my location" icon={locBusy ? "hourglass-outline" : "locate-outline"}
              onPress={nearMe} disabled={locBusy} />
          </View>
        </View>
      )}

      <View style={[styles.searchWrap, { top: insets.top + 62 }]} pointerEvents="box-none">
        {panel === "search" && deferredQuery.length > 0 && results.length === 0 && (
          <View style={[styles.results, { padding: spacing.md }]}>
            <Text accessibilityLiveRegion="polite" style={styles.resultMeta}>
              {deferredQuery.length === 1 ? "Type another letter to search." :
                `No courses or destinations match “${deferredQuery}”.`}
            </Text>
          </View>
        )}
        {results.length > 0 && (
          <FlatList
            style={styles.results}
            keyboardShouldPersistTaps="handled"
            data={results}
            keyExtractor={(r) =>
              r.kind === "place"
                ? `place-${r.pin.slug}`
                : r.kind === "city"
                  ? `city-${r.city}-${r.region}`
                  : r.kind === "region"
                    ? `region-${r.region}`
                    : `tag-${r.key}`
            }
            renderItem={({ item }) => {
              if (item.kind === "place") {
                // Both merged in purely by slug — see useRatedPlaces /
                // useFlaggedPlaces — so this row never has to resolve a
                // place id just to show a rating or a condition warning.
                const avg = ratingBySlug?.get(item.pin.slug);
                const flag = flaggedPlaces?.[item.pin.slug];
                return (
                  <Pressable accessibilityRole="button" style={[styles.resultRow, styles.resultRowBetween]} onPress={() => pickResult(item)}>
                    <View style={{ flex: 1 }}>
                      <Text style={type.body} numberOfLines={1}>{item.pin.name}</Text>
                      <Text style={styles.resultMeta}>{[item.pin.city, item.pin.region].filter(Boolean).join(", ")}</Text>
                    </View>
                    {(avg !== undefined || flag) && (
                      <View style={{ alignItems: "flex-end", gap: 2 }}>
                        {avg !== undefined && <RatingReadout avg={avg} />}
                        {flag && <FlaggedIndicator flag={flag} />}
                      </View>
                    )}
                  </Pressable>
                );
              }
              if (item.kind === "city") {
                return (
                  <Pressable accessibilityRole="button" accessibilityLabel={`${item.city}, ${item.region}`}
                    style={[styles.resultRow, styles.resultRowBetween]} onPress={() => pickResult(item)}>
                    <View style={styles.resultRowLeft}>
                      <Ionicons name="location-outline" size={16} color={colors.textSecondary} />
                      <Text style={type.body} numberOfLines={1}>{item.city}, {item.region}</Text>
                    </View>
                  </Pressable>
                );
              }
              if (item.kind === "region") {
                return (
                  <Pressable accessibilityRole="button" accessibilityLabel={item.regionName}
                    style={[styles.resultRow, styles.resultRowBetween]} onPress={() => pickResult(item)}>
                    <View style={styles.resultRowLeft}>
                      <Ionicons name="flag-outline" size={16} color={colors.textSecondary} />
                      <Text style={type.body} numberOfLines={1}>{item.regionName}</Text>
                    </View>
                  </Pressable>
                );
              }
              return (
                <Pressable accessibilityRole="button" accessibilityLabel={`${item.label}, ${item.count} ${skin.vocab.places}`}
                  style={[styles.resultRow, styles.resultRowBetween]} onPress={() => pickResult(item)}>
                  <View style={styles.resultRowLeft}>
                    <Ionicons name="funnel-outline" size={16} color={colors.textSecondary} />
                    <Text style={type.body} numberOfLines={1}>{item.label}</Text>
                  </View>
                  <Text style={type.caption}>{item.count} {skin.vocab.places}</Text>
                </Pressable>
              );
            }}
          />
        )}
      </View>

      <View pointerEvents="none" style={[styles.mapCredit, { bottom: ornamentBottom + 13 }]}>
        <Text style={styles.mapCreditText}>MapLibre</Text>
      </View>

      {preview && !panel && (
        <View style={[styles.previewAnchor, { bottom: previewBottom }]}
          onLayout={(event) => setPreviewHeight(event.nativeEvent.layout.height)}>
          <PreviewCard
            key={preview.slug}
            pin={preview}
            glass={glass}
            ratingBySlug={ratingBySlug}
            flaggedBySlug={flaggedPlaces}
            onClose={() => setPreview(null)}
          />
        </View>
      )}
      {!panel && !preview && activeCount > 0 && mapPins.length === 0 && (
        <View pointerEvents="none" style={[styles.emptyFilterMessage, { bottom: previewBottom + 45 }]}>
          <MapMaterial glass={glass} />
          <Text accessibilityLiveRegion="polite" style={styles.listLayerTitle}>No courses match these filters</Text>
        </View>
      )}
      {panel === "filters" && (
        <ExploreMapFiltersSheet applied={appliedFilters} groups={filterGroups} listTitle={listLayer?.title}
          onApply={applyFilters} onClose={closePanel} />
      )}
      <ExploreMapListSheet
        key={session?.user.id ?? "guest"}
        visible={panel === "list"}
        userId={session?.user.id}
        nearby={nearby}
        onClose={closePanel}
        onSignIn={(reason) => { closePanel(); requireSignIn(reason); }}
        onNearbyFinder={() => {
          closePanel();
          router.push({ pathname: "/where-to-play", params: { nearby: "1" } });
        }}
        onCourse={(slug) => {
          const pin = pins.find((course) => course.slug === slug);
          if (pin) pickResult({ kind: "place", pin });
          else {
            closePanel();
            router.push({ pathname: "/place/[slug]", params: { slug } });
          }
        }}
        onLayer={showListLayer}
      />
    </View>
  );
}

function MapMaterial({ glass, panel = false }: { glass: boolean; panel?: boolean }) {
  if (!glass) {
    return <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.solidMaterial, panel && styles.solidPanel]} />;
  }

  return <GlassView
    pointerEvents="none"
    style={[StyleSheet.absoluteFill, panel ? styles.panelMaterial : styles.controlMaterial]}
    glassEffectStyle={panel ? "regular" : "clear"}
    colorScheme="dark"
    tintColor={panel ? "rgba(28, 46, 40, 0.42)" : "rgba(24, 39, 36, 0.28)"}
  />;
}

function MapControl({ glass, label, icon, text, selected, disabled, onPress }: {
  glass: boolean;
  label: string;
  icon?: React.ComponentProps<typeof Ionicons>["name"];
  text?: string;
  selected?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label}
    accessibilityState={{ selected, disabled }} disabled={disabled}
    onPress={onPress}
    style={({ pressed }) => [styles.mapControl, text && styles.mapControlTextButton, pressed && styles.pressed]}>
    <MapMaterial glass={glass} />
    {icon ? <Ionicons name={icon} size={22} color={selected ? "#EBCB87" : "#FFFFFF"} /> : <Text style={[styles.mapControlText, selected && styles.selectedControlText]}>{text}</Text>}
  </Pressable>;
}

/** Bottom sheet shown on pin tap: glance, quick-log, or open the full page. */
function PreviewCard({
  pin,
  glass,
  ratingBySlug,
  flaggedBySlug,
  onClose,
}: {
  pin: Pin;
  glass: boolean;
  ratingBySlug: Map<string, number> | undefined;
  flaggedBySlug: Record<string, FlaggedPlace> | undefined;
  onClose: () => void;
}) {
  const router = useRouter();
  const { data: logs } = useMyLogs();
  const { data: place, isPending: placePending } = usePlace(pin.slug);
  const noRow = !placePending && !place;
  // Slug-keyed off the same app-wide useRatedPlaces() fetch the map screen
  // already made, rather than a per-place round trip (see H2 in the review
  // that removed usePlaceRating from this screen).
  const rating = ratingBySlug?.get(pin.slug);
  const flag = flaggedBySlug?.[pin.slug];
  const logPlay = useMarkCoursePlayed();
  const requireSignIn = useRequireSignIn();
  const [saveOpen, setSaveOpen] = useState(false);
  const myLog = logs?.find((l) => l.place.slug === pin.slug);
  const busy = !place || logPlay.pending;

  // Played is one-way here: re-tapping must not rewrite the log (that would
  // wipe the rating). Un-marking lives on the course page, behind a confirm.
  const markPlayed = () => {
    if (!place || myLog?.status === "visited") return;
    void logPlay.mark(place);
  };
  const openSave = () => {
    if (!place) return;
    if (!requireSignIn("Sign in to save courses to Want to play and your lists.")) return;
    setSaveOpen(true);
  };

  const openActions = () => {
    Alert.alert(pin.name, undefined, [
      ...(busy ? [] : [
        ...(myLog?.status === "visited" ? [] : [{ text: "Mark as played", onPress: markPlayed }]),
        { text: myLog?.status === "want" ? "Manage saved course" : "Save course", onPress: openSave },
      ]),
      { text: "Dismiss preview", onPress: onClose },
      { text: "Cancel", style: "cancel" },
    ]);
  };

  return (
    <View style={styles.preview}>
      <MapMaterial glass={glass} panel />
      <View style={styles.previewRow}>
        <View style={styles.previewPhoto}>
          <TripPhoto slug={pin.slug} height={90} placeholder />
        </View>
        <View style={styles.previewCopy}>
          <Text accessibilityRole="header" style={styles.previewTitle}>{pin.name}</Text>
          <Text style={styles.previewCaption}>
            {[place?.city ?? pin.city, pin.region].filter(Boolean).join(", ")}
          </Text>
          {(rating !== undefined || flag) && (
            <View style={styles.previewIndicators}>
              {rating !== undefined && <RatingReadout avg={rating} onMap />}
              {flag && <FlaggedIndicator flag={flag} onMap />}
            </View>
          )}
          <View style={styles.previewActions}>
            <Pressable
              style={styles.viewCourse}
              accessibilityRole="button"
              accessibilityLabel="View course"
              onPress={() => {
                onClose();
                router.push(`/place/${pin.slug}`);
              }}
            >
              <Text style={styles.viewCourseText}>View course</Text>
              <Ionicons name="arrow-forward" size={18} color="#FFFFFF" />
            </Pressable>
            <Pressable style={styles.previewMore} accessibilityRole="button" accessibilityLabel="Course actions" onPress={openActions}>
              <Ionicons name="ellipsis-horizontal" size={20} color="#FFFFFF" />
            </Pressable>
          </View>
          {noRow && <Text style={styles.previewCaption}>Save and play logging are unavailable for this course.</Text>}
        </View>
      </View>
      {place && (
        <SaveSheet visible={saveOpen} placeId={place.id} placeName={place.name} onClose={() => setSaveOpen(false)} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#192421" },
  toolbar: {
    position: "absolute", left: 16, right: 16, height: 46,
    flexDirection: "row", gap: spacing.sm, alignItems: "center",
  },
  mapTools: { position: "absolute", left: 16, right: 16, flexDirection: "row", alignItems: "flex-start", gap: 10 },
  layerSlot: { flex: 1, minWidth: 0 },
  controls: { alignItems: "flex-end", gap: 10 },
  mapControl: {
    minWidth: 46, minHeight: 46, borderRadius: 23, paddingHorizontal: 10, paddingVertical: 8,
    alignItems: "center", justifyContent: "center",
  },
  mapControlTextButton: { minWidth: 58 },
  mapControlText: { color: "#FFFFFF", fontSize: 16, fontWeight: "500" },
  selectedControlText: { color: "#EBCB87" },
  controlMaterial: { borderRadius: 23 },
  panelMaterial: { borderRadius: 24 },
  solidMaterial: { backgroundColor: "#243632", borderRadius: 23 },
  solidPanel: { backgroundColor: "#22342F", borderRadius: 24 },
  pressed: { transform: [{ scale: 0.96 }] },
  mapCredit: { position: "absolute", right: 42, backgroundColor: "rgba(22,32,29,0.80)", borderRadius: 5, paddingHorizontal: 5, paddingVertical: 2 },
  mapCreditText: { color: "#F5F6F7", fontWeight: "500", fontSize: 10 },
  searchWrap: { position: "absolute", left: 16, right: 76 },
  listLayer: {
    alignSelf: "flex-start", maxWidth: "100%", minHeight: 44, flexDirection: "row",
    alignItems: "center", paddingHorizontal: 12, gap: spacing.sm,
  },
  listLayerTitle: { flexShrink: 1, color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  emptyFilterMessage: { position: "absolute", alignSelf: "center", paddingVertical: 10, paddingHorizontal: 16 },
  searchBox: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingStart: 12,
    paddingEnd: 3,
    height: 46,
  },
  searchInput: { flex: 1, minWidth: 0, minHeight: 44, fontSize: 15, color: "#FFFFFF", padding: 0 },
  clearSearch: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  results: {
    marginTop: spacing.xs,
    backgroundColor: tripColors.surface,
    borderRadius: 16,
    maxHeight: 280,
  },
  resultRow: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: tripColors.divider,
  },
  resultMeta: { fontSize: 13, color: tripColors.secondary },
  resultRowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  resultRowLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    flexShrink: 1,
  },
  rating: { flexDirection: "row", alignItems: "center", gap: 4 },
  conditionIndicator: { flexDirection: "row", alignItems: "center", gap: 4, maxWidth: 140 },
  previewAnchor: { position: "absolute", left: 10, right: 10 },
  preview: { borderRadius: 24, padding: 14 },
  previewRow: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  previewPhoto: { width: "29%", maxWidth: 123, borderRadius: 13, overflow: "hidden", backgroundColor: "#DCE2DF" },
  previewCopy: { flex: 1 },
  previewTitle: { color: "#FFFFFF", fontSize: 20, fontWeight: "500", paddingTop: 1 },
  previewCaption: { fontSize: 13, color: "#E3EBE7", marginTop: 3 },
  previewIndicators: { marginTop: 4, flexDirection: "row", flexWrap: "wrap", gap: 8 },
  previewActions: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  previewMore: { width: 44, height: 44, marginRight: -8, alignItems: "center", justifyContent: "center" },
  viewCourse: { minHeight: 44, flexDirection: "row", gap: 8, alignItems: "center", alignSelf: "flex-start" },
  viewCourseText: { color: "#FFFFFF", fontSize: 15, fontWeight: "500" },
});
