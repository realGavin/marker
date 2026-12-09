import React, { useEffect, useRef, useState } from "react";
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { Text } from "../../ui/Typography";
import { Stack, useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { skin } from "../../skin";
import { BUTTON_H, colors, spacing, type, radii, tripColors } from "../../ui/theme";
import { CourseAlbum } from "../../ui/CourseAlbum";
import { CourseDetails } from "../../ui/CourseDetails";
import { CourseWeather } from "../../ui/CourseWeather";
import { courseDisplayName, courseWebsiteFor } from "../../lib/course-history";
import { CourseThumbnail } from "../../ui/TripPhoto";
import { EditorialGlass, useEditorialScrollChrome } from "../../ui/EditorialChrome";
import { scoreColor, dominantBucket, conditionBreakdownLabel } from "../../ui/ConditionScore";
import * as Haptics from "expo-haptics";
import {
  usePlace,
  useMyLogs,
  useDeleteLog,
  useSimilarPlaces,
  useLists,
  usePlaceListIds,
  usePlaceRating,
  useConditions,
  useEndorseCondition,
  useReportContent,
  type ConditionSummary,
} from "../../lib/data";
import DateTimePicker from "@react-native-community/datetimepicker";
import { useOpenCourseRating } from "../../ui/CourseRatingProvider";
import { useMarkCoursePlayed } from "../../ui/PlayedStatus";
import {
  BookingCard,
  CourseConditionsCard,
  CourseDnaCard,
  HolesListCard,
  SummaryCard,
} from "../../ui/CourseSections";
import { trackCourseEvent } from "../../lib/events";
import { VisitTimeRow } from "../../ui/VisitTimeRow";
import {
  scheduleVisitReminders,
  visitReminderTime,
  VISIT_REMINDER_LEAD_MS,
} from "../../lib/reminders";
import { useVisitTimes, useAddVisitTime } from "../../lib/data";
import { pins } from "../../lib/pins";
import { bookingLinks, useBookingChannels } from "../../lib/booking";
import { useRequireSignIn } from "../../providers/auth";
import { SaveSheet } from "../../ui/SaveSheet";
import { StatusScreen } from "../../ui/StatusScreen";
import { AddToTripSheet } from "../../ui/AddToTripSheet";
import { isViewerConfigured, useSceneInfo } from "../../lib/viewer";
import { useCourseHoles } from "../../lib/holes";

/** Rating stored as 0–20 (half steps); shown as 0–10. */
const shownRating = (r: number) => (r / 2).toFixed(r % 2 ? 1 : 0);

/** e.g. "4 days ago"; falls back gracefully for very fresh reports. */
function relativeAge(iso: string): string {
  const mins = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return mins <= 1 ? "just now" : `${mins} minutes ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

/** Always render condition labels from the skin — the engine never names one. */
function conditionLabel(kind: string): string {
  return skin.conditionKinds.find((k) => k.key === kind)?.label ?? kind;
}

export default function PlaceScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const router = useRouter();
  const isFocused = useIsFocused();
  const { top, bottom } = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const heroHeight = Math.min(396, Math.max(240, Math.round(height * 0.4)));
  const { data: place, isPending, isError, refetch: refetchPlace } = usePlace(slug ?? "");
  const { data: similar } = useSimilarPlaces(place?.id);
  const { data: logs } = useMyLogs();
  const markPlayed = useMarkCoursePlayed();
  const openRating = useOpenCourseRating();
  const remove = useDeleteLog();
  const { data: allLists } = useLists();
  const { data: inLists } = usePlaceListIds(place?.id);
  const myListIds = new Set((allLists ?? []).filter((l) => l.owner_id !== null).map((l) => l.id));
  const inMyLists = (inLists ?? []).filter((id) => myListIds.has(id)).length;
  const [saveOpen, setSaveOpen] = useState(false);
  const requireSignIn = useRequireSignIn();
  const { data: bookingRows } = useBookingChannels(place?.id);
  const canBook = bookingLinks(bookingRows).length > 0;
  const scrollRef = useRef<ScrollView>(null);
  const [headerOnCanvas, setHeaderOnCanvas] = useState(false);
  const { onCanvas: statusOnCanvas, onHeroLayout, onScroll } = useEditorialScrollChrome();
  const [tripOpen, setTripOpen] = useState(false);
  const { data: holes } = useCourseHoles(place?.id);
  const { data: scene } = useSceneInfo(place?.slug);
  // DB hole rows first; else the 3D scene's own holes; an overview-only scene
  // (no hole lines in OSM) still opens as a whole-course overview + flyover.
  const holeCount = (holes?.length ?? 0) || (scene?.holes.length ?? 0);
  const overviewOnly = holeCount === 0 && !!scene;
  const sectionY = useRef<Record<string, number>>({});
  const { data: visitTimes } = useVisitTimes();
  const addVisitTime = useAddVisitTime();
  const [timePickerOpen, setTimePickerOpen] = useState(false);
  const [draftTime, setDraftTime] = useState<Date>(() => {
    const stepMs = 10 * 60_000;
    const firstReminderSlot = Math.floor((Date.now() + VISIT_REMINDER_LEAD_MS) / stepMs) + 1;
    return new Date(firstReminderSlot * stepMs);
  });

  const myLog = logs?.find((l) => l.place.slug === slug);
  const rating = myLog?.rating ?? null;

  // Course analytics (aggregate counts only; server dedupes per day).
  useEffect(() => {
    if (place?.id) trackCourseEvent(place.id, "view");
  }, [place?.id]);

  if (isPending) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }
  if (isError) {
    return (
      <StatusScreen
        icon="cloud-offline-outline"
        title={`Couldn't load this ${skin.vocab.place}`}
        body="Check your connection and try again."
        onRetry={() => refetchPlace()}
      />
    );
  }
  if (!place) {
    // On the map (bundled pin) but no course row behind it, or a bad link.
    const pin = pins.find((p) => p.slug === slug);
    return (
      <StatusScreen
        icon="golf-outline"
        title={pin ? pin.name : `${skin.vocab.place[0]!.toUpperCase()}${skin.vocab.place.slice(1)} not found`}
        body={
          pin
            ? "We don't have the full details for this course yet, so there's no page for it. You can still see it on the map."
            : "This link doesn't match a course we know."
        }
      />
    );
  }

  const facts = skin.attributeFacts(place.attrs);
  const description = place.slug === "bandon-dunes-golf-resort-or"
    ? "Oceanfront links on the Oregon coast."
    : place.description?.trim();
  const settingChips = skin.settingChips?.(place.attrs) ?? [];
  const website = courseWebsiteFor(place.slug, place.attrs);
  const location = [place.city, place.region].filter(Boolean).join(", ");
  // Coordinates come from the bundled pin directory (same offline dataset
  // that drives the map), since the place API doesn't expose lat/lng today.
  const pin = pins.find((p) => p.slug === place.slug);
  const quickActions = skin.externalLinks
    .map((link) => ({
      key: link.key,
      label: link.label,
      icon: link.icon,
      href: link.url({
        name: place.name,
        city: place.city,
        region: place.region,
        lat: pin?.lat ?? 0,
        lng: pin?.lng ?? 0,
        website,
      }),
    }))
    .filter((link): link is typeof link & { href: string } => link.href !== null)
    .sort((a, b) => Number(b.key === "website") - Number(a.key === "website"));
  const status = myLog?.status;
  const myVisitTimes = (visitTimes ?? []).filter(
    (v) => v.place_id === place.id && new Date(v.at).getTime() > Date.now(),
  );
  // Already sorted ascending by useVisitTimes: the first is the next one.
  const nextTeeTime = myVisitTimes[0] ? new Date(myVisitTimes[0].at) : null;
  // Object form so the typed router checks the route; expo-router encodes params.
  const openHoles = (hole?: number) =>
    router.push({ pathname: "/course/[slug]/holes", params: { slug: place.slug, ...(hole ? { hole: String(hole) } : {}) } });
  const openOverview = () =>
    router.push({ pathname: "/course/[slug]/holes", params: { slug: place.slug, mode: "overview" } });

  const canSetReminder = visitReminderTime(draftTime) !== null;
  const confirmVisitTime = async () => {
    if (draftTime.getTime() <= Date.now()) {
      Alert.alert("Choose a future tee time");
      return;
    }

    let id: string;
    try {
      id = await addVisitTime.mutateAsync({ placeId: place.id, at: draftTime });
    } catch {
      Alert.alert("Couldn't save", "Please try again.");
      return;
    }

    setTimePickerOpen(false);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    try {
      const result = await scheduleVisitReminders(id, place.name, draftTime);
      if (result === "permission-denied") {
        Alert.alert(
          "Tee time saved",
          "Enable notifications in Settings to receive 24-hour reminders.",
        );
      }
      if (result === "too-soon" && canSetReminder) {
        Alert.alert("Tee time saved", "The 24-hour reminder window has passed.");
      }
    } catch {
      Alert.alert("Tee time saved", "The reminder couldn't be scheduled.");
    }
  };

  /** Played toggle. Un-marking deletes the log (rating and note too), so it asks first. */
  const togglePlayed = () => {
    if (status === "visited") {
      Alert.alert(`Remove from ${skin.vocab.visited}?`, "Your rating and note for this course will be deleted.", [
        { text: "Cancel", style: "cancel" },
        { text: "Remove", style: "destructive", onPress: () => remove.mutate(place.id) },
      ]);
      return;
    }
    void markPlayed.mark({ id: place.id, name: courseDisplayName(place.slug, place.name) });
  };

  const openAddToTrip = () => {
    if (!requireSignIn("Sign in to add courses to your trips.")) return;
    setTripOpen(true);
  };

  const openSave = () => {
    if (!requireSignIn("Sign in to save courses to Want to play and your lists.")) return;
    setSaveOpen(true);
  };

  // ---- relationship-aware layout (V2, decision 0004) ----
  // The same page, reordered by where the golfer is with this course:
  // a booked round beats played, which beats saved, which beats new.
  type Relationship = "new" | "want" | "upcoming" | "played";
  const saved = status === "want" || inMyLists > 0;
  const relationship: Relationship =
    myVisitTimes.length > 0 ? "upcoming" : status === "visited" ? "played" : saved ? "want" : "new";

  type SectionId =
    | "teeTimes" | "booking" | "dna" | "conditions"
    | "pulse" | "summary" | "holes" | "similar";
  const ORDER: Record<Relationship, Exclude<SectionId, "teeTimes">[]> = {
    // never been: what is it like, what do golfers say
    new: ["summary", "dna", "holes", "conditions", "pulse", "booking", "similar"],
    // saved: get it booked, check it's in shape
    want: ["booking", "conditions", "dna", "holes", "summary", "pulse", "similar"],
    // round coming up: prepare
    upcoming: ["holes", "conditions", "pulse", "booking", "dna", "summary", "similar"],
    played: ["holes", "conditions", "pulse", "summary", "dna", "booking", "similar"],
  };

  const banner =
    relationship === "upcoming" && nextTeeTime
      ? {
          icon: "calendar-outline",
          text: `${skin.vocab.visitTime} ${nextTeeTime.toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`,
        }
      : relationship === "played"
        ? { icon: "checkmark-done", text: rating != null ? `You've played here · ${shownRating(rating)} / 10` : "You've played here" }
        : relationship === "want"
          ? { icon: "bookmark", text: status === "want" ? `On your ${skin.vocab.wantTo} list` : "Saved to your lists" }
          : null;

  const sections: Record<SectionId, React.ReactNode> = {
    teeTimes: (
      <>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={skin.vocab.setVisitTimeReminder}
          accessibilityState={{ expanded: timePickerOpen }}
          style={styles.visitRow}
          onPress={() => {
            if (!requireSignIn("Sign in to set tee-time reminders.")) return;
            setTimePickerOpen((open) => !open);
          }}
        >
          <Ionicons name="alarm-outline" size={18} color={tripColors.text} />
          <Text style={styles.visitRowText}>{skin.vocab.setVisitTimeReminder}</Text>
          <Ionicons name={timePickerOpen ? "chevron-up" : "chevron-down"} size={15} color={tripColors.secondary} />
        </Pressable>
        {timePickerOpen && (
          <View style={styles.card}>
            <DateTimePicker
              value={draftTime}
              mode="datetime"
              display="spinner"
              minimumDate={new Date()}
              minuteInterval={10}
              onChange={(_e, d) => d && setDraftTime(d)}
            />
            {!canSetReminder && (
              <Text style={[type.caption, { textAlign: "center" }]}>
                {draftTime.getTime() <= Date.now()
                  ? "Choose a future tee time."
                  : "The 24-hour reminder window has passed."}
              </Text>
            )}
            <Pressable
              accessibilityRole="button"
              style={[styles.button, addVisitTime.isPending && { opacity: 0.6 }]}
              disabled={addVisitTime.isPending}
              onPress={confirmVisitTime}
            >
              <Text style={styles.buttonText}>
                {canSetReminder ? "Remind me 24 hours before" : "Save tee time"}
              </Text>
            </Pressable>
          </View>
        )}
        {myVisitTimes.length > 0 && (
          <View style={styles.card}>
            <Text style={type.heading}>{skin.vocab.visitTimes}</Text>
            {myVisitTimes.map((v) => (
              <VisitTimeRow key={v.id} visit={v} />
            ))}
          </View>
        )}
      </>
    ),
    booking: <BookingCard placeId={place.id} teeTimeIso={nextTeeTime?.toISOString()} />,
    dna: <CourseDnaCard attrs={place.attrs} />,
    conditions: <CourseConditionsCard placeId={place.id} />,
    // Golfer condition reports (incl. community aeration) + community rating.
    pulse: <CommunityPulse placeId={place.id} />,
    summary: <SummaryCard placeId={place.id} />,
    holes: <HolesListCard placeId={place.id} onOpenHole={openHoles} />,
    similar:
      similar && similar.length > 0 ? (
        <View style={styles.card}>
          <Text accessibilityRole="header" style={type.heading}>Similar {skin.vocab.places}</Text>
          {similar.map((sp) => (
            <Pressable key={sp.id} accessibilityRole="button" style={styles.similarRow} onPress={() => router.push(`/place/${sp.slug}`)}>
              <CourseThumbnail slug={sp.slug} />
              <View style={{ flex: 1 }}>
                <Text style={styles.similarTitle}>{sp.name}</Text>
                <Text style={type.caption}>{[sp.city, sp.region].filter(Boolean).join(", ")}</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
            </Pressable>
          ))}
        </View>
      ) : null,
  };

  const scrollTo = (id: SectionId | "visit") => {
    const y = sectionY.current[id];
    if (y != null) scrollRef.current?.scrollTo({ y: Math.max(0, y - top - 58), animated: true });
  };

  const compare = () => router.push(`/compare?slugs=${encodeURIComponent(place.slug)}`);
  const back = () => router.canGoBack() ? router.back() : router.replace("/");
  const menuActions = [
    { title: "Plan your visit", run: () => scrollTo("visit") },
    { title: "Set a tee time reminder", run: () => scrollTo("teeTimes") },
    { title: "Compare courses", run: compare },
    { title: "Course conditions", run: () => scrollTo("pulse") },
  ];
  const openMenu = () => {
    if (Platform.OS !== "ios") {
      Alert.alert("Course options", undefined, [
        { text: "Cancel", style: "cancel" },
        { text: "Plan your visit", onPress: () => scrollTo("visit") },
        { text: "Compare courses", onPress: compare },
      ]);
      return;
    }
    ActionSheetIOS.showActionSheetWithOptions({
      options: ["Cancel", ...menuActions.map((action) => action.title)],
      cancelButtonIndex: 0,
    }, (index) => menuActions[index - 1]?.run());
  };
  const chromeInk = headerOnCanvas ? tripColors.text : "#FFFFFF";

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerShown: false }} />
      {isFocused && <StatusBar style={statusOnCanvas ? "dark" : "light"} />}
      <ScrollView
        ref={scrollRef}
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{ paddingHorizontal: spacing.page, paddingBottom: bottom + spacing.lg }}
        scrollEventThrottle={32}
        onScroll={(event) => {
          onScroll(event);
          const past = event.nativeEvent.contentOffset.y > heroHeight - top - 56;
          if (past !== headerOnCanvas) setHeaderOnCanvas(past);
        }}
      >
        <View style={styles.cover} onLayout={onHeroLayout}>
          <CourseAlbum key={place.slug} placeId={place.id} name={place.name} slug={place.slug} height={heroHeight} />
        </View>
        <View style={styles.titleGroup}>
          <Text accessibilityRole="header" style={styles.courseTitle}>{courseDisplayName(place.slug, place.name)}</Text>
          {location && <Text style={styles.location}>{location}</Text>}
        </View>

        {banner && (
          <View style={styles.banner}>
            <Ionicons name={banner.icon as never} size={15} color={colors.primary} />
            <Text style={[type.caption, { color: colors.textPrimary, flex: 1 }]}>{banner.text}</Text>
          </View>
        )}

        <View style={styles.statusRow}>
          <Pressable accessibilityRole="button" style={[styles.statusButton, styles.addTrip]} onPress={openAddToTrip}>
            <Ionicons name="trail-sign-outline" size={20} color="#FFFFFF" />
            <Text style={[styles.statusText, { color: "#FFFFFF" }]}>Add to trip</Text>
          </Pressable>
          <Pressable accessibilityRole="button"
            accessibilityLabel={status === "visited" ? skin.vocab.visited : "Log play"}
            style={styles.statusButton}
            onPress={togglePlayed}
            disabled={markPlayed.pending || remove.isPending}
          >
            <Ionicons name={status === "visited" ? "checkmark-circle" : "checkmark-circle-outline"}
              size={20} color={tripColors.text} />
            <Text style={styles.statusText}>{status === "visited" ? skin.vocab.visited : "Log play"}</Text>
          </Pressable>
        </View>

        <CourseDetails key={place.slug} slug={place.slug} facts={facts} settingsFromCourse={settingChips} tags={pin?.tags ?? []} description={description}>
          {holeCount > 0 ? (
            <Pressable accessibilityRole="button" style={styles.primaryButton} onPress={() => openHoles()}>
              <Ionicons name="cube-outline" size={18} color="#FFF" />
              <Text style={styles.primaryButtonText}>Open Course Atlas</Text>
              <Text style={styles.primaryButtonMeta}>{holeCount} holes{isViewerConfigured ? " · 3D" : ""}</Text>
            </Pressable>
          ) : overviewOnly ? (
            <Pressable accessibilityRole="button" style={styles.primaryButton} onPress={openOverview}>
              <Ionicons name="cube-outline" size={18} color="#FFF" />
              <Text style={styles.primaryButtonText}>Open 3D overview</Text>
              {scene?.hasTour && <Text style={styles.primaryButtonMeta}>Course flyover</Text>}
            </Pressable>
          ) : null}
        </CourseDetails>
        <CourseWeather lat={pin?.lat} lng={pin?.lng} teeTime={nextTeeTime} />

        {/* Plan your visit: booking is always a partner link-out. */}
        <View style={styles.visit} onLayout={(event) => { sectionY.current.visit = event.nativeEvent.layout.y; }}>
          <Text accessibilityRole="header" style={styles.visitHeading}>Plan your visit</Text>
          {canBook && (
            <Pressable style={[styles.primaryButton, { marginTop: spacing.sm }]} onPress={() => scrollTo("booking")}>
              <Ionicons name="calendar-outline" size={18} color="#FFF" />
              <Text style={styles.primaryButtonText}>Book a tee time</Text>
              <Text style={styles.primaryButtonMeta}>on a partner site</Text>
            </Pressable>
          )}
          <View style={styles.quickActionsRow}>
            {quickActions.map((action) => (
              <Pressable key={action.key} accessibilityRole="link" accessibilityLabel={action.label} style={styles.quickAction}
                onPress={() => Linking.openURL(action.href).catch(() => {})}>
                <EditorialGlass light radius={14} />
                <Ionicons name={action.icon as never} size={20} color={tripColors.text} />
                <Text style={styles.quickActionText}>
                  {action.label}
                </Text>
              </Pressable>
            ))}
            <Pressable accessibilityRole="button" accessibilityLabel="Compare" style={styles.quickAction} onPress={compare}>
              <EditorialGlass light radius={14} />
              <Ionicons name="git-compare-outline" size={20} color={tripColors.text} />
              <Text style={styles.quickActionText}>Compare</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.visitRows} onLayout={(event) => { sectionY.current.teeTimes = event.nativeEvent.layout.y; }}>
          {sections.teeTimes}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={rating == null ? "Rate the course" : "Edit your rating"}
            style={[styles.visitRow, styles.visitRowLast]}
            onPress={() => {
              if (requireSignIn("Sign in to rate this course.")) {
                openRating({ id: place.id, name: courseDisplayName(place.slug, place.name) }, { logOnSave: status !== "visited" });
              }
            }}
          >
            <Ionicons name="star-outline" size={18} color={tripColors.text} />
            <Text style={styles.visitRowText}>{rating == null ? "Rate the course" : "Edit your rating"}</Text>
            {rating != null && <Text style={type.caption}>{shownRating(rating)} / 10</Text>}
            <Ionicons name="chevron-forward" size={15} color={tripColors.secondary} />
          </Pressable>
        </View>

        {ORDER[relationship].map((id) =>
          sections[id] ? (
            <View
              key={id}
              onLayout={(e) => {
                sectionY.current[id] = e.nativeEvent.layout.y;
              }}
            >
              {sections[id]}
            </View>
          ) : null,
        )}
      </ScrollView>
      <View pointerEvents="box-none" style={[styles.toolbar, { paddingTop: top + 4 }]}>
        <View style={styles.toolbarBack}>
          <EditorialGlass radius={22} light={headerOnCanvas} />
          <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={back} style={styles.tool}>
            <Ionicons name="chevron-back" size={24} color={chromeInk} />
          </Pressable>
        </View>
        <View style={styles.toolbarGroup}>
          <EditorialGlass radius={22} light={headerOnCanvas} />
          <Pressable accessibilityRole="button" accessibilityLabel={saved ? "Saved. Open save options" : "Save course"}
            onPress={openSave} style={styles.tool}>
            <Ionicons name={saved ? "bookmark" : "bookmark-outline"} size={21} color={chromeInk} />
          </Pressable>
          <View style={[styles.toolDivider, { backgroundColor: headerOnCanvas ? tripColors.divider : "#FFFFFF55" }]} />
          <Pressable accessibilityRole="button" accessibilityLabel="Course options" onPress={openMenu} style={styles.tool}>
            <Ionicons name="ellipsis-horizontal" size={22} color={chromeInk} />
          </Pressable>
        </View>
      </View>
      <SaveSheet visible={saveOpen} placeId={place.id} placeName={place.name} onClose={() => setSaveOpen(false)} />
      <AddToTripSheet visible={tripOpen} place={place} onClose={() => setTripOpen(false)} />
    </View>
  );
}

/**
 * Community rating and condition advisories shown when available.
 */
function CommunityPulse({ placeId }: { placeId: string }) {
  const { data: rating } = usePlaceRating(placeId);
  const { data: conditions } = useConditions(placeId);
  const [openCondition, setOpenCondition] = useState<ConditionSummary | null>(null);
  if (!rating && !conditions?.length) return null;

  return (
    <View style={styles.card}>
      {rating && (
        <View style={styles.pulseRating}>
          <Text style={type.numeral}>{(rating.avg / 2).toFixed(1)}</Text>
          <Text style={type.label}>{rating.rating_count} ratings</Text>
        </View>
      )}
      {conditions && conditions.length > 0 && (
        <View style={styles.chipRow}>
          {conditions.map((c) => {
            const counts = { poor: c.poor_count, ok: c.ok_count, good: c.good_count };
            const dominant = dominantBucket(counts);
            return (
              <Pressable
                key={c.kind}
                style={[styles.conditionChip, { borderColor: scoreColor(dominant) }]}
                onPress={() => setOpenCondition(c)}
              >
                <Text style={[type.label, { color: scoreColor(dominant) }]}>
                  {conditionLabel(c.kind)} · {conditionBreakdownLabel(counts)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}
      <ConditionDetailSheet condition={openCondition} placeId={placeId} onClose={() => setOpenCondition(null)} />
    </View>
  );
}

function ConditionDetailSheet({
  condition,
  placeId,
  onClose,
}: {
  condition: ConditionSummary | null;
  placeId: string;
  onClose: () => void;
}) {
  const endorse = useEndorseCondition();
  const reportContent = useReportContent();
  // "done" means "I agree, still true". It never touches the reporter count,
  // which only grows from independent report_condition calls.
  //
  // Two caveats worth knowing before trusting this button's feedback:
  // (1) the `endorsements` count counts only people with NO report of their
  //     own on this (place, kind) in the window — the view excludes
  //     self-reporters so reporters + endorsements is a true headcount. So if
  //     you already reported this aspect yourself, the RPC still succeeds and
  //     this still flips to "done", but every visible number stays put. The
  //     only "already participated" state we can detect client-side is `own`
  //     (endorsing your own report), and catching the other case would cost a
  //     per-user query on a screen we deliberately keep query-light.
  // (2) it does still push the row's expires_at out, but that governs
  //     retention only — the displayed counts run off a fixed 14-day
  //     created_at window, so endorsing never keeps a number on screen.
  // "own" is a real, expected state (your own report put the row here), not
  // an error — the endorse RPC rejects it with own_report.
  const requireSignIn = useRequireSignIn();
  const [endorseState, setEndorseState] = useState<"idle" | "done" | "own">("idle");

  useEffect(() => setEndorseState("idle"), [condition?.kind]);

  if (!condition) return null;

  const doEndorse = () => {
    if (!requireSignIn("Sign in to confirm condition reports.")) return;
    Haptics.selectionAsync().catch(() => {});
    endorse.mutate(
      { placeId, reportId: condition.latest_report_id },
      {
        onSuccess: () => setEndorseState("done"),
        onError: (err) => {
          if ((err as Error).message?.includes("own_report")) setEndorseState("own");
          // any other failure: stay idle, so a retap just tries again
        },
      },
    );
  };

  const doReport = () => {
    if (!requireSignIn("Sign in to report content.")) return;
    Alert.alert("Report this condition note?", "We review reports within 24 hours.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Report",
        style: "destructive",
        onPress: () =>
          reportContent.mutate({
            targetType: "condition_report",
            targetId: condition.latest_report_id,
            reason: "inappropriate condition report",
          }),
      },
    ]);
  };

  const endorseLabel =
    endorseState === "done" ? "Still there — thanks" : endorseState === "own" ? "That's your report" : "I saw this too";

  const counts = { poor: condition.poor_count, ok: condition.ok_count, good: condition.good_count };
  const dominant = dominantBucket(counts);

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.sheetBackdrop} onPress={onClose} />
      <View style={styles.sheet}>
        <Text style={type.heading}>{conditionLabel(condition.kind)}</Text>
        <Text style={[type.body, { color: scoreColor(dominant), fontWeight: "700", marginTop: spacing.xs }]}>
          {conditionBreakdownLabel(counts)}
        </Text>
        <Text style={[type.caption, { marginTop: 2 }]}>
          {condition.reporters} reporters in the past 2 weeks · latest report {relativeAge(condition.latest_at)}
        </Text>
        {condition.latest_note ? (
          <Text style={[type.body, { marginTop: spacing.sm }]}>{condition.latest_note}</Text>
        ) : null}
        {condition.endorsements > 0 && (
          <Text style={[type.caption, { marginTop: spacing.xs }]}>
            {condition.endorsements}{" "}
            {condition.endorsements === 1 ? skin.vocab.reporterNounSingular : skin.vocab.reporterNoun} agreed
          </Text>
        )}
        <Pressable
          style={[styles.button, (endorseState !== "idle" || endorse.isPending) && { opacity: 0.6 }]}
          disabled={endorseState !== "idle" || endorse.isPending}
          onPress={doEndorse}
        >
          <Text style={styles.buttonText}>{endorseLabel}</Text>
        </Pressable>
        <Pressable style={{ marginTop: spacing.md, alignSelf: "center" }} onPress={doReport} hitSlop={8}>
          <Text style={[type.caption, { color: "#B4552D" }]}>Report</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: tripColors.background },
  cover: { marginHorizontal: -spacing.page, backgroundColor: "#26322F" },
  toolbar: {
    position: "absolute", top: 0, left: 0, right: 0, flexDirection: "row", justifyContent: "space-between",
    alignItems: "center", paddingHorizontal: spacing.page, paddingBottom: 6,
  },
  toolbarBack: { borderRadius: 22 },
  toolbarGroup: { flexDirection: "row", alignItems: "center", borderRadius: 22 },
  tool: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  toolDivider: { width: StyleSheet.hairlineWidth, height: 24 },
  titleGroup: { marginTop: 17, gap: 2 },
  courseTitle: { ...type.editorialTitle, fontSize: 29, letterSpacing: -0.65 },
  location: { fontSize: 15, color: tripColors.secondary },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background, padding: spacing.lg },
  statusRow: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.md },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    marginTop: spacing.sm,
    paddingVertical: 6,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.card,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairline,
  },
  statusButton: {
    flex: 1, flexDirection: "row", gap: spacing.sm, minHeight: 46, borderRadius: 12,
    alignItems: "center", justifyContent: "center", paddingHorizontal: 8, paddingVertical: 6,
  },
  addTrip: { flex: 1.55, backgroundColor: tripColors.text },
  statusText: { fontSize: 15, fontWeight: "600", color: tripColors.text, flexShrink: 1 },
  visit: { paddingTop: 18, paddingBottom: 8 },
  visitHeading: { fontSize: 20, fontWeight: "600", color: tripColors.text },
  quickActionsRow: {
    flexDirection: "row",
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  quickAction: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    minHeight: 56,
    paddingVertical: spacing.sm,
    paddingHorizontal: 6,
    borderRadius: 14,
  },
  quickActionText: { fontSize: 12, fontWeight: "500", color: tripColors.text, textAlign: "center" },
  visitRows: { marginTop: spacing.sm },
  visitRow: {
    flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 44,
    paddingVertical: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderColor: tripColors.divider,
  },
  visitRowLast: { borderBottomWidth: StyleSheet.hairlineWidth },
  visitRowText: { fontSize: 14, color: tripColors.text, flex: 1 },
  primaryButton: {
    flexDirection: "row",
    gap: spacing.sm,
    height: BUTTON_H,
    borderRadius: radii.control,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primary,
    marginTop: spacing.sm,
  },
  primaryButtonText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
  primaryButtonMeta: { color: "#FFFFFF", opacity: 0.7, fontSize: 12 },
  card: { backgroundColor: colors.surface, borderRadius: radii.card, padding: spacing.md, marginTop: spacing.md },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  similarRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#E7E7E3",
    marginTop: spacing.xs,
  },
  similarTitle: { ...type.body, fontWeight: "600" },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: spacing.sm,
  },
  button: {
    marginTop: spacing.md,
    height: 48,
    borderRadius: radii.control,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primary,
  },
  buttonText: { color: "#FFFFFF", fontSize: 16, fontWeight: "600" },
  pulseRating: { alignItems: "center", gap: 3, paddingBottom: spacing.sm },
  conditionChip: {
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: radii.chip,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  sheetBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)" },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    padding: spacing.lg,
    paddingBottom: spacing.xl,
  },
});
