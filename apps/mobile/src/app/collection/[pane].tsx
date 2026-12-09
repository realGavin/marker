import { useHeaderHeight } from "expo-router/react-navigation";
import React, { useRef, useState } from "react";
import { Alert, Keyboard, Pressable, ScrollView, View } from "react-native";
import { Text, TextInput } from "../../ui/Typography";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { fetchPlaceBySlug, useMyLogs } from "../../lib/data";
import { searchPins, type Pin } from "../../lib/pins";
import { CourseCollection } from "../../ui/CourseCollection";
import { ListsPane } from "../../ui/ListsPane";
import { useMarkCoursePlayed } from "../../ui/PlayedStatus";
import { GolfStats } from "../../ui/GolfStats";
import { StatusScreen } from "../../ui/StatusScreen";
import { colors, radii, spacing, tripColors, type } from "../../ui/theme";

const titles = { log: "Log a played course", visited: "Played courses", want: "Want to play", lists: "My lists", stats: "Stats" };

export default function CollectionScreen() {
  const headerHeight = useHeaderHeight();
  const { pane } = useLocalSearchParams<{ pane: keyof typeof titles }>();
  const logs = useMyLogs();
  if (!Object.hasOwn(titles, pane)) return <StatusScreen title="Collection unavailable" />;
  return (
    <View style={{ flex: 1, backgroundColor: tripColors.background }}>
      <Stack.Screen options={{ title: pane === "lists" ? "" : titles[pane], headerBackButtonDisplayMode: "minimal", headerShadowVisible: false }} />
      {(pane === "visited" || pane === "want") && <CourseCollection key={pane} tab={pane} />}
      {pane === "lists" && <ListsPane />}
      {pane === "stats" && (logs.data ? <GolfStats logs={logs.data} /> :
        logs.isError ? <StatusScreen title="Couldn’t load stats" onRetry={() => logs.refetch()} /> : <Text style={[type.body, { marginTop: headerHeight }]}>Loading stats…</Text>)}
      {pane === "log" && <LogCourse />}
    </View>
  );
}

function LogCourse() {
  const headerHeight = useHeaderHeight();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const markPlayed = useMarkCoursePlayed();
  const { data: logs } = useMyLogs();
  const played = new Set(logs?.filter(log => log.status === "visited").map(log => log.place.slug));
  const matches = query.trim().length >= 2 ? searchPins(query.trim(), 12) : [];
  const confirm = (course: Pin) => {
    if (played.has(course.slug)) {
      router.push({ pathname: "/place/[slug]", params: { slug: course.slug } });
      return;
    }
    Alert.alert("Mark as played?", course.name, [
      { text: "Cancel", style: "cancel" },
      { text: "Mark as played", onPress: async () => {
        if (saving.current) return;
        saving.current = true;
        setBusy(true);
        try {
          const place = await fetchPlaceBySlug(course.slug);
          Keyboard.dismiss();
          await markPlayed.mark(place, { onRatingClose: () => router.dismissTo("/my-golf") });
        } catch {
          Alert.alert("Couldn’t log course", "Check your connection and try again.");
        } finally {
          saving.current = false;
          setBusy(false);
        }
      } },
    ]);
  };
  return (
    <ScrollView contentInsetAdjustmentBehavior="never" keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: spacing.page, paddingTop: headerHeight + spacing.page, gap: spacing.sm }}>
      <TextInput autoFocus value={query} onChangeText={setQuery} accessibilityLabel="Search courses"
        placeholder="Search by course or city" autoCorrect={false} clearButtonMode="while-editing"
        style={{ minHeight: 48, paddingHorizontal: spacing.md, backgroundColor: colors.surface, color: colors.primary, borderRadius: radii.control }} />
      {matches.map(course => (
        <Pressable key={course.slug} accessibilityRole="button" disabled={busy} onPress={() => confirm(course)}
          style={{ minHeight: 50, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.hairline }}>
          <Text style={type.body}>{course.name}</Text>
          <Text style={type.caption}>{[course.city, course.region, played.has(course.slug) && "Played"].filter(Boolean).join(" · ")}</Text>
        </Pressable>
      ))}
      {query.trim().length >= 2 && !matches.length && <Text style={type.caption}>No matching courses. Try a city or another spelling.</Text>}
      {busy && <Text accessibilityLiveRegion="polite" style={type.caption}>Saving course…</Text>}
    </ScrollView>
  );
}
