import { useHeaderHeight } from "expo-router/react-navigation";
import React, { useState } from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Typography";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { skin } from "../skin";
import { colors, spacing, type, radii, tripColors } from "./theme";
import { useMyLogs } from "../lib/data";
import { CompareBar, toggleCompare } from "./golf";
import { PlayedStatus, useMarkCoursePlayed } from "./PlayedStatus";
import { CourseThumbnail } from "./TripPhoto";
import { SaveSheet } from "./SaveSheet";

const shownRating = (r: number) => (r / 2).toFixed(r % 2 ? 1 : 0);

/**
 * My Golf → Played / Want to play pane (was the My courses tab). Sort, open,
 * or pick 2–3 to compare.
 */
export function CourseCollection({ tab }: { tab: "visited" | "want" }) {
  const router = useRouter();
  const headerHeight = useHeaderHeight();
  const { data: logs, isPending, isError, refetch } = useMyLogs();
  const markPlayed = useMarkCoursePlayed();
  const [manage, setManage] = useState<{ id: string; name: string }>();
  const [sort, setSort] = useState<"recent" | "name" | "rating">("recent");
  // Compare mode: rows toggle into a 2–3 course selection instead of opening.
  const [comparing, setComparing] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);

  const rows = (logs ?? [])
    .filter((l) => l.status === tab)
    .sort((a, b) => {
      if (sort === "name") return a.place.name.localeCompare(b.place.name);
      if (sort === "rating") return (b.rating ?? -1) - (a.rating ?? -1);
      return 0; // server order is already most-recent-first
    });

  return (
    <View style={styles.container}>
      <FlatList
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{ padding: spacing.md, paddingTop: headerHeight, paddingBottom: comparing ? 96 : spacing.md }}
        ListHeaderComponent={
          <View style={styles.sortRow}>
            {(["recent", "name", "rating"] as const).map((s) => (
              <Pressable key={s} onPress={() => setSort(s)}>
                <Text style={[styles.sortText, sort === s && { color: colors.primary, fontWeight: "700" }]}>
                  {s === "recent" ? "Recent" : s === "name" ? "A-Z" : "Top rated"}
                </Text>
              </Pressable>
            ))}
            <View style={{ flex: 1 }} />
            <Pressable
              onPress={() => {
                setComparing((c) => !c);
                setPicked([]);
              }}
              hitSlop={6}
            >
              <Text style={[styles.sortText, comparing && { color: colors.primary, fontWeight: "700" }]}>
                {comparing ? "Done" : "Compare"}
              </Text>
            </Pressable>
          </View>
        }
        data={rows}
        keyExtractor={(l) => l.place_id}
        renderItem={({ item }) => (
          <View style={styles.row}>
            <View style={styles.rowTop}>
              <Pressable
                accessibilityRole="button" style={styles.course}
                onPress={() => comparing
                  ? setPicked((p) => toggleCompare(p, item.place.slug))
                  : router.push(`/place/${item.place.slug}`)}
              >
                {comparing && <Ionicons
                  name={picked.includes(item.place.slug) ? "checkbox" : "square-outline"}
                  size={20} color={tripColors.accent}
                />}
                <CourseThumbnail slug={item.place.slug} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.courseName}>{item.place.name}</Text>
                  <Text style={styles.location}>{[item.place.city, item.place.region].filter(Boolean).join(", ")}</Text>
                </View>
              </Pressable>
              {tab === "want" && !comparing && (
                <Pressable accessibilityRole="button" accessibilityLabel={`Manage saved course ${item.place.name}`}
                  onPress={() => setManage({ id: item.place_id, name: item.place.name })} style={styles.iconButton}>
                  <Ionicons name="bookmark" size={21} color={tripColors.accent} />
                </Pressable>
              )}
              {item.rating != null && (
                <View style={styles.rating}>
                  <Ionicons name="star" size={14} color={colors.accent} />
                  <Text style={[type.caption, { color: colors.textPrimary }]}>{shownRating(item.rating)}</Text>
                </View>
              )}
            </View>
            {!comparing && <PlayedStatus name={item.place.name} played={item.status === "visited"} disabled={markPlayed.pending}
              style={styles.status} onMark={() => markPlayed.confirm({ id: item.place_id, name: item.place.name })} />}
          </View>
        )}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons name={tab === "visited" ? "flag-outline" : "bookmark-outline"} size={36} color={colors.textSecondary} />
            <Text style={[type.body, { marginTop: spacing.sm }]}>
              {isPending ? "Loading…" : isError ? "Couldn’t load your courses." : "Nothing here yet."}
            </Text>
            {!isError && <Text style={[type.caption, { marginTop: spacing.xs, textAlign: "center" }]}>
              {tab === "visited"
                ? `Mark a ${skin.vocab.place} as played from its page or the map.`
                : `Tap Save on any ${skin.vocab.place} in Explore.`}
            </Text>}
            {!isPending && (
              <Pressable accessibilityRole="button" style={styles.emptyCta} onPress={() => isError ? void refetch() : router.navigate("/")}>
                <Text style={styles.emptyCtaText}>{isError ? "Try again" : "Explore courses"}</Text>
              </Pressable>
            )}
          </View>
        }
      />
      {manage && <SaveSheet visible placeId={manage.id} placeName={manage.name} onClose={() => setManage(undefined)} />}
      {comparing && (
        <CompareBar
          count={picked.length}
          onClear={() => setPicked([])}
          onCompare={() => router.push(`/compare?slugs=${encodeURIComponent(picked.join(","))}`)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: tripColors.background },
  sortRow: { flexDirection: "row", gap: spacing.md, paddingVertical: spacing.sm },
  sortText: { fontSize: 13, color: colors.textSecondary },
  row: { paddingVertical: 5, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: tripColors.divider },
  rowTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  course: { flex: 1, flexDirection: "row", alignItems: "center", gap: 12, minHeight: 55 },
  courseName: { fontSize: 16, fontWeight: "600", color: tripColors.text },
  location: { fontSize: 13, color: tripColors.secondary },
  iconButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  status: { marginLeft: 95 },
  rating: { flexDirection: "row", alignItems: "center", gap: 4 },
  emptyCta: { marginTop: spacing.md, paddingHorizontal: spacing.lg, height: 44, borderRadius: radii.control, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  emptyCtaText: { color: "#FFF", fontSize: 15, fontWeight: "700" },
  empty: { alignItems: "center", marginTop: spacing.xl * 2, paddingHorizontal: spacing.lg },
});
