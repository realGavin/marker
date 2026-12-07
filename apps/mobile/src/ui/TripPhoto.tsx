import React from "react";
import { Image, StyleSheet, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { photoUrl } from "../lib/env";
import { PlacePhoto } from "./PlacePhoto";
import { radii, tripColors } from "./theme";

// These are the course's own aerials from the directory photo pipeline.
const photos: Record<string, number> = {
  "poppy-hills-golf-course-ca": require("../../assets/trips/poppy-hills-golf-course-ca.jpg"),
  "spyglass-hill-golf-course-ca": require("../../assets/trips/spyglass-hill-golf-course-ca.jpg"),
  "the-links-at-spanish-bay-ca": require("../../assets/trips/the-links-at-spanish-bay-ca.jpg"),
  "bandon-dunes-golf-resort-or": require("../../assets/trips/bandon-dunes-golf-resort-or.jpg"),
  "pebble-beach-golf-course-ca": require("../../assets/trips/pebble-beach-golf-course-ca.jpg"),
  "tpc-scottsdale-stadium-course-az": require("../../assets/trips/tpc-scottsdale-stadium-course-az.jpg"),
  "whistling-straits-wi": require("../../assets/trips/whistling-straits-wi.jpg"),
};

export function tripCoverSource(slug: string | undefined) {
  if (!slug) return undefined;
  if (slug === pebbleCoastCover.slug) return pebbleCoastCover.source;
  if (photos[slug]) return photos[slug];
  const uri = photoUrl(slug);
  return uri ? { uri } : undefined;
}

export const pebbleCoastCover = {
  slug: "pebble-beach-golf-course-ca",
  source: require("../../assets/trips/pebble-beach-coast-cover.jpg"),
  author: "Dameon Hudson",
  page: "https://commons.wikimedia.org/wiki/File:Pebble_Beach,_Del_Monte_Forest,_CA,_USA_-_panoramio_(5).jpg",
  license: "https://creativecommons.org/licenses/by/3.0/",
};

export const pebbleCoursePhoto = {
  slug: pebbleCoastCover.slug,
  source: require("../../assets/explore/pebble-links-18.jpg"),
  author: "Bernard Gagnon",
  page: "https://commons.wikimedia.org/wiki/File:Pebble_Beach_18th_hole.jpg",
  license: "https://creativecommons.org/licenses/by-sa/3.0/",
};

export function TripPhoto({
  slug,
  height,
  cover = false,
  placeholder = false,
}: {
  slug: string;
  height: number;
  cover?: boolean;
  placeholder?: boolean;
}) {
  const bundled =
    cover && slug === pebbleCoastCover.slug
      ? pebbleCoastCover.source
      : photos[slug];
  if (bundled)
    return (
      <Image
        accessible={false}
        source={bundled}
        resizeMode="cover"
        style={{ width: "100%", height, borderRadius: radii.card }}
      />
    );
  if (!placeholder) return <PlacePhoto slug={slug} height={height} />;
  return (
    <View style={{ height }}>
      <View
        accessible={false}
        style={{
          position: "absolute",
          inset: 0,
          justifyContent: "center",
          alignItems: "center",
        }}
      >
        <Ionicons name="flag-outline" size={19} color="#51565D" />
      </View>
      <PlacePhoto key={slug} slug={slug} height={height} />
    </View>
  );
}

export function CourseThumbnail({ slug, width = 83, height = 55 }: { slug: string; width?: number; height?: number }) {
  return (
    <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.thumbnail, { width, height }]}>
      <TripPhoto slug={slug} height={height} placeholder />
    </View>
  );
}

const styles = StyleSheet.create({
  thumbnail: { borderRadius: 9, overflow: "hidden", backgroundColor: tripColors.divider },
});
