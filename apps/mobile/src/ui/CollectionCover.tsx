import React from "react";
import { StyleSheet, View } from "react-native";
import { suppliedCourseAlbums } from "./CourseAlbumAssets";
import type { PhotoCredit } from "./PhotoCredits";
import { Image } from "expo-image";
import { TripPhoto } from "./TripPhoto";
import { tripColors } from "./theme";

export const featuredCollection = "iconic-publics";

const coverCourses: Record<string, string> = {
  [featuredCollection]: "pebble-beach-golf-course-ca",
  "major-venues": "whistling-straits-wi",
  "municipal-classics": "tpc-harding-park-ca",
};

const pebble = suppliedCourseAlbums[coverCourses[featuredCollection]]?.reference;
export const collectionPhotoCredits: PhotoCredit[] = pebble?.credit ? [pebble.credit] : [];
export const collectionPhotoNotes = ["Course aerials · USDA NAIP via USGS (public domain)"];

export function CollectionCover({ slug, firstCourse, height }: { slug?: string | null; firstCourse?: string; height: number }) {
  const course = (slug && coverCourses[slug]) || firstCourse;
  if (!course) return null;
  return (
    <View style={[styles.cover, { height }]} accessible={false}>
      {slug === featuredCollection && pebble
        ? <Image source={pebble.source} contentFit="cover" contentPosition={{ top: "56%" }} style={StyleSheet.absoluteFill} accessible={false} />
        : <TripPhoto slug={course} height={height} placeholder />}
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { width: "100%", overflow: "hidden", borderRadius: 14, backgroundColor: tripColors.divider },
});
