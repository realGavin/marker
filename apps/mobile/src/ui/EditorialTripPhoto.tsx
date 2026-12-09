import { Image, type ImageContentPosition } from "expo-image";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { editorialArtwork } from "./EditorialArtwork";

interface TripCover {
  source: number;
  title: string;
  region: string;
  position?: ImageContentPosition;
}

export const editorialTripCovers: Readonly<Partial<Record<string, TripCover>>> = {
  "scottsdale-winter": {
    source: editorialArtwork.sonoran,
    title: "The Sonoran Desert",
    region: "Arizona",
  },
  "bandon-pilgrimage": {
    source: editorialArtwork.bandon,
    title: "Bandon and the Oregon Coast",
    region: "Oregon",
    position: { top: "41%" },
  },
  "monterey-weekend": {
    source: editorialArtwork.monterey,
    title: "The Monterey Coast",
    region: "California",
    position: { top: "55%" },
  },
  "wisconsin-loop": {
    source: require("../../assets/course-albums/whistling-illustration.jpg"),
    title: "The Wisconsin Loop",
    region: "Wisconsin",
  },
  "pinehurst-sandhills": {
    source: require("../../assets/course-albums/pinehurst-illustration.jpg"),
    title: "The Pinehurst Sandhills",
    region: "North Carolina",
  },
  "puget-sound-weekend": {
    source: require("../../assets/course-albums/chambers-illustration.jpg"),
    title: "Golf on Puget Sound",
    region: "Washington",
  },
};

export const tripCoverImageNotes = [
  "The Monterey Coast and Sonoran Desert covers are editorial illustrations. The Bandon, Wisconsin, Pinehurst and Puget Sound covers are AI-rendered.",
];

export function EditorialTripPhoto({ cover, style }: { cover: TripCover; style: StyleProp<ViewStyle> }) {
  return (
    <View style={[style, styles.frame]}>
      <Image
        accessible={false}
        source={cover.source}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        contentPosition={cover.position ?? "center"}
      />
    </View>
  );
}

const styles = StyleSheet.create({ frame: { overflow: "hidden" } });
