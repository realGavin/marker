import React, { useState, type ComponentProps } from "react";
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useListItems, useLists, useMyLogs, useTripPlans, type TripPlan } from "../lib/data";
import { pins, type Pin } from "../lib/pins";
import { skin } from "../skin";
import { ExploreMapSheet } from "./ExploreMapSheet";
import { CourseThumbnail } from "./TripPhoto";
import { Text } from "./Typography";
import { spacing, tripColors } from "./theme";

const categories = [
  { id: "nearby", label: "This area" },
  { id: "mine", label: "My lists" },
  { id: "editor", label: "Editor’s collections" },
  { id: "trips", label: "Trips" },
] as const;
type Category = (typeof categories)[number]["id"];
type Course = Pick<Pin, "slug" | "name"> & {
  city?: string | null;
  region?: string | null;
  detail?: string;
};
type Icon = ComponentProps<typeof Ionicons>["name"];
type Choice = { id: string; title: string; subtitle: string; icon: Icon } & (
  | { listId: string; courses?: never }
  | { listId?: never; courses: Course[] }
);
type Props = {
  visible: boolean;
  userId?: string;
  nearby: Pin[];
  onClose: () => void;
  onSignIn: (reason: string) => void;
  onNearbyFinder: () => void;
  onCourse: (slug: string) => void;
  onLayer: (title: string, members: Pin[]) => void;
};

const countLabel = (count: number) => `${count} ${count === 1 ? "course" : "courses"}`;
const mappedCourses = new Map(pins.map((pin) => [pin.slug, pin]));

function tripCourses(trip: TripPlan): Course[] {
  const scheduled = (trip.itinerary?.days ?? []).flatMap(({ day, places }) =>
    places.map((place) => ({ ...place, detail: `Day ${day}` })),
  );
  const assigned = new Set(scheduled.map(({ slug }) => slug));
  const shortlisted = [...new Set(trip.shortlisted)].flatMap((slug) => {
    const pin = mappedCourses.get(slug);
    return pin && !assigned.has(slug) ? [{ ...pin, detail: "Shortlisted" }] : [];
  });
  return [...scheduled, ...shortlisted];
}

export function ExploreMapListSheet(props: Props) {
  const [category, setCategory] = useState<Category>("nearby");
  const [selectedId, setSelectedId] = useState<string>();
  if (!props.visible) return null;
  return <ListContents {...props} category={category} selectedId={selectedId} onSelect={setSelectedId}
    onCategory={(next) => { setCategory(next); setSelectedId(undefined); }} />;
}

function ListContents({
  userId, nearby, onClose, onSignIn, onNearbyFinder, onCourse, onLayer, category, selectedId, onSelect, onCategory,
}: Omit<Props, "visible"> & {
  category: Category;
  selectedId?: string;
  onSelect: (id?: string) => void;
  onCategory: (category: Category) => void;
}) {
  const lists = useLists();
  const logs = useMyLogs();
  const trips = useTripPlans();

  const mine = category === "mine" && !!userId;
  const editor = category === "editor";
  const collections: Choice[] = (mine || editor) ? (lists.data ?? [])
    .filter((list) => editor ? list.owner_id === null : list.owner_id === userId)
    .map((list) => ({
      id: list.id,
      listId: list.id,
      title: list.title,
      subtitle: countLabel(list.itemCount),
      icon: editor ? "ribbon-outline" : "bookmark-outline",
    })) : [];

  const want = (logs.data ?? []).filter((log) => log.status === "want").map(({ place }) => place);
  const played = (logs.data ?? []).filter((log) => log.status === "visited").map(({ place }) => place);
  const myLists: Choice[] = mine && logs.data ? [
    { id: "want", title: "Want to play", subtitle: countLabel(want.length), icon: "bookmark-outline", courses: want },
    { id: "played", title: "Played", subtitle: countLabel(played.length), icon: "flag-outline", courses: played },
  ] : [];

  const myTrips: Choice[] = category === "trips" && userId ? (trips.data ?? []).map((trip) => ({
    id: trip.id, title: trip.title?.trim() || "Golf trip", subtitle: trip.completed ? "Past trip" : "Saved trip",
    icon: "trail-sign-outline", courses: tripCourses(trip),
  })) : [];
  const ideas: Choice[] = category === "trips" ? skin.tripTemplates.map((idea) => ({
    id: idea.slug, title: idea.title, subtitle: `${idea.days} days · ${countLabel(idea.placeSlugs.length)}`,
    icon: "compass-outline", courses: idea.placeSlugs.flatMap((slug) => mappedCourses.get(slug) ?? []),
  })) : [];

  const selected = [...myLists, ...collections, ...myTrips, ...ideas].find(({ id }) => id === selectedId);
  const items = useListItems(selected?.listId ?? "");
  const displayingCourses = category === "nearby" || !!selected;
  const courses = category === "nearby" ? nearby : selected?.courses ?? items.data?.map(({ place }) => place) ?? [];
  const courseSlugs = [...new Set(courses.map(({ slug }) => slug))];
  const mapped = courseSlugs.flatMap((slug) => mappedCourses.get(slug) ?? []);
  const title = selected?.title ?? "List view";
  const mapTitle = selected?.title ?? "This area";

  return (
    <ExploreMapSheet title={title} closeLabel="Close List view" onClose={onClose}
      onBack={selected ? () => onSelect() : undefined} backLabel="Back to lists">
      {!selected && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.categories}
          contentContainerStyle={styles.categoryContent}>
          {categories.map(({ id, label }) => (
            <Pressable key={id} accessibilityRole="tab" accessibilityLabel={label}
              accessibilityState={{ selected: category === id }} onPress={() => onCategory(id)} style={styles.category}>
              <Text style={[styles.categoryLabel, category === id && styles.categorySelected]}>{label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
      {displayingCourses ? (
        <FlatList<Course>
          key={selected?.id ?? "nearby"}
          data={courses}
          keyExtractor={(course, index) => `${course.slug}:${index}`}
          style={styles.body}
          ListHeaderComponent={(
            <View>
              <View style={styles.courseHeader}>
                {category === "nearby" && <Text accessibilityRole="header" style={styles.meta}>Courses near this map view</Text>}
                {mapped.length > 0 && (
                  <Pressable accessibilityRole="button" accessibilityLabel="Show on map"
                    onPress={() => onLayer(mapTitle, mapped)} style={styles.mapButton}>
                    <Ionicons name="map-outline" size={17} color={tripColors.accent} />
                    <Text style={styles.mapButtonText}>Show on map</Text>
                  </Pressable>
                )}
                {mapped.length < courseSlugs.length && (
                  <Text style={styles.meta}>{mapped.length} of {courseSlugs.length} courses have map locations</Text>
                )}
              </View>
              {category === "nearby" && (
                <Pressable accessibilityRole="button" accessibilityLabel="Find courses near me"
                  onPress={onNearbyFinder} style={styles.mapButton}>
                  <Ionicons name="locate-outline" size={16} color={tripColors.accent} />
                  <Text style={styles.mapButtonText}>Find courses near me</Text>
                </Pressable>
              )}
            </View>
          )}
          ListEmptyComponent={selected?.listId && items.isPending ? <Loading /> :
            selected?.listId && items.isError ? <Retry label="Couldn’t load this list" retry={() => void items.refetch()} /> :
              <Text style={styles.notice}>{category === "nearby"
                ? "No courses in this area. Move the map or change your filters."
                : "There are no courses here yet."}</Text>}
          renderItem={({ item }) => {
            const subtitle = [item.detail, [item.city, item.region].filter(Boolean).join(", ")].filter(Boolean).join(" · ");
            return (
              <Pressable accessibilityRole="button" accessibilityLabel={[item.name, subtitle].filter(Boolean).join(", ")}
                onPress={() => onCourse(item.slug)} style={styles.row}>
                <CourseThumbnail slug={item.slug} width={64} height={43} />
                <View style={styles.rowText}>
                  <Text style={styles.rowTitle}>{item.name}</Text>
                  {!!subtitle && <Text style={styles.meta}>{subtitle}</Text>}
                </View>
                <Ionicons name={mappedCourses.has(item.slug) ? "location-outline" : "chevron-forward"}
                  size={17} color={tripColors.secondary} />
              </Pressable>
            );
          }}
        />
      ) : (
        <ScrollView style={styles.body} key={category}>
          {category === "mine" && !userId && (
            <Pressable accessibilityRole="button" onPress={() => onSignIn("Sign in to see your saved lists.")}
              style={styles.inlineAction}>
              <Text style={styles.mapButtonText}>Sign in to see your saved lists</Text>
            </Pressable>
          )}
          {myLists.map((choice) => <ChoiceRow key={choice.id} choice={choice} onSelect={onSelect} />)}
          {mine && collections.length > 0 && <Text accessibilityRole="header" style={styles.groupHeading}>Custom lists</Text>}
          {collections.map((choice) => <ChoiceRow key={choice.id} choice={choice} onSelect={onSelect} />)}
          {(mine || editor) && (
            lists.isPending || (mine && logs.isPending) ? <Loading /> :
              lists.isError || (mine && logs.isError)
                ? <Retry label="Couldn’t load lists" retry={() => { void lists.refetch(); if (mine) void logs.refetch(); }} /> :
                editor && !collections.length ? <Text style={styles.notice}>No editor’s collections are available.</Text> : null
          )}
          {category === "trips" && (
            <>
              {!!userId && (
                <>
                  <Text accessibilityRole="header" style={styles.groupHeading}>My trips</Text>
                  {myTrips.map((choice) => <ChoiceRow key={choice.id} choice={choice} onSelect={onSelect} />)}
                  {trips.isPending ? <Loading /> : trips.isError
                    ? <Retry label="Couldn’t load your trips" retry={() => void trips.refetch()} />
                    : !myTrips.length && <Text style={styles.notice}>You don’t have any saved trips yet.</Text>}
                </>
              )}
              <Text accessibilityRole="header" style={styles.groupHeading}>Trip ideas</Text>
              {ideas.map((choice) => <ChoiceRow key={choice.id} choice={choice} onSelect={onSelect} />)}
            </>
          )}
        </ScrollView>
      )}
    </ExploreMapSheet>
  );
}

function ChoiceRow({ choice, onSelect }: { choice: Choice; onSelect: (id: string) => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${choice.title}, ${choice.subtitle}`}
      onPress={() => onSelect(choice.id)} style={styles.row}>
      <View style={styles.choiceIcon}><Ionicons name={choice.icon} size={20} color={tripColors.accent} /></View>
      <View style={styles.rowText}>
        <Text style={styles.rowTitle}>{choice.title}</Text>
        <Text style={styles.meta}>{choice.subtitle}</Text>
      </View>
      <Ionicons name="chevron-forward" size={16} color={tripColors.secondary} />
    </Pressable>
  );
}

function Loading() {
  return <ActivityIndicator accessibilityLabel="Loading lists" color={tripColors.secondary} style={styles.notice} />;
}

function Retry({ label, retry }: { label: string; retry: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={retry} style={styles.inlineAction}>
      <Text style={styles.meta}>{label}</Text>
      <Text style={styles.mapButtonText}>Try again</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  categories: { flexGrow: 0, flexShrink: 0 },
  categoryContent: { gap: spacing.xs, alignItems: "center" },
  category: { minHeight: 44, justifyContent: "center" },
  categoryLabel: { fontSize: 13, fontWeight: "600", paddingHorizontal: 9, paddingVertical: 8, borderRadius: 16, color: tripColors.secondary },
  categorySelected: { backgroundColor: "#E2E9E5", color: tripColors.text, overflow: "hidden" },
  body: { flexGrow: 0, flexShrink: 1, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tripColors.divider },
  courseHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: spacing.xs },
  mapButton: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, paddingRight: 8 },
  mapButtonText: { fontSize: 14, fontWeight: "600", color: "#725720" },
  groupHeading: { paddingTop: spacing.sm, paddingBottom: spacing.xs, color: tripColors.secondary, fontSize: 13, fontWeight: "600" },
  row: {
    flexDirection: "row", alignItems: "center", gap: 10, minHeight: 55, paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: tripColors.divider,
  },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { color: tripColors.text, fontSize: 15, fontWeight: "600" },
  meta: { color: tripColors.secondary, fontSize: 13 },
  choiceIcon: {
    width: 36, height: 36, borderRadius: 18, backgroundColor: "#EEE9DC",
    alignItems: "center", justifyContent: "center",
  },
  notice: { color: tripColors.secondary, fontSize: 14, paddingVertical: spacing.md },
  inlineAction: { minHeight: 44, paddingVertical: spacing.sm, justifyContent: "center", gap: 2 },
});
