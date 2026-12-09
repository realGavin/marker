import { useHeaderHeight } from "expo-router/react-navigation";
import React from "react";
import { Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../../ui/Typography";
import { useLocalSearchParams, useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { editorialGuides, type GuideLink } from "../../lib/editorial-guides";
import { TripPhoto } from "../../ui/TripPhoto";
import { ExploreGuidePhoto, ExplorePhotoCredits } from "../../ui/ExploreGuidePhoto";
import { spacing, tripColors, type } from "../../ui/theme";

export default function ExploreGuide() {
  const headerHeight = useHeaderHeight();
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const router = useRouter();
  const guide = editorialGuides.find((entry) => entry.slug === slug);
  if (!guide) return <View style={[styles.content, { paddingTop: headerHeight + spacing.page }]}><Text style={styles.body}>This guide is unavailable.</Text></View>;

  return (
    <ScrollView style={styles.page} contentInsetAdjustmentBehavior="never" contentContainerStyle={[styles.content, { paddingTop: headerHeight + spacing.page }]}>
      <ExploreGuidePhoto guide={guide} style={styles.cover} />
      <Text style={styles.label}>{guide.area}</Text>
      <Text accessibilityRole="header" style={styles.title}>{guide.title}</Text>
      <Text style={styles.body}>{guide.intro}</Text>
      <Pressable
        accessibilityRole="button"
        style={styles.map}
        onPress={() => router.navigate({ pathname: "/", params: { mapCourse: guide.anchor, mapRequest: String(Date.now()) } })}
      >
        <Ionicons name="map-outline" size={22} color={tripColors.text} />
        <Text style={styles.link}>Show on map</Text>
      </Pressable>
      <Text accessibilityRole="header" style={styles.heading}>Courses to play</Text>
      {guide.courses.map((course) => (
        <View key={course.slug} style={styles.course}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${course.title}. ${course.reason}`}
            onPress={() => router.push(`/place/${course.slug}`)}
            style={styles.courseRow}
          >
            <View style={styles.thumbnail}><TripPhoto slug={course.slug} height={54} placeholder /></View>
            <View style={styles.courseText}>
              <Text style={styles.courseTitle}>{course.title}</Text>
              <Text style={styles.meta}>{course.reason}</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={tripColors.secondary} />
          </Pressable>
          <SourceLink link={course.source} />
        </View>
      ))}
      {guide.planning && (
        <View style={styles.notes}>
          <Text accessibilityRole="header" style={styles.heading}>Before you go</Text>
          <Text style={styles.body}>{guide.planning.text}</Text>
          {guide.planning.links.map((link) => <SourceLink key={link.url} link={link} />)}
        </View>
      )}
      <ExplorePhotoCredits guides={[guide]} />
    </ScrollView>
  );
}

function SourceLink({ link }: { link: GuideLink }) {
  return (
    <Pressable accessibilityRole="link" style={styles.source} onPress={() => Linking.openURL(link.url).catch(() => {})}>
      <Text style={styles.sourceText}>{link.label}</Text>
      <Ionicons name="open-outline" size={14} color={tripColors.accent} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: tripColors.background },
  content: { padding: spacing.page, gap: spacing.sm, paddingBottom: 48, backgroundColor: tripColors.background },
  cover: { width: "100%", aspectRatio: 1.75, borderRadius: 15, backgroundColor: tripColors.divider },
  label: { color: "#76591F", fontSize: 13, fontWeight: "700", marginTop: spacing.md },
  title: { ...type.editorialTitle, fontSize: 32 },
  heading: { color: tripColors.text, fontSize: 23, fontWeight: "700", letterSpacing: -0.45 },
  body: { color: tripColors.text, fontSize: 15, lineHeight: 22 },
  map: { flexDirection: "row", gap: spacing.sm, alignItems: "center", alignSelf: "flex-start", minHeight: 44, marginBottom: spacing.md },
  link: { color: tripColors.text, fontSize: 16, fontWeight: "600" },
  course: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: tripColors.divider, paddingVertical: spacing.sm },
  courseRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 54 },
  thumbnail: { width: 74, height: 54, borderRadius: 9, backgroundColor: tripColors.divider, overflow: "hidden" },
  courseText: { flex: 1, gap: 3 },
  courseTitle: { color: tripColors.text, fontSize: 16, fontWeight: "700" },
  meta: { color: tripColors.secondary, fontSize: 13, lineHeight: 18 },
  notes: { marginTop: spacing.lg, gap: spacing.sm },
  source: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start" },
  sourceText: { color: "#76591F", fontSize: 13, fontWeight: "600", flexShrink: 1 },
});
