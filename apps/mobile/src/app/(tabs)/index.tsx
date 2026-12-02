import React, { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { colors, spacing } from "../../ui/theme";
import { Discover } from "../../ui/Discover";
import { ExploreMap, type ExploreFocus, type ExploreFocusRequest } from "../../ui/ExploreMap";

type Mode = "discover" | "map";
const MODE_KEY = "explore-mode-v1";

/**
 * Explore tab (V2, decision 0004): two equal modes over the same catalogue.
 * Discover is for "find me somewhere good"; Map is for "I know roughly
 * where". The last-used mode is remembered on this device. Discover can hand
 * the map a focus (a city, a course, a filter) and switch to it.
 */
export default function ExploreScreen() {
  const [mode, setMode] = useState<Mode | null>(null);
  // The map mounts on first use and then stays mounted, so its camera and
  // filters survive switching back and forth.
  const [mapMounted, setMapMounted] = useState(false);
  const [focus, setFocus] = useState<ExploreFocus | null>(null);

  useEffect(() => {
    AsyncStorage.getItem(MODE_KEY)
      .then((m) => setMode(m === "map" ? "map" : "discover"))
      .catch(() => setMode("discover"));
  }, []);

  useEffect(() => {
    if (mode === "map") setMapMounted(true);
  }, [mode]);

  const choose = (m: Mode) => {
    setMode(m);
    AsyncStorage.setItem(MODE_KEY, m).catch(() => {});
  };

  const showOnMap = (f: ExploreFocusRequest) => {
    setFocus({ ...f, nonce: Date.now() });
    choose("map");
  };

  if (!mode) return <View style={styles.container} />;

  return (
    <View style={styles.container}>
      <View style={styles.segment}>
        {(["discover", "map"] as const).map((m) => (
          <Pressable
            key={m}
            style={[styles.segmentButton, mode === m && styles.segmentActive]}
            onPress={() => choose(m)}
            accessibilityRole="tab"
            accessibilityState={{ selected: mode === m }}
          >
            <Text style={[styles.segmentText, mode === m && { color: "#FFF" }]}>
              {m === "discover" ? "Discover" : "Map"}
            </Text>
          </Pressable>
        ))}
      </View>
      <View style={{ flex: 1 }}>
        {mode === "discover" && <Discover onShowOnMap={showOnMap} />}
        {mapMounted && (
          <View style={[StyleSheet.absoluteFill, mode !== "map" && { display: "none" }]}>
            <ExploreMap focus={focus} />
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  segment: {
    flexDirection: "row",
    marginHorizontal: spacing.md,
    marginTop: spacing.xs,
    marginBottom: spacing.xs,
    backgroundColor: colors.surface,
    borderRadius: 3,
    padding: 3,
    borderWidth: 1,
    borderColor: colors.hairline,
  },
  segmentButton: { flex: 1, height: 34, borderRadius: 3, alignItems: "center", justifyContent: "center" },
  segmentActive: { backgroundColor: colors.primary },
  segmentText: { fontSize: 14, fontWeight: "600", color: colors.textPrimary },
});
