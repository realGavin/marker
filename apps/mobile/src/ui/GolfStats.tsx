import { useHeaderHeight } from "expo-router/react-navigation";
import React from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "./Typography";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { colors, spacing, type, radii } from "./theme";
import { stateName } from "../lib/pins";
import type { MyLog } from "../lib/data";
import { usePurchases } from "../providers/purchases";

/** My Golf → Stats pane (moved from Profile): played courses by state. Pro feature, unchanged. */
export function GolfStats({ logs }: { logs: MyLog[] }) {
  const router = useRouter();
  const headerHeight = useHeaderHeight();
  const { isPro } = usePurchases();
  return (
    <ScrollView contentInsetAdjustmentBehavior="never" contentContainerStyle={{ padding: spacing.md, paddingTop: headerHeight }}>
      <View style={styles.card}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.xs }}>
          <Text style={type.heading}>Played, by state</Text>
          {!isPro && <Ionicons name="lock-closed" size={14} color={colors.accent} />}
        </View>
        {isPro ? (
          <StatsByRegion logs={logs} />
        ) : (
          <Pressable onPress={() => router.push("/paywall")}>
            <Text style={[type.caption, { marginTop: spacing.xs }]}>Breakdowns by state — unlock with Pro.</Text>
          </Pressable>
        )}
      </View>
    </ScrollView>
  );
}

function StatsByRegion({ logs }: { logs: MyLog[] }) {
  const byRegion = new Map<string, number>();
  for (const l of logs) {
    if (l.status !== "visited" || !l.place.region) continue;
    byRegion.set(l.place.region, (byRegion.get(l.place.region) ?? 0) + 1);
  }
  const rows = [...byRegion.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  if (rows.length === 0) {
    return <Text style={[type.caption, { marginTop: spacing.xs }]}>Log somewhere to see your breakdown.</Text>;
  }
  return (
    <View style={{ marginTop: spacing.sm, gap: 4 }}>
      {rows.map(([region, n]) => (
        <View key={region} style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <Text style={type.body}>{stateName(region)}</Text>
          <Text style={[type.body, { fontWeight: "700", color: colors.primary }]}>{n}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: radii.card, padding: spacing.md },
});
