import React from "react";
import { StyleSheet, View, type ViewStyle, type StyleProp } from "react-native";
import { Image } from "expo-image";
import type { EditorialGuide } from "../lib/editorial-guides";
import { editorialArtwork } from "./EditorialArtwork";
import { PhotoCredits, type PhotoCredit } from "./PhotoCredits";
import { tripCoverSource } from "./TripPhoto";

const montereyCover = require("../../assets/explore/monterey-coast.jpg");
const sonoranCover = require("../../assets/explore/sonoran-desert.jpg");
const bandonCover = require("../../assets/trips/bandon-sixteenth.jpg");
const portlandCover = require("../../assets/explore/riverside-golf-course-me.jpg");
const aerialSource = "https://catalog.data.gov/dataset/national-agriculture-imagery-program-naip-imagery";

export function hasEditorialGuideArtwork(guide: EditorialGuide) {
  return guide.slug === "monterey-coast" || guide.slug === "scottsdale-desert-golf";
}

function guidePhotoCredit(guide: EditorialGuide): PhotoCredit {
  if (guide.slug === "monterey-coast") {
    return {
      title: guide.area,
      author: "Carol M. Highsmith · Library of Congress",
      page: "https://www.loc.gov/resource/highsm.23020/",
      license: "No known restrictions",
    };
  }
  if (guide.slug === "scottsdale-desert-golf") {
    return {
      title: "The Sonoran Desert",
      author: "Haley Bee",
      page: "https://www.pexels.com/photo/desert-landscape-at-golden-hour-with-saguaros-28862126/",
      license: "Pexels License",
      licenseUrl: "https://www.pexels.com/license/",
    };
  }
  if (guide.slug === "bandon-first-visit") {
    return {
      title: guide.area,
      author: "Mwlloyd1216",
      page: "https://commons.wikimedia.org/wiki/File:Golfers_on_the_16th_green_at_Bandon_Dunes.jpg",
      license: "CC BY-SA 4.0",
      licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
    };
  }
  return { title: "Aerial imagery", author: "USDA NAIP via USGS", page: aerialSource, license: "Public domain" };
}

export function ExploreGuidePhoto({ guide, style, editorial = false }: {
  guide: EditorialGuide;
  style: StyleProp<ViewStyle>;
  editorial?: boolean;
}) {
  const monterey = guide.slug === "monterey-coast";
  const sonoran = guide.slug === "scottsdale-desert-golf";
  const source =
    monterey ? (editorial ? editorialArtwork.monterey : montereyCover) :
    sonoran ? (editorial ? editorialArtwork.sonoran : sonoranCover) :
    guide.slug === "bandon-first-visit" ? bandonCover :
    guide.slug === "portland-maine-public-golf" ? portlandCover :
    tripCoverSource(guide.anchor);

  return (
    <View style={[styles.imageFrame, style]}>
      <Image
        accessible={false}
        source={source}
        style={styles.guideImage}
        contentFit="cover"
        contentPosition={editorial && monterey ? { top: "24%" } :
          monterey ? { left: "70%" } : sonoran && !editorial ? { top: "26%" } : "center"}
      />
    </View>
  );
}

export function ExplorePhotoCredits({ guides, imageNotes, additionalCredits = [] }: {
  guides: readonly EditorialGuide[];
  imageNotes?: readonly string[];
  additionalCredits?: readonly PhotoCredit[];
}) {
  const photos = [...guides.map(guidePhotoCredit), ...additionalCredits];
  const credits = [...new Map(photos.map((photo) => [photo.page, photo])).values()];
  return <PhotoCredits credits={credits} imageNotes={imageNotes} />;
}

const styles = StyleSheet.create({
  imageFrame: { overflow: "hidden" },
  guideImage: { width: "100%", height: "100%" },
});
