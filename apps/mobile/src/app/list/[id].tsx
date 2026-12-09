import React, { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, Alert, FlatList, Pressable, Share, StyleSheet, View } from "react-native";
import { Stack, useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth, useRequireSignIn } from "../../providers/auth";
import { spacing, tripColors, type } from "../../ui/theme";
import {
  useListItems, useLists, useMyLogs, useRemoveFromList, useSaveTripCourses, useShortlistedPlaceIds,
  type ListItemRow,
} from "../../lib/data";
import { trackCourseEvent } from "../../lib/events";
import { CollectionCover, collectionPhotoCredits, collectionPhotoNotes, featuredCollection } from "../../ui/CollectionCover";
import { EditorialGlass, EditorialGlassProvider } from "../../ui/EditorialChrome";
import { CompareBar, toggleCompare } from "../../ui/golf";
import { PhotoCredits } from "../../ui/PhotoCredits";
import { PlayedStatus, useMarkCoursePlayed } from "../../ui/PlayedStatus";
import { SaveSheet } from "../../ui/SaveSheet";
import { CourseThumbnail } from "../../ui/TripPhoto";
import { showTripMenu } from "../../ui/TripCourses";
import { Text } from "../../ui/Typography";

type Course = ListItemRow["place"];

export default function ListScreen() {
  return <EditorialGlassProvider><CollectionScreen /></EditorialGlassProvider>;
}

function CollectionScreen() {
  const focused = useIsFocused();
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { session } = useAuth();
  const requireSignIn = useRequireSignIn();
  const { top, bottom } = useSafeAreaInsets();
  const lists = useLists();
  const itemsQuery = useListItems(id ?? "");
  const logs = useMyLogs();
  const shortlists = useShortlistedPlaceIds();
  const removeFromList = useRemoveFromList();
  const save = useSaveTripCourses();
  const markPlayed = useMarkCoursePlayed();
  const shortlistedIds = new Set(shortlists.data);
  const [comparing, setComparing] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [savedCourse, setSavedCourse] = useState<Course>();
  const [saveSheet, setSaveSheet] = useState<{ course: Course; move: boolean }>();
  const [working, setWorking] = useState<string>();
  const workingRef = useRef(false);

  const list = lists.data?.find((entry) => entry.id === id);
  const items = itemsQuery.data ?? [];
  const isMine = !!session && list?.owner_id === session.user.id;
  const visited = new Set(logs.data?.filter((log) => log.status === "visited").map((log) => log.place_id));
  const wanted = new Set(logs.data?.filter((log) => log.status === "want").map((log) => log.place_id));
  const done = items.filter(({ place }) => visited.has(place.id)).length;
  const progress = session && logs.data ? `${done} of ${items.length} played` : `${items.length} courses`;

  useEffect(() => {
    if (!savedCourse) return;
    const timer = setTimeout(() => setSavedCourse(undefined), 7000);
    return () => clearTimeout(timer);
  }, [savedCourse]);

  const shareList = () => {
    if (!list) return;
    const lines = [list.title, list.description, progress, "", ...items.map(({ place }) => {
      const location = [place.city, place.region].filter(Boolean).join(", ");
      return `${visited.has(place.id) ? "✓" : "•"} ${place.name}${location ? ` (${location})` : ""}`;
    })];
    void Share.share({ message: lines.filter((line) => line != null).join("\n") }).catch(() => {});
  };

  const openCourse = (course: Course) => router.push({ pathname: "/place/[slug]", params: { slug: course.slug } });
  const manageCourse = (course: Course) =>
    Alert.alert("Remove from shortlist?", course.name, [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => {
        if (id) removeFromList.mutate({ listId: id, placeId: course.id }, {
          onError: () => Alert.alert("Couldn’t remove course", "Check your connection and try again."),
        });
      } },
    ]);

  const submit = async (course: Course, action: () => Promise<unknown>, errorTitle: string) => {
    if (workingRef.current) return;
    workingRef.current = true;
    setWorking(course.id);
    try {
      await action();
    } catch {
      Alert.alert(errorTitle, "Check your connection and try again.");
    } finally {
      workingRef.current = false;
      setWorking(undefined);
    }
  };

  const saveCourse = (course: Course) => {
    if (!requireSignIn("Sign in to save courses to Want to play and your shortlists.")) return;
    if (wanted.has(course.id) || visited.has(course.id) || shortlistedIds.has(course.id) || isMine || !logs.data || !shortlists.data) {
      setSaveSheet({ course, move: false });
      return;
    }
    void submit(course, async () => {
      await save.mutateAsync([course.id]);
      trackCourseEvent(course.id, "save");
      setSavedCourse(course);
      AccessibilityInfo.announceForAccessibility("Saved to Want to play");
    }, "Couldn’t save course");
  };

  const back = () => router.canGoBack() ? router.back() : router.replace("/");

  return (
    <View style={styles.page}>
      <Stack.Screen options={{ headerShown: false }} />
      {focused && <StatusBar style="dark" />}
      <View pointerEvents="box-none" style={[styles.toolbar, { top }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" style={styles.toolbarButton} onPress={back}>
          <EditorialGlass radius={22} light />
          <Ionicons name="chevron-back" size={24} color={tripColors.text} />
        </Pressable>
        {list && (
          <Pressable accessibilityRole="button" accessibilityLabel="Collection options" style={styles.toolbarButton}
            onPress={() => showTripMenu(list.title, [
              { label: comparing ? "Done comparing" : "Compare courses", action: () => { setComparing(!comparing); setPicked([]); } },
              { label: "Share collection", action: shareList },
            ])}
          >
            <EditorialGlass radius={22} light />
            <Ionicons name="ellipsis-horizontal" size={22} color={tripColors.text} />
          </Pressable>
        )}
      </View>
      {lists.isError || itemsQuery.isError || (!lists.isPending && !list) ? (
        <View style={styles.center}>
          <Text style={styles.subtitle}>{lists.isError || itemsQuery.isError ? "Couldn’t load this collection" : "Collection not found"}</Text>
          <Pressable accessibilityRole="button" style={styles.iconButton} onPress={() => {
            if (lists.isError || itemsQuery.isError) {
              void lists.refetch();
              void itemsQuery.refetch();
            } else back();
          }}>
            <Text style={styles.courseName}>{lists.isError || itemsQuery.isError ? "Try again" : "Go back"}</Text>
          </Pressable>
        </View>
      ) : lists.isPending || itemsQuery.isPending ? (
        <View style={styles.center}><ActivityIndicator color={tripColors.text} /></View>
      ) : (
        <FlatList
          contentInsetAdjustmentBehavior="never"
          contentContainerStyle={[styles.content, { paddingTop: top + 44 + spacing.xs * 2, paddingBottom: bottom + (comparing || savedCourse ? 90 : 20) }]}
          data={items}
          keyExtractor={({ place }) => place.id}
          ListHeaderComponent={
            <View style={styles.header}>
              <Text accessibilityRole="header" style={styles.title}>{list?.title}</Text>
              {list?.description && <Text style={styles.subtitle}>{list.slug === featuredCollection ? "Public courses worth a trip." : list.description}</Text>}
              <Text style={styles.progress}>{progress}</Text>
              {items.length > 0 && <CollectionCover slug={list?.slug} firstCourse={items[0].place.slug} height={156} />}
            </View>
          }
          renderItem={({ item: { place } }) => {
            const location = [place.city, place.region].filter(Boolean).join(", ");
            const played = visited.has(place.id);
            const saved = wanted.has(place.id) || shortlistedIds.has(place.id) || isMine;
            const selected = picked.includes(place.slug);
            const open = () => comparing ? setPicked((current) => toggleCompare(current, place.slug)) : openCourse(place);
            return (
              <View style={styles.row}>
                <Pressable accessibilityRole="button" accessibilityLabel={`${place.name}${location ? `, ${location}` : ""}`}
                  accessibilityState={comparing ? { selected } : undefined} onPress={open} style={styles.courseMain}>
                  {comparing && <Ionicons name={selected ? "checkbox" : "square-outline"} size={20} color={tripColors.accent} />}
                  <CourseThumbnail slug={place.slug} />
                  <View style={styles.courseCopy}>
                    <Text style={styles.courseName}>{place.name}</Text>
                    {!!location && <Text style={styles.location}>{location}</Text>}
                  </View>
                </Pressable>
                {!comparing && (
                  <>
                    <View style={styles.rowActions}>
                      <Pressable accessibilityRole="button" accessibilityLabel={`${saved ? "Manage saved course" : "Save"} ${place.name}`}
                        disabled={!!working} onPress={() => saveCourse(place)} style={styles.iconButton}>
                        <Ionicons name={saved ? "bookmark" : "bookmark-outline"} size={21} color={saved ? tripColors.accent : tripColors.text} />
                      </Pressable>
                      {isMine && <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${place.name} from shortlist`}
                        onPress={() => manageCourse(place)} style={styles.iconButton}>
                        <Ionicons name="ellipsis-horizontal" size={18} color={tripColors.secondary} />
                      </Pressable>}
                    </View>
                    <PlayedStatus name={place.name} played={played} disabled={!!working || markPlayed.pending}
                      onMark={() => markPlayed.confirm(place, () => setSavedCourse((current) => current?.id === place.id ? undefined : current))}
                      style={styles.statusLine} />
                  </>
                )}
              </View>
            );
          }}
          ListEmptyComponent={<Text style={styles.subtitle}>No courses in this shortlist yet.</Text>}
          ListFooterComponent={items.length > 0 ? <PhotoCredits
            credits={list?.slug === featuredCollection ? collectionPhotoCredits : []}
            imageNotes={collectionPhotoNotes}
          /> : undefined}
        />
      )}
      {savedCourse && !comparing && (
        <View style={[styles.toast, { bottom: bottom + 8 }]} accessibilityLiveRegion="polite">
          <Ionicons name="bookmark-outline" size={19} color="#FFF" />
          <Text style={styles.toastText}>Saved to Want to play</Text>
          <Pressable accessibilityRole="button" onPress={() => {
            setSaveSheet({ course: savedCourse, move: true });
            setSavedCourse(undefined);
          }} style={styles.iconButton}>
            <Text style={styles.change}>Change</Text>
          </Pressable>
        </View>
      )}
      {comparing && (
        <CompareBar count={picked.length} onClear={() => setPicked([])}
          onCompare={() => router.push(`/compare?slugs=${encodeURIComponent(picked.join(","))}`)} />
      )}
      {session && saveSheet && <SaveSheet visible placeId={saveSheet.course.id} placeName={saveSheet.course.name}
        moveFromWant={saveSheet.move} onClose={() => setSaveSheet(undefined)} />}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: tripColors.background },
  toolbar: { position: "absolute", left: 0, right: 0, zIndex: 1, flexDirection: "row", justifyContent: "space-between", paddingHorizontal: spacing.page, paddingVertical: spacing.xs },
  toolbarButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  center: { flex: 1, justifyContent: "center", alignItems: "center", padding: spacing.page },
  content: { paddingHorizontal: spacing.page },
  header: { gap: 7, marginTop: 7, marginBottom: 14 },
  title: { ...type.editorialTitle, fontSize: 31, lineHeight: 37 },
  subtitle: { color: tripColors.secondary, fontSize: 15, lineHeight: 20 },
  progress: { color: tripColors.text, fontSize: 15, fontWeight: "600", marginBottom: 7 },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", borderBottomColor: tripColors.divider, borderBottomWidth: StyleSheet.hairlineWidth, paddingTop: 9, paddingBottom: 4 },
  courseMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: 12, minHeight: 50 },
  courseCopy: { flex: 1, gap: 2 },
  courseName: { color: tripColors.text, fontSize: 16, fontWeight: "600" },
  location: { color: tripColors.secondary, fontSize: 13 },
  rowActions: { flexDirection: "row", alignItems: "center" },
  iconButton: { minWidth: 44, minHeight: 44, paddingHorizontal: 8, alignItems: "center", justifyContent: "center" },
  statusLine: { width: "100%", paddingLeft: 95 },
  toast: { position: "absolute", start: spacing.page, end: spacing.page, minHeight: 52, paddingStart: 14, paddingEnd: 5, borderRadius: 15, flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#242626" },
  toastText: { flex: 1, fontSize: 15, color: "#FFF" },
  change: { fontSize: 15, fontWeight: "600", color: "#F0D79A" },
});
