import React, { useCallback, useEffect, useState } from "react";
import { Keyboard, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Tabs, useFocusEffect, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Discover } from "../../ui/Discover";
import { ExploreMap, type ExploreFocus, type ExploreFocusRequest } from "../../ui/ExploreMap";
import { editorCharcoal, useTabDockStyle } from "../../ui/EditorialChrome";

type Mode = "discover" | "map";
const MODE_KEY = "explore-mode-v1";

export default function ExploreScreen() {
  const { mapCourse, mapRequest } = useLocalSearchParams<{ mapCourse?: string; mapRequest?: string }>();
  const [focused, setFocused] = useState(false);
  const [mode, setMode] = useState<Mode | null>(null);
  const [mapMounted, setMapMounted] = useState(false);
  const [discoverMounted, setDiscoverMounted] = useState(false);
  const [focus, setFocus] = useState<ExploreFocus | null>(null);

  useEffect(() => {
    AsyncStorage.getItem(MODE_KEY)
      .then((value) => setMode((current) => current ?? (value === "map" ? "map" : "discover")))
      .catch(() => setMode((current) => current ?? "discover"));
  }, []);

  const choose = (next: Mode) => {
    Keyboard.dismiss();
    setMode(next);
    AsyncStorage.setItem(MODE_KEY, next).catch(() => {});
  };

  useEffect(() => {
    if (mode === "map") setMapMounted(true);
    if (mode === "discover") setDiscoverMounted(true);
  }, [mode]);

  useEffect(() => {
    if (!mapCourse || !mapRequest) return;
    setFocus({ kind: "place", slug: mapCourse, nonce: Number(mapRequest) });
    setMode("map");
    AsyncStorage.setItem(MODE_KEY, "map").catch(() => {});
  }, [mapCourse, mapRequest]);

  const showOnMap = (request: ExploreFocusRequest) => {
    setFocus({ ...request, nonce: Date.now() });
    choose("map");
  };


  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => setFocused(false);
  }, []));

  const inMap = mode === "map";
  const dock = useTabDockStyle();
  return (
    <SafeAreaView edges={[]} style={styles.page}>
      <Tabs.Screen options={{ tabBarStyle: inMap ? styles.hidden : dock }} />
      {focused && inMap && <StatusBar style="light" />}
      <View style={styles.content}>
        {(mode === "discover" || discoverMounted) && (
          <View style={[StyleSheet.absoluteFill, mode !== "discover" && styles.hidden]}>
            <Discover
              active={focused && mode === "discover"}
              onShowOnMap={showOnMap}
              onOpenMap={() => choose("map")}
            />
          </View>
        )}
        {(mode === "map" || mapMounted) && (
          <View style={[StyleSheet.absoluteFill, mode !== "map" && styles.hidden]}>
            <ExploreMap
              focus={focus}
              onBack={() => choose("discover")}
            />
          </View>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: editorCharcoal },
  content: { flex: 1 },
  hidden: { display: "none" },
});
