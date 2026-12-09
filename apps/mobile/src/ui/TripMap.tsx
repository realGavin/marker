import React, { useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Typography";
import {
  Camera,
  GeoJSONSource,
  Layer,
  Map as NativeMap,
} from "@maplibre/maplibre-react-native";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { env } from "../lib/env";
import { pins, toGeoJSON } from "../lib/pins";
import { colors, tripColors } from "./theme";

export const tripPins = new Map(pins.map((pin) => [pin.slug, pin]));
export function TripMap({
  slugs,
  height = 235,
  neutral = false,
  onExpand,
  selectedSlug,
  onSelect,
}: {
  slugs: string[];
  height?: number;
  neutral?: boolean;
  onExpand?: () => void;
  selectedSlug?: string;
  onSelect?: (slug: string) => void;
}) {
  const router = useRouter();
  const style = useMemo(
    () =>
      JSON.stringify({
        version: 8,
        sources: {
          basemap: {
            type: "vector",
            tiles: [env.tileUrl],
            maxzoom: 14,
            attribution: "© OpenStreetMap contributors, Protomaps",
          },
        },
        layers: [
          {
            id: "land",
            type: "background",
            paint: { "background-color": neutral ? "#E4E8E8" : "#EBE8DC" },
          },
          {
            id: "cover",
            type: "fill",
            source: "basemap",
            "source-layer": "landcover",
            paint: {
              "fill-color": neutral ? "#CCD9CD" : "#D1DAC0",
              "fill-opacity": 0.8,
            },
          },
          {
            id: "parks",
            type: "fill",
            source: "basemap",
            "source-layer": "landuse",
            filter: [
              "in",
              "kind",
              "park",
              "golf_course",
              "forest",
              "nature_reserve",
            ],
            paint: { "fill-color": neutral ? "#AFC4AD" : "#B8C9A6" },
          },
          {
            id: "water",
            type: "fill",
            source: "basemap",
            "source-layer": "water",
            paint: { "fill-color": neutral ? "#A5C4D3" : "#ACC9D1" },
          },
          {
            id: "roads",
            type: "line",
            source: "basemap",
            "source-layer": "roads",
            paint: {
              "line-color": neutral ? "#F8FAFC" : "#FCFAF3",
              "line-width": [
                "interpolate",
                ["linear"],
                ["zoom"],
                7,
                0.4,
                14,
                2,
              ],
            },
          },
        ],
      }),
    [neutral],
  );
  const points = [...new Set(slugs)].flatMap(
    (slug) => tripPins.get(slug) ?? [],
  );
  if (!points.length) return null;
  const xs = points.map((p) => p.lng),
    ys = points.map((p) => p.lat);
  const west = Math.min(...xs),
    east = Math.max(...xs),
    north = Math.max(...ys),
    south = Math.min(...ys);
  const center: [number, number] = [(east + west) / 2, (north + south) / 2];
  const span = Math.max(0.02, east - west, (north - south) * 2);
  const zoom = Math.max(2, Math.min(12, Math.log2(180 / span) - 0.9));
  const focus = points.find((pin) => pin.slug === selectedSlug) ?? points[0];
  const fitCourses = !!onSelect && (west !== east || south !== north);
  return (
    <View style={{ height, backgroundColor: neutral ? "#E4E8E8" : "#DFE4D8" }}>
      <NativeMap
        style={{ flex: 1 }}
        mapStyle={style}
        dragPan={!onExpand}
        touchZoom={!onExpand}
        doubleTapZoom={!onExpand}
        doubleTapHoldZoom={!onExpand}
        touchRotate={!onExpand}
        touchPitch={!onExpand}
        onPress={onExpand}
      >
        <Camera
          key={slugs.join(",")}
          maxZoom={onSelect ? 14 : undefined}
          initialViewState={
            fitCourses
              ? {
                  bounds: [west, south, east, north],
                  padding: { top: 96, bottom: 96, left: 64, right: 64 },
                }
              : { center, zoom }
          }
        />
        <GeoJSONSource
          id="trip-courses"
          data={toGeoJSON(points)}
          onPress={(e) => {
            const slug = e.nativeEvent.features[0]?.properties?.slug;
            if (typeof slug !== "string") return;
            if (onExpand) onExpand();
            else if (onSelect) onSelect(slug);
            else router.push({ pathname: "/place/[slug]", params: { slug } });
          }}
        >
          <Layer
            id="trip-pins"
            type="circle"
            paint={{
              "circle-color": neutral ? tripColors.accent : "#A47F31",
              "circle-radius": selectedSlug
                ? ["case", ["==", ["get", "slug"], selectedSlug], 12, 8]
                : 9,
              "circle-stroke-color": "#FFFFFF",
              "circle-stroke-width": 2,
            }}
          />
          <Layer
            id="trip-centers"
            type="circle"
            paint={{ "circle-color": "#fff", "circle-radius": 2 }}
          />
        </GeoJSONSource>
      </NativeMap>
      {focus?.city && (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: 12,
            top: 12,
            backgroundColor: neutral ? tripColors.surface : "#FFFCF4",
            borderRadius: 5,
            paddingHorizontal: 9,
            paddingVertical: 5,
          }}
        >
          <Text style={{ fontSize: 12, color: colors.primary }}>
            {focus.city}, {focus.region}
          </Text>
        </View>
      )}
      {!!onExpand && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Expand trip map"
          onPress={onExpand}
          style={styles.expand}
        >
          <Ionicons name="expand-outline" size={20} color={tripColors.text} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  expand: {
    position: "absolute",
    top: 4,
    right: 4,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: tripColors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
});
