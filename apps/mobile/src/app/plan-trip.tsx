import { useHeaderHeight } from "expo-router/react-navigation";
import React, { useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text, TextInput } from "../ui/Typography";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRequireSignIn } from "../providers/auth";
import {
  usePlanTrip,
  useCreateTrip,
  fetchPlaceBySlug,
  type TripBrief,
  type PlanTripDecline,
} from "../lib/data";
import type { Pin } from "../lib/pins";
import {
  searchTripStarts,
  tripCourseAccessLabel,
  tripDestinationLabel,
  tripDestinationValue,
} from "../lib/trip-search";
import { skin } from "../skin";
import { nextMonthStart } from "../lib/dates";
import { TripPhoto } from "../ui/TripPhoto";
import { TripPlannerForm } from "../ui/TripPlannerForm";
import { TripRecommendations } from "../ui/TripRecommendations";
import { spacing, tripColors } from "../ui/theme";

const ideaCourseSlugs = [
  ...new Set(skin.tripTemplates.flatMap((idea) => idea.placeSlugs)),
];

export default function PlanTrip() {
  const headerHeight = useHeaderHeight();
  const router = useRouter();
  const params = useLocalSearchParams<{ region?: string; days?: string; focusSearch?: string }>();
  const requireSignIn = useRequireSignIn();
  const planTrip = usePlanTrip();
  const create = useCreateTrip();
  const [essentials, setEssentials] = useState(false);
  const [recommendedRegion, setRecommendedRegion] = useState(params.region ?? "");
  const [recommendedDraft, setRecommendedDraft] = useState<string>();
  const [chosen, setChosen] = useState<Pin[]>([]);
  const [query, setQuery] = useState("");
  const [region, setRegion] = useState(params.region ?? "");
  const [duration, setDuration] = useState(
    Math.min(14, Math.max(1, Number(params.days) || 3)),
  );
  const [date, setDate] = useState<string | null>(null);
  const searchRef = useRef<TextInput>(null);
  const scrollRef = useRef<ScrollView>(null);
  const saving = useRef(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [decline, setDecline] = useState<{
    info: PlanTripDecline;
    region: string;
    days: number;
  } | null>(null);
  const busy = planTrip.isPending || savingDraft;
  const term = query.trim();
  const { destinations, courseHeading, courses } = useMemo(
    () => searchTripStarts(term, ideaCourseSlugs),
    [term],
  );
  const generate = async (brief: TripBrief) => {
    if (!requireSignIn("Sign in to plan a golf trip.")) return;
    setErrorText(null);
    setDecline(null);
    try {
      const res = await planTrip.mutateAsync(brief);
      if (res.mode === "declined") {
        // STATUS 200, DELIBERATELY (see plan-trip): the request was fine,
        // the season is shut. `id` is null on purpose — no row was saved,
        // so there is nothing to refine and TripConversation must not
        // mount. Render the decline's own message; never the itinerary
        // (its days are always empty here) and never the error style.
        if (res.decline)
          setDecline({
            info: res.decline,
            region: brief.region,
            days: brief.days,
          });
        else
          setErrorText("Something went wrong building your trip. Try again.");
        return;
      }
      if (!res.id) throw new Error("save_failed");
      router.replace({
        pathname: "/trip/[id]",
        params: { id: res.id, remaining: String(res.refinementsRemaining) },
      });
      if (res.unmet) Alert.alert("Planning note", res.unmet);
    } catch (e) {
      const code = (e as Error).message;
      if (code === "upgrade_required") {
        // Say why, so closing the paywall doesn't leave a silent screen.
        setErrorText(
          "You've used your free trip plan. Marker Pro includes 20 plans a month.",
        );
        router.push("/paywall");
      } else if (code === "monthly_limit") {
        setErrorText("You've used this month's plans. Resets on the 1st.");
      } else if (
        code === "region_not_found" ||
        code === "no_places_in_region"
      ) {
        setErrorText(
          "No courses were found for this destination. Choose another area or create a draft.",
        );
      } else if (code === "save_failed") {
        // The itinerary generated but never got a saved row — result/tripId
        // are only ever set in the try block above, so nothing renders here.
        // Surface it as a plain retry rather than the generic message: this
        // one cost a model call and produced nothing to show for it.
        setErrorText("We built a plan but couldn't save it. Try again.");
      } else if (code === "quota_unavailable") {
        setErrorText(
          "Couldn't check your plan allowance. Try again in a moment.",
        );
      } else {
        setErrorText("Something went wrong building your trip. Try again.");
      }
    }
  };

  const saveDraft = async (brief?: TripBrief) => {
    if (saving.current || busy || !requireSignIn("Sign in to save this trip."))
      return;
    saving.current = true;
    setSavingDraft(true);
    setErrorText(null);
    setDecline(null);
    Keyboard.dismiss();
    try {
      const anchors = brief
        ? await Promise.all(chosen.map((pin) => fetchPlaceBySlug(pin.slug)))
        : [];
      const count = brief?.days ?? 1;
      const days = Array.from({ length: count }, (_, i) => ({
        day: i + 1,
        note: "",
        places: anchors.filter((_, j) => j % count === i),
      }));
      const id = await create.mutateAsync({
        title: brief?.region ?? "Golf trip",
        brief,
        itinerary: { summary: "", days },
        lockedIds: anchors.map((place) => place.id),
      });
      router.replace({ pathname: "/trip/[id]", params: { id } });
    } catch (error) {
      setErrorText(
        (error as Error).message || "Couldn’t save this trip. Try again.",
      );
    } finally {
      saving.current = false;
      setSavingDraft(false);
    }
  };
  const showEssentials = (destination: string) => {
    Keyboard.dismiss();
    scrollRef.current?.scrollTo({ y: 0, animated: false });
    setRegion(destination);
    setDuration(Math.max(duration, Math.ceil(chosen.length / 2)));
    setErrorText(null);
    setDecline(null);
    setRecommendedRegion("");
    setEssentials(true);
  };
  const showRecommendations = (destination: string) => {
    Keyboard.dismiss();
    setRecommendedRegion(destination);
  };
  const changeStart = () => {
    scrollRef.current?.scrollTo({ y: 0, animated: false });
    setErrorText(null);
    setDecline(null);
    setEssentials(false);
  };
  const openCourse = (course: Pin) => {
    Keyboard.dismiss();
    router.push({ pathname: "/place/[slug]", params: { slug: course.slug } });
  };
  const chooseCourse = (course: Pin) => {
    setChosen((current) =>
      current.some((pin) => pin.slug === course.slug)
        ? current.filter((pin) => pin.slug !== course.slug)
        : current.length < 28
          ? [...current, course]
          : current,
    );
  };
  const selectedNames = new Set(chosen.map((pin) => pin.slug));
  const openRecommendedDraft = (id: string) => router.replace({ pathname: "/trip/[id]", params: { id } });
  if (recommendedRegion) {
    return (
      <>
        <Stack.Screen options={{ headerShown: false }} />
        <TripRecommendations
          key={recommendedRegion}
          initialRegion={recommendedRegion}
          selectedCourses={chosen}
          onOpenTrip={openRecommendedDraft}
          onDraftCreated={setRecommendedDraft}
          onPlanDates={showEssentials}
          backTitle={recommendedDraft ? "Trip draft" : "Plan a trip"}
          onBack={() => {
            if (recommendedDraft) openRecommendedDraft(recommendedDraft);
            else setRecommendedRegion("");
          }}
        />
      </>
    );
  }
  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          title: "",
          headerTintColor: tripColors.text,
          headerShadowVisible: false,
          headerBackButtonDisplayMode: "minimal",
          ...(essentials
            ? {
                headerBackVisible: false,
                headerLeft: () => (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Change starting point"
                    disabled={busy}
                    style={styles.icon}
                    onPress={changeStart}
                  >
                    <Ionicons
                      name="chevron-back"
                      size={24}
                      color={tripColors.text}
                    />
                  </Pressable>
                ),
              }
            : {}),
        }}
      />
      <ScrollView
        ref={scrollRef}
        style={styles.page}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={[styles.content, { paddingTop: headerHeight }]}
      >
        {essentials ? (
          <>
            {!!chosen.length && (
              <View style={styles.results}>
                <Text style={styles.groupTitle}>Must-play courses</Text>
                <Text style={styles.metadata}>
                  {chosen.map((pin) => pin.name).join(" · ")}
                </Text>
              </View>
            )}
            <TripPlannerForm
              key={region + (date ?? "")}
              initialRegion={region}
              initialDays={duration}
              initialStartDate={date}
              minimumRounds={Math.max(1, chosen.length)}
              actionLabel={
                chosen.length ? "Create itinerary" : "Suggest an itinerary"
              }
              pending={busy}
              errorText={errorText}
              onSubmit={chosen.length ? saveDraft : generate}
              onDraft={chosen.length ? undefined : saveDraft}
            />
            {decline && (
              <View>
                <Text style={styles.metadata}>{decline.info.message}</Text>
                {decline.info.playableWindow && (
                  <Pressable
                    accessibilityRole="button"
                    style={styles.row}
                    onPress={() => {
                      setDate(
                        nextMonthStart(decline.info.playableWindow!.startMonth),
                      );
                      setRegion(decline.region);
                      setDuration(decline.days);
                      setDecline(null);
                    }}
                  >
                    <Text style={styles.rowTitle}>
                      Try {decline.info.playableWindow.label}
                    </Text>
                  </Pressable>
                )}
              </View>
            )}
          </>
        ) : (
          <>
            <Text accessibilityRole="header" style={styles.title}>
              Plan a trip
            </Text>
            <View style={styles.searchBox}>
              <Ionicons name="search" size={20} color={tripColors.secondary} />
              <TextInput
                ref={searchRef}
                style={styles.search}
                autoFocus={params.focusSearch === "1"}
                placeholder="Search a destination or course"
                placeholderTextColor={tripColors.secondary}
                accessibilityLabel="Search a destination or course"
                value={query}
                onChangeText={setQuery}
                onSubmitEditing={() =>
                  scrollRef.current?.scrollTo({ y: 0, animated: false })
                }
                editable={!busy}
                autoCorrect={false}
              />
              {!!query && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear search"
                  style={styles.icon}
                  onPress={() => {
                    setQuery("");
                    searchRef.current?.focus();
                  }}
                >
                  <Ionicons
                    name="close-circle"
                    size={18}
                    color={tripColors.secondary}
                  />
                </Pressable>
              )}
            </View>

            {!!chosen.length && (
              <View style={styles.results}>
                <Text accessibilityRole="header" style={styles.groupTitle}>
                  Must-play courses
                </Text>
                {chosen.map((course) => (
                  <View key={course.slug} style={styles.row}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`View ${course.name}`}
                      style={styles.courseLink}
                      disabled={busy}
                      onPress={() => openCourse(course)}
                    >
                      <Text style={styles.rowTitle}>{course.name}</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${course.name} from must-play courses`}
                      disabled={busy}
                      onPress={() => chooseCourse(course)}
                      style={styles.icon}
                    >
                      <Ionicons name="close" size={19} color={tripColors.secondary} />
                    </Pressable>
                  </View>
                ))}
                <Pressable
                  accessibilityRole="button"
                  style={styles.primary}
                  onPress={() =>
                    showRecommendations(
                      [chosen[0]!.city, chosen[0]!.region]
                        .filter(Boolean)
                        .join(", "),
                    )
                  }
                >
                  <Text style={styles.primaryText}>Continue</Text>
                </Pressable>
              </View>
            )}

            {term.length >= 2 ? (
              <>
                {!!destinations.length && (
                  <View style={styles.results}>
                    <Text accessibilityRole="header" style={styles.groupTitle}>
                      Destinations
                    </Text>
                    {destinations.map((item) => {
                      const label = tripDestinationLabel(item);
                      return (
                        <Pressable
                          key={label}
                          style={styles.row}
                          accessibilityRole="button"
                          accessibilityLabel={label}
                          disabled={busy}
                          onPress={() =>
                            showRecommendations(tripDestinationValue(item))
                          }
                        >
                          <Ionicons
                            name="location-outline"
                            size={21}
                            color={tripColors.accent}
                          />
                          <Text style={styles.rowTitle}>{label}</Text>
                          <Ionicons
                            name="chevron-forward"
                            size={16}
                            color={tripColors.secondary}
                          />
                        </Pressable>
                      );
                    })}
                  </View>
                )}
                {!!courses.length && (
                  <View style={styles.results}>
                    <Text accessibilityRole="header" style={styles.groupTitle}>
                      {courseHeading}
                    </Text>
                    {courses.map((course) => {
                      const selected = selectedNames.has(course.slug);
                      const access = tripCourseAccessLabel(course);
                      return (
                        <View key={course.slug} style={styles.row}>
                          <Pressable
                            style={styles.courseLink}
                            accessibilityRole="button"
                            accessibilityLabel={[
                              `View ${course.name}`, course.city, course.region, access,
                            ].filter(Boolean).join(", ")}
                            disabled={busy}
                            onPress={() => openCourse(course)}
                          >
                            <View style={styles.thumbnail}>
                              <TripPhoto slug={course.slug} height={44} placeholder />
                            </View>
                            <View style={styles.rowText}>
                              <Text style={styles.courseTitle}>{course.name}</Text>
                              <Text style={styles.metadata}>
                                {[course.city, course.region].filter(Boolean).join(", ")}
                              </Text>
                              {access && <Text style={styles.metadata}>{access}</Text>}
                            </View>
                          </Pressable>
                          <Pressable
                            style={styles.icon}
                            accessibilityRole="button"
                            accessibilityLabel={selected
                              ? `Remove ${course.name} from must-play courses`
                              : `Add ${course.name} to must-play courses`}
                            accessibilityState={{ selected }}
                            disabled={busy || (!selected && chosen.length >= 28)}
                            onPress={() => chooseCourse(course)}
                          >
                            <Ionicons
                              name={selected ? "checkmark" : "add"}
                              size={20}
                              color={selected ? tripColors.accent : tripColors.secondary}
                            />
                          </Pressable>
                        </View>
                      );
                    })}
                  </View>
                )}
                {!destinations.length && !courses.length && (
                  <Text style={styles.metadata}>
                    No matching destinations or courses.
                  </Text>
                )}
                {!destinations.length && !courses.length && (
                  <Pressable
                    accessibilityRole="button"
                    style={styles.row}
                    onPress={() => showRecommendations(term)}
                  >
                    <Text style={styles.rowTitle}>
                      Use “{term}” as a destination
                    </Text>
                    <Ionicons
                      name="chevron-forward"
                      size={16}
                      color={tripColors.secondary}
                    />
                  </Pressable>
                )}
              </>
            ) : (
              !chosen.length && (
                <View style={styles.welcome}>
                  <Ionicons
                    name="flag-outline"
                    size={36}
                    color={tripColors.accent}
                  />
                  <Text style={styles.welcomeTitle}>Where to next?</Text>
                  <Text style={[styles.metadata, styles.welcomeCopy]}>
                    Start with a destination or a course you want to play.
                  </Text>
                </View>
              )
            )}

            {!term && !chosen.length && (
              <View style={styles.starts}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Browse trip ideas"
                  style={styles.row}
                  disabled={busy}
                  onPress={() => {
                    Keyboard.dismiss();
                    router.dismissTo({
                      pathname: "/trips",
                      params: { ideas: "1" },
                    });
                  }}
                >
                  <Ionicons
                    name="image-outline"
                    size={21}
                    color={tripColors.secondary}
                  />
                  <Text style={styles.rowTitle}>Browse trip ideas</Text>
                  <Ionicons
                    name="chevron-forward"
                    size={16}
                    color={tripColors.secondary}
                  />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Start with a blank trip"
                  style={styles.row}
                  disabled={busy}
                  onPress={() => saveDraft()}
                >
                  <Ionicons
                    name="document-outline"
                    size={21}
                    color={tripColors.secondary}
                  />
                  <Text style={styles.rowTitle}>Start with a blank trip</Text>
                  {savingDraft ? (
                    <ActivityIndicator />
                  ) : (
                    <Ionicons
                      name="chevron-forward"
                      size={16}
                      color={tripColors.secondary}
                    />
                  )}
                </Pressable>
              </View>
            )}
            {!!errorText && (
              <Text accessibilityLiveRegion="polite" style={styles.error}>
                {errorText}
              </Text>
            )}
          </>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: tripColors.background },
  content: {
    paddingHorizontal: spacing.page,
    paddingBottom: 64,
    gap: spacing.md,
  },
  title: {
    color: tripColors.text,
    fontSize: 32,
    fontWeight: "700",
    letterSpacing: -0.8,
  },
  searchBox: {
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#E8EAEE",
    borderRadius: 12,
    paddingLeft: 12,
  },
  search: {
    flex: 1,
    minHeight: 46,
    paddingRight: 8,
    fontSize: 16,
    color: tripColors.text,
  },
  icon: {
    width: 44,
    minHeight: 44,
    justifyContent: "center",
    alignItems: "center",
  },
  welcome: {
    alignItems: "center",
    gap: 12,
    paddingVertical: 50,
    paddingHorizontal: 32,
  },
  welcomeTitle: {
    textAlign: "center",
    color: tripColors.text,
    fontSize: 23,
    fontWeight: "700",
  },
  welcomeCopy: { textAlign: "center" },
  metadata: { color: tripColors.secondary, fontSize: 14, lineHeight: 20 },
  starts: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: tripColors.divider,
  },
  results: { paddingTop: 4, gap: 4 },
  groupTitle: {
    color: tripColors.secondary,
    fontSize: 17,
    fontWeight: "700",
    marginBottom: 4,
  },
  row: {
    minHeight: 54,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: tripColors.divider,
  },
  rowText: { flex: 1 },
  courseLink: { flex: 1, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 12 },
  rowTitle: {
    flex: 1,
    color: tripColors.text,
    fontSize: 16,
    fontWeight: "600",
  },
  courseTitle: { color: tripColors.text, fontSize: 16, fontWeight: "600" },
  thumbnail: {
    width: 74,
    height: 44,
    borderRadius: 8,
    backgroundColor: "#E8EAED",
    overflow: "hidden",
  },
  primary: {
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 8,
    backgroundColor: tripColors.text,
    borderRadius: 12,
  },
  primaryText: { color: "#FFF", fontSize: 16, fontWeight: "700" },
  error: { color: "#9C462B", fontSize: 14 },
});
