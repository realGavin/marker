import React, { useMemo, useRef, useState } from "react";
import {
  ActionSheetIOS, ActivityIndicator, Alert, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions,
} from "react-native";
import { Text, TextInput } from "./Typography";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useAuth, useRequireSignIn } from "../providers/auth";
import { useCreateTrip, useTripPlan, useTripSettings } from "../lib/data";
import { recommendTripCourses, tripCourseFacts, type CourseRecommendation } from "../lib/trip-recommendations";
import { searchTripStarts, tripDestinationLabel, tripDestinationValue } from "../lib/trip-search";
import type { Pin } from "../lib/pins";
import type { GuideLink } from "../lib/editorial-guides";
import { ExploreMapButton } from "./ExploreMapButton";
import { TripMap } from "./TripMap";
import { PhotoCredits, type PhotoCredit } from "./PhotoCredits";
import { CourseThumbnail, pebbleCoursePhoto, TripPhoto } from "./TripPhoto";
import { EditorialGlass, EditorialGlassProvider } from "./EditorialChrome";
import { spacing, tripColors, type } from "./theme";

const pebble = pebbleCoursePhoto.slug;
const featureHeight = 186;
const emptyItinerary = { summary: "", days: [{ day: 1, note: "", places: [] }] };
const photoCredit: PhotoCredit = {
  title: "Pebble Beach 18th",
  author: pebbleCoursePhoto.author,
  page: pebbleCoursePhoto.page,
  license: "CC BY-SA 3.0",
  licenseUrl: pebbleCoursePhoto.license,
};

export function TripRecommendations({
  initialRegion,
  initialTripId,
  selectedCourses,
  onOpenTrip,
  onDraftCreated,
  onPlanDates,
  backTitle,
  onBack,
}: {
  initialRegion?: string;
  initialTripId?: string;
  selectedCourses?: readonly Pin[];
  onOpenTrip: (id: string) => void;
  onDraftCreated?: (id: string) => void;
  onPlanDates?: (region: string) => void;
  backTitle: string;
  onBack: () => void;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { session } = useAuth();
  const requireSignIn = useRequireSignIn();
  const create = useCreateTrip();
  const settings = useTripSettings();
  const [tripId, setTripId] = useState(initialTripId);
  const trip = useTripPlan(tripId ?? "");
  const [region, setRegion] = useState<string | null>(initialRegion ?? null);
  const activeRegion = region ?? trip.data?.request.region ?? "";
  const { suggestions: recommendations, heading, area, label } = useMemo(() => recommendTripCourses(activeRegion), [activeRegion]);
  const picked = (selectedCourses ?? []).map((pin): CourseRecommendation =>
    recommendations.find((course) => course.pin.slug === pin.slug)
    ?? { pin, title: pin.name, reason: "You chose this as a must-play course." });
  const suggestions = [...new Map([...picked, ...recommendations].map((course) => [course.pin.slug, course])).values()];
  const [showMore, setShowMore] = useState(false);
  const [editingArea, setEditingArea] = useState(false);
  const [query, setQuery] = useState("");
  const areas = useMemo(() => searchTripStarts(query, []).destinations, [query]);
  const [mapOpen, setMapOpen] = useState(false);
  const [mapSelection, setMapSelection] = useState<string>();
  const afterMapDismiss = useRef<(() => void) | undefined>(undefined);
  const [lastAdded, setLastAdded] = useState<string>();
  const [error, setError] = useState<string>();
  const saving = useRef(false);
  const [pending, setPending] = useState(false);
  const stored = trip.data;
  const scheduled = new Set(stored?.itinerary.days.flatMap((day) => day.places.map((course) => course.slug)));
  const saved = new Set(stored?.shortlisted ?? (lastAdded ? [lastAdded] : []));
  const disabled = pending || (!!tripId && !stored);
  const canBrowse = !!activeRegion && !editingArea;
  const hero = suggestions[0];
  const mapCourse = suggestions.find(({ pin }) => pin.slug === mapSelection) ?? hero;
  const mapIndex = mapCourse ? suggestions.indexOf(mapCourse) : -1;
  const mapFacts = mapCourse ? tripCourseFacts(mapCourse.pin) : "";

  const finishMapDismissal = () => {
    const next = afterMapDismiss.current;
    afterMapDismiss.current = undefined;
    next?.();
  };
  const closeMap = (next?: () => void) => {
    afterMapDismiss.current = next;
    setMapOpen(false);
    if (Platform.OS !== "ios" && next) requestAnimationFrame(finishMapDismissal);
  };
  const openCourse = (slug: string) => router.push({ pathname: "/place/[slug]", params: { slug } });

  const addOrOpen = async (course?: CourseRecommendation) => {
    const slug = course?.pin.slug;
    if (saving.current || (slug && (saved.has(slug) || scheduled.has(slug)))) return;
    if (!slug && tripId) {
      onOpenTrip(tripId);
      return;
    }
    if (!requireSignIn("Sign in to save courses to your trip.")) return;
    saving.current = true;
    setPending(true);
    setError(undefined);
    try {
      if (tripId) {
        if (!stored) throw new Error("Open the latest trip before adding a course.");
        if (!stored.shortlisted) throw new Error("Saving unscheduled courses is unavailable right now.");
        if (stored.shortlisted.length >= 100) throw new Error("This trip already has 100 courses to consider.");
        if (slug) await settings.mutateAsync({ plan: stored, patch: { shortlisted: [...stored.shortlisted, slug] } });
      } else {
        const id = await create.mutateAsync({
          title: label || "Golf trip",
          brief: activeRegion ? { region: activeRegion, days: 1, rounds: 0 } : undefined,
          itinerary: emptyItinerary,
          shortlisted: slug ? [slug] : undefined,
        });
        if (slug) {
          setLastAdded(slug);
          setTripId(id);
          onDraftCreated?.(id);
        } else onOpenTrip(id);
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Try again in a moment.";
      setError(`Couldn’t save your trip. ${message}`);
    } finally {
      saving.current = false;
      setPending(false);
    }
  };

  const action = (course: CourseRecommendation, featured = false, fromMap = false) => {
    const slug = course.pin.slug;
    const onDay = scheduled.has(slug);
    const added = saved.has(slug) || onDay;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${onDay ? "Already scheduled" : added ? "Added to trip" : "Add to trip"}, ${course.title}`}
        accessibilityState={{ disabled: disabled || added }}
        disabled={disabled || added}
        onPress={() => {
          if (fromMap && !session) closeMap(() => void addOrOpen(course));
          else void addOrOpen(course);
        }}
        style={[styles.add, featured && styles.wideAdd, added && styles.added]}
      >
        <Ionicons name={added ? "checkmark" : "add"} size={22} color={added ? "#76591F" : tripColors.text} />
        <Text style={[styles.addText, added && styles.accent]}>{onDay ? "Scheduled" : added ? "Added to trip" : "Add to trip"}</Text>
      </Pressable>
    );
  };

  const showOptions = () => {
    const choices = [
      {
        label: editingArea ? "Cancel area change" : "Change area",
        run: () => {
          setQuery("");
          setEditingArea((value) => !value);
        },
      },
      ...(canBrowse && hero ? [{ label: "Show map", run: () => setMapOpen(true) }] : []),
      ...(canBrowse && !tripId && onPlanDates ? [{ label: "Set dates and rounds", run: () => onPlanDates(activeRegion) }] : []),
      ...(tripId ? [{ label: "Open trip draft", run: () => onOpenTrip(tripId) }] : []),
    ];
    if (Platform.OS === "ios") {
      ActionSheetIOS.showActionSheetWithOptions({
        title: "Course recommendations",
        options: [...choices.map((choice) => choice.label), "Cancel"],
        cancelButtonIndex: choices.length,
      }, (index) => choices[index]?.run());
    } else {
      Alert.alert("Course recommendations", undefined, [
        ...choices.slice(0, 2).map((choice) => ({ text: choice.label, onPress: choice.run })),
        { text: "Cancel", style: "cancel" },
      ]);
    }
  };

  return (
    <View style={styles.screen}>
      <EditorialGlassProvider>
        <View pointerEvents="box-none" style={[styles.toolbar, { top: insets.top + spacing.xs }]}>
          <Pressable accessibilityRole="button" accessibilityLabel={`Back to ${backTitle}`} onPress={onBack} style={styles.back}>
            <EditorialGlass radius={22} light />
            <Ionicons name="chevron-back" size={23} color={tripColors.text} />
            <Text style={styles.backText}>{backTitle}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Recommendation options" onPress={showOptions} style={styles.close}>
            <EditorialGlass radius={22} light />
            <Ionicons name="ellipsis-horizontal" size={23} color={tripColors.text} />
          </Pressable>
        </View>
      </EditorialGlassProvider>
      <ScrollView
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={[styles.content, { paddingTop: insets.top + 44 + spacing.xs * 2 + 12 }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <Text accessibilityRole="header" style={styles.title}>{canBrowse ? heading : "Find courses"}</Text>
        {canBrowse && (
          <View style={styles.area}>
            <Pressable accessibilityRole="button" accessibilityLabel={`Change area, ${area}`} style={styles.areaButton}
              onPress={() => setEditingArea(true)}>
              <Ionicons name="location-outline" size={22} color={tripColors.text} />
              <Text style={styles.areaText}>{area}</Text>
            </Pressable>
            {!!hero && <ExploreMapButton onPress={() => setMapOpen(true)} />}
          </View>
        )}
        {(!canBrowse || !hero) && (
          <View style={styles.search}>
            <TextInput
              accessibilityLabel="Search cities or states"
              placeholder="Search a city or state"
              placeholderTextColor={tripColors.secondary}
              style={styles.input}
              value={query}
              autoCorrect={false}
              onChangeText={setQuery}
            />
            {areas.map((entry) => (
              <Pressable key={tripDestinationValue(entry)} style={styles.choice} accessibilityRole="button"
                onPress={() => {
                  setRegion(tripDestinationValue(entry));
                  setEditingArea(false);
                  setQuery("");
                }}>
                <Text style={styles.link}>{tripDestinationLabel(entry)}</Text>
                <Ionicons name="chevron-forward" size={17} color={tripColors.secondary} />
              </Pressable>
            ))}
            {canBrowse && <Text style={styles.meta}>No course recommendations are available for this area.</Text>}
          </View>
        )}
        {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        {tripId && trip.isError && !stored && (
          <Pressable accessibilityRole="button" onPress={() => void trip.refetch()} style={styles.choice}>
            <Text style={styles.link}>Couldn’t load the draft. Retry</Text>
          </Pressable>
        )}
        {canBrowse && hero && (
          <>
            <Pressable accessibilityRole="button" accessibilityLabel={`View ${hero.title}`} style={styles.featurePhoto}
              onPress={() => openCourse(hero.pin.slug)}>
              {hero.pin.slug === pebble
                ? <Image source={pebbleCoursePhoto.source} style={styles.heroImage} contentFit="cover" accessible={false} />
                : <TripPhoto slug={hero.pin.slug} height={featureHeight} placeholder />}
            </Pressable>
            <View style={styles.feature}>
              <Pressable accessibilityRole="button" onPress={() => openCourse(hero.pin.slug)}
                style={styles.courseTitleAction}>
                <Text style={styles.featureTitle}>{hero.title}</Text>
              </Pressable>
              {hero.rank && <SourceLink link={hero.rank} />}
              <Text style={styles.featureReason}>{hero.reason}</Text>
              {hero.access && <SourceLink link={hero.access} quiet />}
              {action(hero, true)}
            </View>
            {suggestions.slice(1, showMore ? undefined : 3).map((course) => (
              <View key={course.pin.slug} style={styles.course}>
                <View style={styles.courseTop}>
                <Pressable accessibilityRole="button" accessibilityLabel={`${course.title}. ${course.reason}`}
                  style={styles.courseMain} onPress={() => openCourse(course.pin.slug)}>
                  <View style={styles.thumb}><TripPhoto slug={course.pin.slug} height={68} placeholder /></View>
                  <View style={styles.courseCopy}>
                    <Text style={styles.courseName}>{course.title}</Text>
                    <Text style={styles.meta}>{course.reason}</Text>
                  </View>
                </Pressable>
                  {action(course)}
                </View>
                {course.access && <SourceLink link={course.access} quiet />}
                {course.source && !course.access && <SourceLink link={course.source} quiet />}
              </View>
            ))}
            {!showMore && suggestions.length > 3 && (
              <Pressable accessibilityRole="button" style={styles.choice} onPress={() => setShowMore(true)}>
                <Text style={styles.link}>See more courses</Text>
                <Ionicons name="chevron-forward" size={18} color={tripColors.text} />
              </Pressable>
            )}
            {hero.pin.slug === pebble && <PhotoCredits credits={[photoCredit]} />}
          </>
        )}
        {canBrowse && !tripId && onPlanDates && (
          <Pressable accessibilityRole="button" style={styles.choice} onPress={() => onPlanDates(activeRegion)}>
            <Text style={styles.link}>Set dates and rounds</Text>
            <Ionicons name="chevron-forward" size={18} color={tripColors.text} />
          </Pressable>
        )}
      </ScrollView>
      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, spacing.sm) }]}>
        <Pressable accessibilityRole="button" disabled={pending} onPress={() => void addOrOpen()} style={styles.open}>
          <Text style={styles.link}>Open trip draft</Text>
          {pending ? <ActivityIndicator color={tripColors.text} /> : <Ionicons name="arrow-forward" size={22} color={tripColors.text} />}
        </Pressable>
      </View>
      <Modal visible={mapOpen} animationType="slide" presentationStyle="pageSheet" allowSwipeDismissal
        onRequestClose={() => closeMap()} onDismiss={finishMapDismissal}>
        <View style={styles.sheet}>
          <View style={styles.area}>
            <Text accessibilityRole="header" style={styles.sheetTitle}>{area}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close recommendation map" onPress={() => closeMap()} style={styles.close}>
              <Ionicons name="close" size={24} color={tripColors.text} />
            </Pressable>
          </View>
          <TripMap neutral height={Math.min(330, Math.max(160, height * 0.36))} slugs={suggestions.map(({ pin }) => pin.slug)}
            selectedSlug={mapCourse?.pin.slug} onSelect={setMapSelection} />
          {!!mapCourse && (
            <ScrollView contentContainerStyle={styles.mapCourse} keyboardShouldPersistTaps="handled">
              <Pressable accessibilityRole="button" accessibilityLabel={`${mapCourse.title}, ${mapFacts}`}
                accessibilityHint="Opens course details"
                accessibilityActions={[
                  ...(mapIndex > 0 ? [{ name: "previous", label: "Previous course" }] : []),
                  ...(mapIndex < suggestions.length - 1 ? [{ name: "next", label: "Next course" }] : []),
                ]}
                onAccessibilityAction={({ nativeEvent }) => {
                  const next = suggestions[mapIndex + (nativeEvent.actionName === "previous" ? -1 : 1)];
                  if (next) setMapSelection(next.pin.slug);
                }}
                onPress={() => closeMap(() => openCourse(mapCourse.pin.slug))} style={styles.mapCourseTop}>
                <CourseThumbnail slug={mapCourse.pin.slug} />
                <View style={styles.courseCopy}>
                  <Text style={styles.courseName}>{mapCourse.title}</Text>
                  <Text style={styles.meta}>{mapFacts}</Text>
                </View>
                <Ionicons name="chevron-forward" size={17} color={tripColors.secondary} />
              </Pressable>
              <Text style={styles.meta}>{mapCourse.reason}</Text>
              {mapCourse.rank && <SourceLink link={mapCourse.rank} />}
              {mapCourse.access && <SourceLink link={mapCourse.access} quiet />}
              {mapCourse.source && !mapCourse.access && <SourceLink link={mapCourse.source} quiet />}
              {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
              <View style={styles.mapActions}>
                <Pressable accessibilityRole="button" style={styles.mapDetails}
                  onPress={() => closeMap(() => openCourse(mapCourse.pin.slug))}>
                  <Text style={styles.addText}>Course details</Text>
                </Pressable>
                {action(mapCourse, false, true)}
              </View>
            </ScrollView>
          )}
        </View>
      </Modal>
    </View>
  );
}

function SourceLink({ link, quiet }: { link: GuideLink; quiet?: boolean }) {
  return (
    <Pressable accessibilityRole="link" hitSlop={{ top: 6, bottom: 6 }} onPress={() => Linking.openURL(link.url).catch(() => {})} style={styles.source}>
      <Text style={quiet ? styles.meta : styles.rank}>{link.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: tripColors.background },
  toolbar: { position: "absolute", left: 0, right: 0, zIndex: 1, paddingHorizontal: spacing.page, paddingBottom: spacing.xs, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  back: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 9 },
  backText: { color: tripColors.text, fontSize: 15, fontWeight: "600", paddingRight: 4 },
  content: { paddingHorizontal: spacing.page, paddingBottom: spacing.lg },
  title: { ...type.editorialTitle, fontSize: 34, maxWidth: 330 },
  area: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.sm, marginBottom: 18 },
  areaButton: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 44 },
  areaText: { color: tripColors.secondary, flexShrink: 1, fontSize: 15 },
  featurePhoto: { marginHorizontal: -10, height: featureHeight, borderRadius: 16, overflow: "hidden", backgroundColor: tripColors.divider },
  heroImage: { width: "100%", height: "100%" },
  feature: { paddingVertical: 12, borderBottomColor: tripColors.divider, borderBottomWidth: StyleSheet.hairlineWidth, gap: 3 },
  courseTitleAction: { minHeight: 44, justifyContent: "center" },
  featureTitle: { fontSize: 27, fontWeight: "500", color: tripColors.text, letterSpacing: -0.5 },
  featureReason: { fontSize: 17, fontWeight: "700", color: tripColors.text },
  rank: { color: "#76591F", fontSize: 14, fontWeight: "700" },
  source: { minHeight: 30, justifyContent: "center", paddingVertical: 5, alignSelf: "flex-start" },
  meta: { fontSize: 14, color: tripColors.secondary },
  course: { paddingVertical: spacing.md, borderBottomColor: tripColors.divider, borderBottomWidth: StyleSheet.hairlineWidth },
  courseTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  courseMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 4 },
  thumb: { width: 76, height: 68, borderRadius: 10, overflow: "hidden", backgroundColor: tripColors.divider },
  courseCopy: { flex: 1, gap: 3 },
  courseName: { color: tripColors.text, fontSize: 17, fontWeight: "700" },
  add: { minHeight: 44, flexDirection: "row", gap: 5, alignItems: "center", alignSelf: "center", justifyContent: "center", paddingHorizontal: 9, borderRadius: 12, backgroundColor: "#E4E6E8" },
  wideAdd: { alignSelf: "stretch", marginTop: 8, minHeight: 47 },
  added: { backgroundColor: "#E8E3D9" },
  accent: { color: "#76591F" },
  addText: { color: tripColors.text, fontSize: 13, fontWeight: "700", flexShrink: 1 },
  footer: { backgroundColor: tripColors.background, borderTopColor: tripColors.divider, borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing.page, paddingTop: 4 },
  open: { flexDirection: "row", gap: 10, alignItems: "center", minHeight: 54 },
  link: { color: tripColors.text, fontSize: 16, fontWeight: "700" },
  choice: { minHeight: 50, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  search: { marginTop: spacing.md, gap: spacing.sm },
  input: { padding: 13, minHeight: 46, backgroundColor: tripColors.surface, color: tripColors.text, fontSize: 16, borderRadius: 12 },
  error: { color: "#A8432A", fontSize: 14, marginVertical: spacing.sm },
  sheet: { flex: 1, backgroundColor: tripColors.background, padding: spacing.page },
  sheetTitle: { flex: 1, fontSize: 23, fontWeight: "700", color: tripColors.text },
  close: { minWidth: 44, minHeight: 44, justifyContent: "center", alignItems: "center" },
  mapCourse: { paddingVertical: spacing.md, paddingBottom: spacing.lg, gap: spacing.xs },
  mapCourseTop: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 55 },
  mapActions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm },
  mapDetails: { minHeight: 44, justifyContent: "center", paddingHorizontal: 9, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, borderColor: tripColors.divider },
});
