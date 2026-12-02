import React, { useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { skin } from "../skin";
import { colors, spacing, type, radii } from "./theme";
import { useMyLogs } from "../lib/data";
import { CompareBar, toggleCompare } from "./golf";

const shownRating = (r: number) => (r / 2).toFixed(r % 2 ? 1 : 0);

/**
 * My Golf → Played / Want to play pane (was the My courses tab). Sort, open,
 * or pick 2–3 to compare.
 */
export function CourseCollection({ tab }: { tab: "visited" | "want" }) {
  const router = useRouter();
  const { data: logs, isPending } = useMyLogs();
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

      <FlatList
        contentContainerStyle={{ padding: spacing.md, paddingTop: 0, paddingBottom: comparing ? 96 : spacing.md }}
        data={rows}
        keyExtractor={(l) => l.place_id}
        renderItem={({ item }) => (
          <Pressable
            style={styles.row}
            onPress={() =>
              comparing
                ? setPicked((p) => toggleCompare(p, item.place.slug))
                : router.push(`/place/${item.place.slug}`)
            }
          >
            {comparing && (
              <Ionicons
                name={picked.includes(item.place.slug) ? "checkbox" : "square-outline"}
                size={20}
                color={picked.includes(item.place.slug) ? colors.primary : colors.textSecondary}
                style={{ marginRight: spacing.sm }}
              />
            )}
            <View style={{ flex: 1 }}>
              <Text style={type.body} numberOfLines={1}>{item.place.name}</Text>
              <Text style={type.caption}>
                {[item.place.city, item.place.region].filter(Boolean).join(", ")}
              </Text>
            </View>
            {item.rating != null && (
              <View style={styles.rating}>
                <Ionicons name="star" size={14} color={colors.accent} />
                <Text style={[type.caption, { color: colors.textPrimary }]}>{shownRating(item.rating)}</Text>
              </View>
            )}
          </Pressable>
        )}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons name={tab === "visited" ? "flag-outline" : "bookmark-outline"} size={36} color={colors.textSecondary} />
            <Text style={[type.body, { marginTop: spacing.sm }]}>
              {isPending ? "Loading…" : "Nothing here yet."}
            </Text>
            <Text style={[type.caption, { marginTop: spacing.xs, textAlign: "center" }]}>
              {tab === "visited"
                ? `Mark a ${skin.vocab.place} as played from its page or the map.`
                : `Tap Save on any ${skin.vocab.place} in Explore.`}
            </Text>
            {!isPending && (
              <Pressable style={styles.emptyCta} onPress={() => router.navigate("/")}>
                <Text style={styles.emptyCtaText}>Explore courses</Text>
              </Pressable>
            )}
          </View>
        }
      />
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
  container: { flex: 1, backgroundColor: colors.background },
  sortRow: { flexDirection: "row", gap: spacing.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  sortText: { fontSize: 13, color: colors.textSecondary },
  row: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  rating: { flexDirection: "row", alignItems: "center", gap: 4 },
  emptyCta: { marginTop: spacing.md, paddingHorizontal: spacing.lg, height: 44, borderRadius: radii.control, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  emptyCtaText: { color: "#FFF", fontSize: 15, fontWeight: "700" },
  empty: { alignItems: "center", marginTop: spacing.xl * 2, paddingHorizontal: spacing.lg },
});
