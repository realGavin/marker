import React, { useCallback, useDeferredValue, useMemo, useRef, useState, type ReactNode } from "react";
import { Alert, Image, Linking, Modal, Pressable, ScrollView, SectionList, StyleSheet, View, useWindowDimensions } from "react-native";
import { Stack, useFocusEffect, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { courseCoastalLabel, courseExperiences } from "../lib/course-experiences";
import { courseDiscoveryAccess, discoverCourses, discoveryDistanceLabel, type DiscoveryDestination, type DiscoveryFilters } from "../lib/course-discovery";
import { fetchPlaceBySlug, useMyLogs } from "../lib/data";
import type { Pin } from "../lib/pins";
import { searchTripStarts, tripDestinationLabel, tripDestinationValue } from "../lib/trip-search";
import { useAuth, useRequireSignIn } from "../providers/auth";
import { AddToTripSheet } from "./AddToTripSheet";
import { EditorialGlass, EditorialGlassProvider } from "./EditorialChrome";
import { PhotoCredits, type PhotoCredit } from "./PhotoCredits";
import { SaveSheet } from "./SaveSheet";
import { TripMap, tripPins } from "./TripMap";
import { CourseThumbnail, pebbleCoursePhoto, TripPhoto } from "./TripPhoto";
import { Text, TextInput } from "./Typography";
import { radii, spacing, tripColors, type } from "./theme";

type Experience = (typeof courseExperiences)[number];
type CourseAction = "save" | "add";
type Course = Awaited<ReturnType<typeof fetchPlaceBySlug>>;
type DiscoveryRow = { pin: Pin; title: string; reason?: string };
type Icon = React.ComponentProps<typeof Ionicons>["name"];

const national = "Anywhere in the U.S.";
const brass = "#73551C";
const experienceSources = [
  { label: "OpenStreetMap contributors", url: "https://www.openstreetmap.org/copyright" },
  { label: "Protomaps golf-course boundaries", url: "https://docs.protomaps.com/basemaps/layers#landuse" },
  { label: "U.S. Census TIGER/Line coastline", url: "https://www2.census.gov/geo/tiger/TIGER2025/COASTLINE/" },
  { label: "U.S. EPA Level III Ecoregions", url: "https://www.epa.gov/eco-research/level-iii-and-iv-ecoregions-continental-united-states" },
  { label: "ESA WorldCover 2021 v200 · CC BY 4.0", url: "https://doi.org/10.5281/zenodo.7254221" },
  { label: "GMBA Mountain Inventory v2 · CC BY 4.0", url: "https://doi.org/10.48601/earthenv-t9k2-1407" },
  { label: "Mapzen Terrain Tiles and contributors", url: "https://github.com/tilezen/joerd/blob/master/docs/attribution.md" },
  { label: "Creative Commons Attribution 4.0", url: "https://creativecommons.org/licenses/by/4.0/" },
];
const editorialPhotos: Partial<Record<string, { source: number; credit: PhotoCredit }>> = {
  "bandon-dunes-golf-resort-or": {
    source: require("../../assets/trips/bandon-sixteenth.jpg"),
    credit: {
      title: "Golfers on the 16th green at Bandon Dunes",
      author: "Mwlloyd1216",
      page: "https://commons.wikimedia.org/wiki/File:Golfers_on_the_16th_green_at_Bandon_Dunes.jpg",
      license: "CC BY-SA 4.0",
      licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
    },
  },
  "kiawah-island-golf-resort-the-ocean-course-sc": {
    source: require("../../assets/trips/kiawah-ocean-course.jpg"),
    credit: {
      title: "Ocean Course 18th green",
      author: "N75746",
      page: "https://commons.wikimedia.org/wiki/File:Ocean_course_18th_green.jpg",
      license: "CC BY-SA 4.0",
      licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
    },
  },
  [pebbleCoursePhoto.slug]: {
    source: pebbleCoursePhoto.source,
    credit: {
      title: "Pebble Beach 18th hole",
      author: pebbleCoursePhoto.author,
      page: pebbleCoursePhoto.page,
      license: "CC BY-SA 3.0",
      licenseUrl: pebbleCoursePhoto.license,
    },
  },
};

export function CourseDiscovery({ experience, initialRegion }: { experience?: Experience; initialRegion?: string }) {
  const router = useRouter();
  const { width, height } = useWindowDimensions();
  const { data: logs } = useMyLogs();
  const { session } = useAuth();
  const [destination, setDestination] = useState(() => initialRegion ? searchTripStarts(initialRegion, []).destinations[0] : undefined);
  const [filters, setFilters] = useState<DiscoveryFilters>({ experience: experience?.tag });
  const [draft, setDraft] = useState(filters);
  const [areaQuery, setAreaQuery] = useState("");
  const [sheet, setSheet] = useState<"area" | "filters" | "map" | null>(null);
  const [selected, setSelected] = useState<string>();
  const [courseSheet, setCourseSheet] = useState<{ course: Course; action: CourseAction } | null>(null);
  const [loading, setLoading] = useState(false);
  const fetching = useRef(false);
  const pending = useRef<{ pin: Pin; action: CourseAction } | null>(null);
  const afterMap = useRef<string | null>(null);
  const scope = new URLSearchParams();
  if (filters.experience) scope.set("experience", filters.experience);
  if (destination) scope.set("region", tripDestinationValue(destination));
  const requireSignIn = useRequireSignIn(scope.toString() ? `/where-to-play?${scope}` : "/where-to-play");
  const query = useDeferredValue(areaQuery);
  const areas = useMemo(() => searchTripStarts(query, []).destinations, [query]);
  const { recommended, more, other } = useMemo(() => discoverCourses(destination, filters), [destination, filters]);
  const title = courseExperiences.find((entry) => entry.tag === filters.experience)?.title ?? "Courses worth playing";
  const area = destination ? tripDestinationLabel(destination) : national;
  const showCoastalSetting = filters.experience === "near-coast";
  const filterCount = Number(!!filters.access) + Number(!!filters.walking) + Number(!!filters.search?.trim())
    + Number(!!filters.experience && filters.experience !== experience?.tag);
  const sections = useMemo(() => [
    { key: "featured", data: recommended },
    { key: "more", data: more.map((pin) => ({ pin, title: pin.name })) },
    { key: "other", data: other.map((pin) => ({ pin, title: pin.name })) },
  ].filter((section) => section.data.length), [recommended, more, other]);
  const mapSlugs = useMemo(() => [...recommended.map(({ pin }) => pin.slug), ...more.map(({ slug }) => slug)], [recommended, more]);
  const credits = recommended.flatMap(({ pin }) => editorialPhotos[pin.slug]?.credit ?? []);
  const saved = useMemo(() => new Set(logs?.filter((log) => log.status === "want").map((log) => log.place.slug)), [logs]);

  const openAction = useCallback(async (pin: Pin, action: CourseAction) => {
    if (fetching.current) return;
    fetching.current = true;
    setLoading(true);
    try {
      setCourseSheet({ course: await fetchPlaceBySlug(pin.slug), action });
    } catch {
      Alert.alert("Couldn’t open this course", "Check your connection and try again.");
    } finally {
      fetching.current = false;
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    const request = pending.current;
    pending.current = null;
    if (request && session) void openAction(request.pin, request.action);
  }, [openAction, session]));

  const courseAction = (pin: Pin, action: CourseAction) => {
    if (requireSignIn(action === "save" ? "Sign in to save this course." : "Sign in to add this course to a trip.")) {
      void openAction(pin, action);
    } else {
      pending.current = { pin, action };
    }
  };

  const chooseArea = (next?: DiscoveryDestination) => {
    setDestination(next);
    setSheet(null);
  };
  const openCourse = (slug: string) => router.push({ pathname: "/place/[slug]", params: { slug } });
  const selectedPin = selected ? tripPins.get(selected) : undefined;

  return (
    <EditorialGlassProvider>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView edges={["left", "right"]} style={styles.page}>
        <SectionList<DiscoveryRow>
          style={styles.page}
          contentInsetAdjustmentBehavior="never"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          stickySectionHeadersEnabled={false}
          sections={sections}
          keyExtractor={({ pin }) => pin.slug}
          ListHeaderComponent={(
            <SafeAreaView edges={["top"]}>
              <View style={styles.navigation}>
                <GlassButton icon="chevron-back" label="Explore" onPress={() => router.canGoBack() ? router.back() : router.replace("/")} />
                {!!(filters.experience || destination) && (
                  <GlassButton icon="map-outline" label="Map" disabled={!mapSlugs.length} onPress={() => { setSelected(undefined); setSheet("map"); }} />
                )}
              </View>
              <Text accessibilityRole="header" style={styles.title}>{title}</Text>
              <View style={styles.controls}>
                <GlassButton icon="location-outline" label={area} trailing="chevron-down" onPress={() => { setAreaQuery(""); setSheet("area"); }} />
                <GlassButton icon="funnel-outline" label={filterCount ? `Filter · ${filterCount}` : "Filter"} onPress={() => { setDraft(filters); setSheet("filters"); }} />
              </View>
            </SafeAreaView>
          )}
          renderSectionHeader={({ section }) => {
            if (section.key === "featured") return null;
            const heading = section.key === "other" ? "Other course-name matches"
              : recommended.length ? "More courses" : "Courses in this search";
            return <Text accessibilityRole="header" style={styles.moreTitle}>{heading}</Text>;
          }}
          ListFooterComponent={destination && filters.experience && (
            <Pressable accessibilityRole="button" accessibilityLabel="Browse all courses in this area" style={styles.seeAll}
              onPress={() => setFilters((value) => ({ ...value, experience: undefined, search: undefined }))}>
              <Text style={styles.buttonText}>Browse all courses in this area</Text>
              <Ionicons name="arrow-forward" size={16} color={tripColors.text} />
            </Pressable>
          )}
          ListEmptyComponent={<Text style={styles.secondary}>No courses match. Try a different area or adjust your filters.</Text>}
          renderSectionFooter={({ section }) => section.key === "featured" ? <PhotoCredits credits={credits} /> : null}
          renderItem={({ item, section }) => section.key === "featured" ? (
            <View style={styles.feature}>
              <Pressable accessibilityRole="button" accessibilityLabel={`View ${item.title}`} onPress={() => openCourse(item.pin.slug)}>
                <DiscoveryPhoto slug={item.pin.slug} height={Math.min((width - 2 * spacing.page) * 0.48, 320)} />
                <Text style={styles.name}>{item.title}</Text>
              </Pressable>
              <View style={styles.featureCopy}>
                <Text style={styles.reason}>{item.reason}</Text>
                <AccessLine pin={item.pin} coastal={showCoastalSetting} />
                <View style={styles.actions}>
                  <Pressable
                    accessibilityRole="button" accessibilityLabel={`${saved.has(item.pin.slug) ? "Manage saved" : "Save"} ${item.title}`}
                    disabled={loading} onPress={() => courseAction(item.pin, "save")} style={styles.bookmark}>
                    <Ionicons name={saved.has(item.pin.slug) ? "bookmark" : "bookmark-outline"} size={20}
                      color={saved.has(item.pin.slug) ? brass : tripColors.text} />
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Add ${item.title} to trip`}
                    disabled={loading} onPress={() => courseAction(item.pin, "add")} style={styles.add}>
                    <Ionicons name="add" size={21} color={tripColors.text} />
                    <Text style={styles.buttonText}>Add to trip</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          ) : (
            <Pressable accessibilityRole="button" onPress={() => openCourse(item.pin.slug)} style={styles.courseRow}>
              <CourseThumbnail slug={item.pin.slug} />
              <View style={styles.courseCopy}>
                <Text style={styles.rowTitle}>{item.title}</Text>
                <Text style={styles.secondary}>{[[item.pin.city, item.pin.region].filter(Boolean).join(", "), discoveryDistanceLabel(destination, item.pin)].filter(Boolean).join(" · ")}</Text>
                <Text style={styles.secondary}>
                  {[courseDiscoveryAccess(item.pin).label, showCoastalSetting && section.key !== "other" && courseCoastalLabel(item.pin.slug)].filter(Boolean).join(" · ")}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={tripColors.secondary} />
            </Pressable>
          )}
        />
      </SafeAreaView>
      {sheet === "area" && (
        <DiscoverySheet title="Choose an area" onClose={() => setSheet(null)}>
          <TextInput accessibilityLabel="City or state" style={styles.input} placeholder="City or state"
            placeholderTextColor={tripColors.secondary} value={areaQuery} onChangeText={setAreaQuery} autoCorrect={false} />
          <Choice label={national} selected={!destination} onPress={() => chooseArea()} />
          {areas.map((entry) => (
            <Choice key={tripDestinationValue(entry)} label={tripDestinationLabel(entry)}
              selected={!!destination && tripDestinationValue(destination) === tripDestinationValue(entry)} onPress={() => chooseArea(entry)} />
          ))}
          {query.trim().length > 1 && areas.length === 0 && <Text style={styles.secondary}>No matching cities or states.</Text>}
        </DiscoverySheet>
      )}
      {sheet === "filters" && (
        <DiscoverySheet title="Filter courses" onClose={() => setSheet(null)}>
          <TextInput accessibilityLabel="Course name" style={styles.input} placeholder="Course name"
            autoCorrect={false} spellCheck={false} placeholderTextColor={tripColors.secondary} value={draft.search ?? ""} onChangeText={(search) => setDraft((value) => ({ ...value, search }))} />
          <Text accessibilityRole="header" style={styles.rowTitle}>Experience</Text>
          <View style={styles.choices}>
            <Choice label="Any" selected={!draft.experience} onPress={() => setDraft((value) => ({ ...value, experience: undefined }))} />
            {courseExperiences.map((entry) => (
              <Choice key={entry.tag} label={entry.title} selected={draft.experience === entry.tag}
                onPress={() => setDraft((value) => ({ ...value, experience: entry.tag }))} />
            ))}
          </View>
          <Text accessibilityRole="header" style={styles.rowTitle}>Access</Text>
          <View style={styles.choices}>
            <Choice label="Any" selected={!draft.access} onPress={() => setDraft((value) => ({ ...value, access: undefined }))} />
            <Choice label="Public" selected={draft.access === "public"} onPress={() => setDraft((value) => ({ ...value, access: "public" }))} />
            <Choice label="Resort" selected={draft.access === "resort"} onPress={() => setDraft((value) => ({ ...value, access: "resort" }))} />
          </View>
          <Choice label="Walking confirmed" selected={!!draft.walking} onPress={() => setDraft((value) => ({ ...value, walking: !value.walking }))} />
          <Pressable accessibilityRole="button" style={styles.apply} onPress={() => { setFilters(draft); setSheet(null); }}>
            <Text style={styles.applyText}>Show courses</Text>
          </Pressable>
          {!!draft.experience && <ExperienceSources />}
        </DiscoverySheet>
      )}
      <Modal visible={sheet === "map"} presentationStyle="pageSheet" animationType="slide" onRequestClose={() => setSheet(null)}
        onDismiss={() => { if (afterMap.current) { openCourse(afterMap.current); afterMap.current = null; } }}>
        {sheet === "map" && (
          <SafeAreaView edges={["bottom"]} style={styles.sheet}>
            <SheetHeader title={title} onClose={() => setSheet(null)} />
            <Text style={styles.secondary}>{area} · {mapSlugs.length.toLocaleString()} {mapSlugs.length === 1 ? "course" : "courses"}</Text>
            <TripMap slugs={mapSlugs} height={Math.max(230, height * 0.50)} neutral selectedSlug={selected} onSelect={setSelected} />
            {selectedPin && (
              <Pressable accessibilityRole="button" onPress={() => { afterMap.current = selectedPin.slug; setSheet(null); }} style={styles.courseRow}>
                <CourseThumbnail slug={selectedPin.slug} />
                <View style={styles.courseCopy}>
                  <Text style={styles.rowTitle}>{selectedPin.name}</Text>
                  <AccessLine pin={selectedPin} distance={discoveryDistanceLabel(destination, selectedPin)} coastal={showCoastalSetting} />
                </View>
                <Ionicons name="chevron-forward" size={18} color={tripColors.secondary} />
              </Pressable>
            )}
          </SafeAreaView>
        )}
      </Modal>
      {courseSheet?.action === "save" && <SaveSheet visible placeId={courseSheet.course.id} placeName={courseSheet.course.name} onClose={() => setCourseSheet(null)} />}
      {courseSheet?.action === "add" && <AddToTripSheet visible unscheduled place={courseSheet.course} onClose={() => setCourseSheet(null)} />}
    </EditorialGlassProvider>
  );
}

function DiscoveryPhoto({ slug, height }: { slug: string; height: number }) {
  const photo = editorialPhotos[slug];
  return photo
    ? <Image accessible={false} source={photo.source} resizeMode="cover" style={[styles.image, { height }]} />
    : <View style={styles.photoFallback}><TripPhoto slug={slug} height={height} placeholder /></View>;
}

function AccessLine({ pin, distance, coastal }: { pin: Pin; distance?: string; coastal?: boolean }) {
  const access = courseDiscoveryAccess(pin);
  const color = access.value === "resort" ? brass : tripColors.secondary;
  return (
    <View style={styles.access}>
      <Ionicons name={access.value === "resort" ? "home-outline" : "flag-outline"} size={17} color={color} />
      <Text style={[styles.secondary, { color }]}>{[access.label, distance, coastal && courseCoastalLabel(pin.slug)].filter(Boolean).join(" · ")}</Text>
    </View>
  );
}

function GlassButton({ icon, label, trailing, disabled, onPress }: { icon: Icon; label: string; trailing?: Icon; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} style={[styles.glass, trailing && styles.area, disabled && styles.disabled]} onPress={onPress}>
      <EditorialGlass light radius={24} />
      <Ionicons name={icon} size={20} color={tripColors.text} />
      <Text style={styles.buttonText} numberOfLines={1}>{label}</Text>
      {trailing && <Ionicons name={trailing} size={16} color={tripColors.text} />}
    </Pressable>
  );
}

function SheetHeader({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <View style={styles.sheetHeader}>
      <Text accessibilityRole="header" style={styles.moreTitle}>{title}</Text>
      <GlassButton icon="close" label="Done" onPress={onClose} />
    </View>
  );
}

function DiscoverySheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Modal visible presentationStyle="pageSheet" animationType="slide" onRequestClose={onClose}>
      <SafeAreaView edges={["bottom"]} style={styles.sheet} accessibilityViewIsModal onAccessibilityEscape={onClose}>
        <SheetHeader title={title} onClose={onClose} />
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetContent}>{children}</ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

function ExperienceSources() {
  const [expanded, setExpanded] = useState(false);

  return (
    <View>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} style={styles.source}
        onPress={() => setExpanded((value) => !value)}>
        <Text style={styles.secondary}>Course data sources</Text>
        <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={14} color={tripColors.secondary} />
      </Pressable>
      {expanded && experienceSources.map(({ label, url }) => (
        <Pressable key={url} accessibilityRole="link" style={styles.source}
          onPress={() => void Linking.openURL(url).catch(() => Alert.alert("Couldn’t open this source"))}>
          <Text style={styles.secondary}>{label}</Text>
          <Ionicons name="open-outline" size={14} color={tripColors.secondary} />
        </Pressable>
      ))}
    </View>
  );
}

function Choice({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }} onPress={onPress} style={[styles.choice, selected && styles.chosen]}>
      {selected && <Ionicons name="checkmark" size={16} color={tripColors.text} />}
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: tripColors.background },
  list: { paddingHorizontal: spacing.page, paddingBottom: 48 },
  navigation: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingTop: 4, marginBottom: 13 },
  title: { ...type.editorialTitle, fontSize: 33, lineHeight: 41, marginHorizontal: 2, marginBottom: 15 },
  controls: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", columnGap: 12, marginBottom: 22 },
  glass: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, paddingHorizontal: 13, minHeight: 44, borderRadius: 24 },
  area: { flexShrink: 1 },
  disabled: { opacity: 0.45 },
  buttonText: { flexShrink: 1, color: tripColors.text, fontSize: 15, fontWeight: "500" },
  feature: { marginBottom: 27 },
  featureCopy: { paddingHorizontal: 3 },
  name: { marginHorizontal: 3, marginTop: 7, marginBottom: 3, color: tripColors.text, fontSize: 22, fontWeight: "500", letterSpacing: -0.65 },
  reason: { color: tripColors.text, fontSize: 15, lineHeight: 21 },
  access: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 5 },
  secondary: { color: tripColors.secondary, fontSize: 14, lineHeight: 19 },
  image: { width: "100%", borderRadius: radii.card },
  photoFallback: { borderRadius: radii.card, backgroundColor: tripColors.divider, overflow: "hidden" },
  actions: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 13 },
  bookmark: { borderRadius: 17, borderWidth: 1, borderColor: tripColors.divider, width: 47, minHeight: 44, alignItems: "center", justifyContent: "center" },
  add: { flex: 1, minHeight: 44, flexDirection: "row", borderRadius: 17, backgroundColor: "#E1E4E6", alignItems: "center", justifyContent: "center", gap: 7 },
  seeAll: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, marginTop: spacing.sm },
  moreTitle: { ...type.editorialTitle, fontSize: 24, lineHeight: 32 },
  courseRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: tripColors.divider },
  courseCopy: { flex: 1 },
  rowTitle: { color: tripColors.text, fontSize: 16, fontWeight: "600" },
  sheet: { flex: 1, backgroundColor: tripColors.background, padding: spacing.page, gap: spacing.sm },
  sheetHeader: { flexDirection: "row", alignItems: "center", gap: spacing.sm, justifyContent: "space-between" },
  sheetContent: { gap: spacing.sm, paddingBottom: spacing.xl },
  input: { minHeight: 48, paddingHorizontal: 14, color: tripColors.text, fontSize: 16, borderRadius: 16, backgroundColor: tripColors.surface },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  choice: { flexDirection: "row", gap: 7, alignItems: "center", alignSelf: "flex-start", paddingHorizontal: 14, minHeight: 44, borderWidth: 1, borderRadius: 22, borderColor: tripColors.divider, backgroundColor: tripColors.surface },
  chosen: { backgroundColor: "#DCE6E4", borderColor: "#7D9591" },
  apply: { marginTop: 8, minHeight: 48, borderRadius: 18, backgroundColor: "#263B35", alignItems: "center", justifyContent: "center" },
  source: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6 },
  applyText: { color: "#FFF", fontSize: 15, fontWeight: "700" },
});
