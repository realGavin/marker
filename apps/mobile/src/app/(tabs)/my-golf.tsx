import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { skin } from "../../skin";
import { colors, spacing, type, radii } from "../../ui/theme";
import { useAuth } from "../../providers/auth";
import { useLists, useMyLogs } from "../../lib/data";
import { CourseCollection } from "../../ui/CourseCollection";
import { ListsPane } from "../../ui/ListsPane";
import { GolfStats } from "../../ui/GolfStats";
import { SignInPrompt } from "../../ui/SignInPrompt";
import { PassportStrip } from "../../ui/Passport";

type Pane = "visited" | "want" | "lists" | "stats";

/**
 * My Golf tab (V2, decision 0004): everything the golfer has collected, in
 * one place — played, want to play, lists, and stats — under a footprint
 * header. Replaces the separate My courses and Lists tabs, and takes the
 * stats card from Profile.
 */
export default function MyGolfScreen() {
  const { session } = useAuth();
  const { data: logs } = useMyLogs();
  const { data: lists } = useLists();
  const [pane, setPane] = useState<Pane>("visited");

  if (!session) {
    return (
      <View style={styles.container}>
        <SignInPrompt
          icon="golf-outline"
          title="Your golf, all in one place"
          body="Sign in to keep the courses you've played, the ones you want to play, and your lists."
        />
      </View>
    );
  }

  const played = (logs ?? []).filter((l) => l.status === "visited");
  const want = (logs ?? []).filter((l) => l.status === "want");
  const states = new Set(played.map((l) => l.place.region).filter(Boolean)).size;
  const myLists = (lists ?? []).filter((l) => l.owner_id !== null).length;

  const footprint: Array<{ n: number; label: string; pane: Pane }> = [
    { n: played.length, label: skin.vocab.visited, pane: "visited" },
    { n: want.length, label: "To play", pane: "want" },
    { n: states, label: states === 1 ? "State" : "States", pane: "stats" },
    { n: myLists, label: myLists === 1 ? "List" : "Lists", pane: "lists" },
  ];
  const panes: Array<{ key: Pane; label: string }> = [
    { key: "visited", label: skin.vocab.visited },
    { key: "want", label: skin.vocab.wantTo },
    { key: "lists", label: "Lists" },
    { key: "stats", label: "Stats" },
  ];

  return (
    <View style={styles.container}>
      <PassportStrip />
      <View style={styles.footprint}>
        {footprint.map((f, i) => (
          <Pressable
            key={f.label}
            style={[styles.stat, i < footprint.length - 1 && styles.statDivider]}
            onPress={() => setPane(f.pane)}
          >
            <Text style={type.numeral}>{logs ? f.n : "–"}</Text>
            <Text style={type.label} numberOfLines={1}>
              {f.label}
            </Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.segment}>
        {panes.map((p) => (
          <Pressable
            key={p.key}
            style={[styles.segmentButton, pane === p.key && styles.segmentActive]}
            onPress={() => setPane(p.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: pane === p.key }}
          >
            <Text style={[styles.segmentText, pane === p.key && { color: colors.textPrimary }]} numberOfLines={1}>
              {p.label}
            </Text>
          </Pressable>
        ))}
      </View>

      <View style={{ flex: 1 }}>
        {pane === "visited" && <CourseCollection tab="visited" />}
        {pane === "want" && <CourseCollection tab="want" />}
        {pane === "lists" && <ListsPane />}
        {pane === "stats" && <GolfStats logs={logs ?? []} />}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  footprint: {
    flexDirection: "row",
    marginHorizontal: spacing.page,
    marginTop: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    paddingVertical: spacing.md,
  },
  stat: { flex: 1, alignItems: "center", gap: 2 },
  statDivider: { borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.hairline },
  // Compact segmented control (design tokens, decision 0005): quiet track,
  // selected segment raised on white — not a solid brand-colour bar.
  segment: {
    flexDirection: "row",
    marginHorizontal: spacing.page,
    marginTop: spacing.xs,
    marginBottom: spacing.sm,
    backgroundColor: colors.hairline,
    borderRadius: radii.control,
    padding: 2,
  },
  segmentButton: { flex: 1, height: 32, borderRadius: radii.control - 2, alignItems: "center", justifyContent: "center" },
  segmentActive: {
    backgroundColor: colors.surface,
    shadowColor: "#000",
    shadowOpacity: 0.08,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  segmentText: { fontSize: 14, fontWeight: "600", color: colors.textSecondary },
});
