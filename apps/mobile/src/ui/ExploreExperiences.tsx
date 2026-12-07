import React, { useState } from "react";
import { Image, Pressable, StyleSheet, useWindowDimensions, View, type ImageSourcePropType } from "react-native";
import { courseExperiences, type CourseExperienceTag } from "../lib/course-experiences";
import { editorialArtwork } from "./EditorialArtwork";
import { Text } from "./Typography";
import { spacing, tripColors, type } from "./theme";

// Illustrative category landscapes. Course pages use their own sourced photos.
const photos: Record<CourseExperienceTag, ImageSourcePropType> = {
  "near-coast": editorialArtwork.coastal,
  arid: require("../../assets/explore/experience/desert.jpg"),
  wooded: require("../../assets/explore/experience/woodland.jpg"),
  mountain: require("../../assets/explore/experience/mountain.jpg"),
  links: require("../../assets/explore/experience/links.jpg"),
  open: require("../../assets/explore/experience/wide-open.jpg"),
};

export function ExploreExperiences({ onSelect }: { onSelect: (tag: CourseExperienceTag) => void }) {
  const { fontScale } = useWindowDimensions();
  const columns = fontScale > 1.35 ? 2 : 3;
  const [gridWidth, setGridWidth] = useState(0);
  const tileWidth = (gridWidth - (columns - 1) * spacing.sm) / columns;

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>Experience</Text>
      <View
        style={styles.grid}
        onLayout={({ nativeEvent: { layout } }) => {
          if (layout.width > 0) setGridWidth(layout.width);
        }}
      >
        {tileWidth > 0 && courseExperiences.map(({ tag, title }) => (
          <Pressable
            key={tag}
            accessibilityRole="button"
            accessibilityLabel={title}
            accessibilityHint="Browses matching courses across the United States"
            style={[styles.tile, { width: tileWidth }]}
            onPress={() => onSelect(tag)}
          >
            <Image
              accessible={false}
              source={photos[tag]}
              resizeMode="cover"
              style={[styles.photo, { width: tileWidth, height: tileWidth * 4 / 3 }]}
            />
            <Text style={styles.caption}>{title}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    width: "100%",
    maxWidth: 640,
    alignSelf: "center",
    paddingHorizontal: spacing.page,
    marginBottom: spacing.section,
  },
  heading: { ...type.editorialTitle, fontSize: 23, marginBottom: spacing.md },
  grid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: spacing.md },
  tile: { gap: 6 },
  photo: { borderRadius: 12, backgroundColor: tripColors.divider },
  caption: { fontSize: 15, fontWeight: "500", color: tripColors.text },
});
