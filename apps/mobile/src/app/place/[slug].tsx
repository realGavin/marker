import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Stack, useLocalSearchParams } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { skin } from "../../skin";
import { BUTTON_H, colors, spacing, type, radii } from "../../ui/theme";
import { ScoreRow, scoreColor, dominantBucket, conditionBreakdownLabel } from "../../ui/ConditionScore";
import * as Haptics from "expo-haptics";
import {
  usePlace,
  useMyLogs,
  useUpsertLog,
  useDeleteLog,
  useSimilarPlaces,
  useLists,
  usePlaceListIds,
  usePlaceRating,
  useConditions,
  useReportCondition,
  useEndorseCondition,
  useReportContent,
  type ConditionSummary,
  type ConditionScore,
} from "../../lib/data";
import { useRouter } from "expo-router";
import DateTimePicker from "@react-native-community/datetimepicker";
import { NotePublicToggle, PostVisitSheet, StarRating } from "../../ui/PostVisitSheet";
import {
  BookingCard,
  CourseConditionsCard,
  CourseDnaCard,
  HolesListCard,
  PreviewHero,
  SummaryCard,
  WeatherCard,
} from "../../ui/CourseSections";
import { trackCourseEvent } from "../../lib/events";
import { useNotePublic, useSetNotePublic } from "../../lib/notes";
import { DraftTravelMinutesRow } from "../../ui/TravelMinutes";
import { VisitTimeRow } from "../../ui/VisitTimeRow";
import { scheduleVisitReminders } from "../../lib/reminders";
import { useVisitTimes, useAddVisitTime, useSetTravelMinutes } from "../../lib/data";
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

type Fact = ReturnType<typeof skin.attributeFacts>[number];
/** A fact the skin marked for the instrument strip by giving it a `cluster`. */
type ClusterFact = Fact & { cluster: NonNullable<Fact["cluster"]> };

/** The strip fits four instruments; the skin picks which, and in what order. */
const CLUSTER_MAX = 4;

export default function PlaceScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const router = useRouter();
  const { data: place, isPending, isError, refetch: refetchPlace } = usePlace(slug ?? "");
  const { data: similar } = useSimilarPlaces(place?.id);
  const { data: logs } = useMyLogs();
  const upsert = useUpsertLog();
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
  const [titleInHeader, setTitleInHeader] = useState(false);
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
  const setTravelMinutes = useSetTravelMinutes();
  const [timePickerOpen, setTimePickerOpen] = useState(false);
  const [draftTime, setDraftTime] = useState<Date>(() => {
    const d = new Date(Date.now() + 24 * 3600_000);
    d.setMinutes(0, 0, 0);
    return d;
  });
  // No prefill: with no routing data source, a "distance from current
  // location" guess reads current location (not home), can prefill 0 when
  // the visit is created standing at the place itself, and — once the visit
  // saves — an estimated number and a typed one render identically, including
  // in the reminder text. A blank field the user fills in once is the
  // honest version of this feature.
  const [draftTravelMinutes, setDraftTravelMinutes] = useState<number | null>(null);

  const myLog = logs?.find((l) => l.place.slug === slug);
  const [note, setNote] = useState("");
  const [rating, setRating] = useState<number | null>(null);
  const [noteSaved, setNoteSaved] = useState(false);
  const [postVisitOpen, setPostVisitOpen] = useState(false);

  useEffect(() => {
    setNote(myLog?.note ?? "");
    setRating(myLog?.rating ?? null);
  }, [myLog?.note, myLog?.rating]);

  const { data: notePublic } = useNotePublic(place?.id);
  const setNotePublic = useSetNotePublic();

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
  const clusterFacts = facts
    .filter((f): f is ClusterFact => f.cluster !== undefined)
    .slice(0, CLUSTER_MAX);
  const rowFacts = facts.filter((f) => f.cluster === undefined);
  const derivedStats = clusterFacts.filter((f) => f.derived).map((f) => f.label);
  const settingChips = skin.settingChips?.(place.attrs) ?? [];
  // Anything the skin flagged as computed from open data — including the chips.
  const website = (place.attrs as { website?: string } | null)?.website;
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
        website: website ?? null,
      }),
    }))
    .filter((link): link is typeof link & { href: string } => link.href !== null);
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

  const confirmVisitTime = async () => {
    try {
      const id = await addVisitTime.mutateAsync({ placeId: place.id, at: draftTime });
      if (draftTravelMinutes != null) {
        // Best-effort: reminders below use the value directly regardless of
        // whether this write lands, so a failure here doesn't cost the
        // reminder itself — only the saved value for other devices/sessions.
        await setTravelMinutes.mutateAsync({ visitId: id, minutes: draftTravelMinutes }).catch(() => {});
      }
      setTimePickerOpen(false);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      const granted = await scheduleVisitReminders(id, place.name, draftTime, draftTravelMinutes);
      // Reset the draft so the next visit created on this screen starts fresh.
      setDraftTravelMinutes(null);
      if (!granted) {
        Alert.alert(
          "Reminders off",
          `Saved, but notifications are disabled — enable them in Settings to get reminded the evening before and when it's time to leave for your ${skin.vocab.visitTime.toLowerCase()}.`,
        );
      }
    } catch {
      Alert.alert("Couldn't save", "Please try again.");
    }
  };

  /** Played toggle. Un-marking deletes the log (rating and note too), so it asks first. */
  const togglePlayed = () => {
    if (!requireSignIn("Sign in to log courses you've played.")) return;
    if (status === "visited") {
      Alert.alert(`Remove from ${skin.vocab.visited}?`, "Your rating and note for this course will be deleted.", [
        { text: "Cancel", style: "cancel" },
        { text: "Remove", style: "destructive", onPress: () => remove.mutate(place.id) },
      ]);
      return;
    }
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    upsert.mutate(
      { placeId: place.id, status: "visited", rating, note: note || null },
      { onSuccess: () => rating == null && setPostVisitOpen(true) },
    );
  };

  const openAddToTrip = () => {
    if (!requireSignIn("Sign in to add courses to your trips.")) return;
    setTripOpen(true);
  };

  const openSave = () => {
    if (!requireSignIn("Sign in to save courses to Want to play and your lists.")) return;
    setSaveOpen(true);
  };

  const saveDetails = (r: number | null) => {
    setRating(r);
    if (status === "visited") {
      upsert.mutate({ placeId: place.id, status: "visited", rating: r, note: note || null });
    }
  };

  // ---- relationship-aware layout (V2, decision 0004) ----
  // The same page, reordered by where the golfer is with this course:
  // a booked round beats played, which beats saved, which beats new.
  type Relationship = "new" | "want" | "upcoming" | "played";
  const saved = status === "want" || inMyLists > 0;
  const relationship: Relationship =
    myVisitTimes.length > 0 ? "upcoming" : status === "visited" ? "played" : saved ? "want" : "new";

  type SectionId =
    | "teeTimes" | "yourRating" | "facts" | "booking" | "dna" | "conditions"
    | "pulse" | "weather" | "summary" | "holes" | "description" | "similar";
  const ORDER: Record<Relationship, SectionId[]> = {
    // never been: what is it like, what do golfers say
    new: ["facts", "summary", "dna", "holes", "conditions", "pulse", "weather", "booking", "teeTimes", "description", "similar"],
    // saved: get it booked, check it's in shape
    want: ["booking", "teeTimes", "conditions", "weather", "facts", "dna", "holes", "summary", "pulse", "description", "similar"],
    // round coming up: prepare
    upcoming: ["teeTimes", "weather", "holes", "conditions", "pulse", "booking", "facts", "dna", "summary", "description", "similar"],
    // played: your history first
    played: ["yourRating", "holes", "conditions", "pulse", "summary", "facts", "dna", "booking", "teeTimes", "weather", "description", "similar"],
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
          style={styles.addToList}
          onPress={() => {
            if (!requireSignIn("Sign in to set tee-time reminders.")) return;
            setTimePickerOpen(!timePickerOpen);
          }}
        >
          <Ionicons name="alarm-outline" size={18} color={colors.primary} />
          <Text style={styles.addToListText}>{skin.vocab.setVisitTimeReminder}</Text>
          <Ionicons name={timePickerOpen ? "chevron-up" : "chevron-down"} size={15} color={colors.textSecondary} />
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
            <DraftTravelMinutesRow minutes={draftTravelMinutes} onChange={setDraftTravelMinutes} />
            <Pressable
              style={[styles.button, addVisitTime.isPending && { opacity: 0.6 }]}
              disabled={addVisitTime.isPending}
              onPress={confirmVisitTime}
            >
              <Text style={styles.buttonText}>Remind me the evening before & when it's time to leave</Text>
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
    yourRating:
      status === "visited" ? (
        <View style={styles.card}>
          <Text style={type.heading}>Your rating</Text>
          {/* Same half-tap StarRating the post-visit sheet uses (see M2) —
              one rating control app-wide. */}
          <StarRating value={rating} onChange={saveDetails} />
          {rating != null && <Text style={type.caption}>{shownRating(rating)} / 10</Text>}
          <TextInput
            style={styles.noteInput}
            placeholder="Add a note…"
            placeholderTextColor={colors.textSecondary}
            value={note}
            onChangeText={setNote}
            onEndEditing={() =>
              upsert.mutate(
                { placeId: place.id, status: "visited", rating, note: note || null },
                {
                  onSuccess: () => {
                    setNoteSaved(true);
                    setTimeout(() => setNoteSaved(false), 2000);
                  },
                },
              )
            }
            multiline
          />
          {noteSaved && <Text style={[type.caption, { color: colors.primary, marginTop: spacing.xs }]}>Saved ✓</Text>}
          <NotePublicToggle
            value={notePublic === true}
            onChange={(next) => setNotePublic.mutate({ placeId: place.id, isPublic: next })}
          />
        </View>
      ) : null,
    facts:
      rowFacts.length > 0 || settingChips.length > 0 ? (
        <View style={styles.card}>
          <Text style={[type.heading, { marginBottom: spacing.xs }]}>About the course</Text>
          {rowFacts.map((f) => (
            <View key={f.label} style={styles.factRow}>
              <Text style={[type.label, { width: 100 }]}>{f.label}</Text>
              <Text style={[type.body, { flex: 1 }]}>{f.value}</Text>
              {f.derived && <Text style={styles.estTag}>estimated</Text>}
            </View>
          ))}
          {settingChips.length > 0 && (
            <View style={styles.factRow}>
              <Text style={[type.label, { width: 100 }]}>Setting</Text>
              <Text style={[type.body, { flex: 1 }]}>{settingChips.join(" · ")}</Text>
              <Text style={styles.estTag}>open data</Text>
            </View>
          )}
        </View>
      ) : null,
    booking: <BookingCard placeId={place.id} teeTimeIso={nextTeeTime?.toISOString()} />,
    dna: <CourseDnaCard attrs={place.attrs} />,
    conditions: <CourseConditionsCard placeId={place.id} />,
    // Golfer condition reports (incl. community aeration) + community rating.
    pulse: <CommunityPulse placeId={place.id} />,
    weather: <WeatherCard lat={pin?.lat} lng={pin?.lng} teeTime={nextTeeTime} />,
    summary: <SummaryCard placeId={place.id} />,
    holes: <HolesListCard placeId={place.id} onOpenHole={openHoles} />,
    description: (
      <View style={styles.card}>
        <Text style={type.body}>{place.description ?? "Description coming soon."}</Text>
      </View>
    ),
    similar:
      similar && similar.length > 0 ? (
        <View style={styles.card}>
          <Text style={type.heading}>Similar {skin.vocab.places}</Text>
          {similar.map((sp) => (
            <Pressable key={sp.id} style={styles.similarRow} onPress={() => router.push(`/place/${sp.slug}`)}>
              <View style={{ flex: 1 }}>
                <Text style={type.body} numberOfLines={1}>{sp.name}</Text>
                <Text style={type.caption}>{[sp.city, sp.region].filter(Boolean).join(", ")}</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
            </Pressable>
          ))}
        </View>
      ) : null,
  };

  const scrollTo = (id: SectionId) => {
    const y = sectionY.current[id];
    if (y != null) scrollRef.current?.scrollTo({ y: Math.max(0, y - spacing.md), animated: true });
  };

  return (
    <>
      <Stack.Screen options={{ title: titleInHeader ? place.name : "", headerBackTitle: "Back" }} />
      <ScrollView
        ref={scrollRef}
        style={styles.container}
        contentContainerStyle={{ padding: spacing.page, paddingTop: spacing.sm, paddingBottom: spacing.xl * 2 }}
        scrollEventThrottle={32}
        onScroll={(e) => {
          const past = e.nativeEvent.contentOffset.y > 240;
          if (past !== titleInHeader) setTitleInHeader(past);
        }}
      >
        <PreviewHero placeId={place.id} slug={place.slug} onWalk={(h) => (overviewOnly ? openOverview() : openHoles(h))} />
        <Text style={type.title}>{place.name}</Text>
        {location ? <Text style={[type.caption, { marginTop: spacing.xs }]}>{location}</Text> : null}

        {banner && (
          <View style={styles.banner}>
            <Ionicons name={banner.icon as never} size={15} color={colors.primary} />
            <Text style={[type.caption, { color: colors.textPrimary, flex: 1 }]}>{banner.text}</Text>
          </View>
        )}

        {/* Primary actions: research first — save it, put it on a trip, log a play. */}
        <View style={styles.statusRow}>
          <Pressable style={[styles.statusButton, saved && styles.statusActiveWant]} onPress={openSave}>
            <Ionicons name={saved ? "bookmark" : "bookmark-outline"} size={18} color={saved ? "#FFF" : colors.accent} />
            <Text style={[styles.statusText, { color: saved ? "#FFF" : colors.accent }]}>{saved ? "Saved" : "Save"}</Text>
          </Pressable>
          <Pressable style={styles.statusButton} onPress={openAddToTrip}>
            <Ionicons name="trail-sign-outline" size={18} color={colors.primary} />
            <Text style={styles.statusText}>Add to trip</Text>
          </Pressable>
          <Pressable
            style={[styles.statusButton, status === "visited" && styles.statusActive]}
            onPress={togglePlayed}
            disabled={upsert.isPending || remove.isPending}
          >
            <Ionicons
              name={status === "visited" ? "checkmark-circle" : "checkmark-circle-outline"}
              size={19}
              color={status === "visited" ? "#FFF" : colors.primary}
            />
            <Text style={[styles.statusText, status === "visited" && { color: "#FFF" }]}>
              {status === "visited" ? skin.vocab.visited : "Log play"}
            </Text>
          </Pressable>
        </View>

        {/* Course Atlas: the research entry point, with what we know and what's estimated. */}
        <View style={styles.card}>
          <Text style={type.heading}>Explore the course</Text>
          {clusterFacts.length > 0 && (
            <View style={styles.instrumentRow}>
              {clusterFacts.map((f, i, arr) => (
                <View key={f.label} style={[styles.instrument, i < arr.length - 1 && styles.instrumentDivider]}>
                  <Text style={type.numeral}>{f.cluster.numeral}</Text>
                  <Text style={type.label}>{f.cluster.unit}</Text>
                </View>
              ))}
            </View>
          )}
          {derivedStats.length > 0 && (
            <Text style={[type.caption, { marginTop: spacing.xs }]}>
              {derivedStats.join(", ")} derived from open map and elevation data.
            </Text>
          )}
          {holeCount > 0 ? (
            <Pressable style={[styles.primaryButton, { marginTop: spacing.md }]} onPress={() => openHoles()}>
              <Ionicons name="cube-outline" size={18} color="#FFF" />
              <Text style={styles.primaryButtonText}>Open Course Atlas</Text>
              <Text style={styles.primaryButtonMeta}>{holeCount} holes{isViewerConfigured ? " · 3D" : ""}</Text>
            </Pressable>
          ) : overviewOnly ? (
            <>
              <Text style={[type.caption, { marginTop: spacing.sm }]}>
                Hole-by-hole maps aren't available for this course yet, but you can explore the whole course in 3D.
              </Text>
              <Pressable style={[styles.primaryButton, { marginTop: spacing.md }]} onPress={openOverview}>
                <Ionicons name="cube-outline" size={18} color="#FFF" />
                <Text style={styles.primaryButtonText}>Open 3D overview</Text>
                {scene?.hasTour && <Text style={styles.primaryButtonMeta}>+ course flyover</Text>}
              </Pressable>
            </>
          ) : (
            <Text style={[type.caption, { marginTop: spacing.sm }]}>
              Hole-by-hole maps and the 3D view aren't available for this course yet.
            </Text>
          )}
        </View>

        {/* Plan your visit: booking is always a partner link-out. */}
        <View style={styles.card}>
          <Text style={type.heading}>Plan your visit</Text>
          {canBook && (
            <Pressable style={[styles.primaryButton, { marginTop: spacing.sm }]} onPress={() => scrollTo("booking")}>
              <Ionicons name="calendar-outline" size={18} color="#FFF" />
              <Text style={styles.primaryButtonText}>Book a tee time</Text>
              <Text style={styles.primaryButtonMeta}>on a partner site</Text>
            </Pressable>
          )}
          <View style={styles.quickActionsRow}>
            {quickActions.map((action) => (
              <Pressable key={action.key} style={styles.quickAction} onPress={() => Linking.openURL(action.href).catch(() => {})}>
                <Ionicons name={action.icon as never} size={20} color={colors.primary} />
                <Text style={styles.quickActionText} numberOfLines={1}>
                  {action.label}
                </Text>
              </Pressable>
            ))}
            <Pressable
              style={styles.quickAction}
              onPress={() => router.push(`/compare?slugs=${encodeURIComponent(place.slug)}`)}
            >
              <Ionicons name="git-compare-outline" size={20} color={colors.primary} />
              <Text style={styles.quickActionText}>Compare</Text>
            </Pressable>
          </View>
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
      <PostVisitSheet
        visible={postVisitOpen}
        placeId={place.id}
        note={note}
        onClose={() => setPostVisitOpen(false)}
      />
      <SaveSheet visible={saveOpen} placeId={place.id} placeName={place.name} onClose={() => setSaveOpen(false)} />
      <AddToTripSheet visible={tripOpen} place={place} onClose={() => setTripOpen(false)} />
    </>
  );
}

/**
 * Community rating + condition advisories, right after the instrument
 * cluster. Every piece hides on its own when there's no data — this whole
 * block can render as just the always-on "Report condition" row.
 */
function CommunityPulse({ placeId }: { placeId: string }) {
  const { data: rating } = usePlaceRating(placeId);
  const { data: conditions } = useConditions(placeId);
  const [openCondition, setOpenCondition] = useState<ConditionSummary | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const requireSignIn = useRequireSignIn();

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
      <Pressable
        style={styles.addToList}
        onPress={() => requireSignIn("Sign in to report course conditions.") && setReportOpen(true)}
      >
        <Ionicons name="megaphone-outline" size={17} color={colors.primary} />
        <Text style={styles.addToListText}>Report condition</Text>
      </Pressable>

      <ConditionDetailSheet condition={openCondition} placeId={placeId} onClose={() => setOpenCondition(null)} />
      <ReportConditionSheet visible={reportOpen} placeId={placeId} onClose={() => setReportOpen(false)} />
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

/** Pick one aspect, score it Good/OK/Poor, optionally note it — one report, done. */
function ReportConditionSheet({
  visible,
  placeId,
  onClose,
}: {
  visible: boolean;
  placeId: string;
  onClose: () => void;
}) {
  const reportCondition = useReportCondition();
  const [kind, setKind] = useState<string | null>(null);
  const [score, setScore] = useState<ConditionScore | undefined>(undefined);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (visible) {
      setKind(null);
      setScore(undefined);
      setNote("");
    }
  }, [visible]);

  if (!visible) return null;

  const selectedFact = skin.conditionKinds.find((k) => k.key === kind);

  const submit = async () => {
    if (!kind || !score) return;
    try {
      await reportCondition.mutateAsync({ placeId, kind, score, note: note.trim() || null });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onClose();
    } catch {
      Alert.alert("Couldn't save", "Please try again.");
    }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.sheetBackdrop} onPress={onClose} />
      <View style={styles.sheet}>
        <Text style={type.heading}>Report condition</Text>
        <View style={[styles.chipRow, { marginTop: spacing.sm }]}>
          {skin.conditionKinds.map((k) => (
            <Pressable
              key={k.key}
              style={[styles.chip, kind === k.key && styles.chipActive]}
              onPress={() => setKind(kind === k.key ? null : k.key)}
            >
              <Text style={[type.label, { color: kind === k.key ? "#FFF" : colors.textPrimary }]}>{k.label}</Text>
            </Pressable>
          ))}
        </View>
        {selectedFact && (
          <View style={{ marginTop: spacing.sm }}>
            <ScoreRow label={selectedFact.label} value={score} onChange={setScore} />
          </View>
        )}
        <TextInput
          style={[styles.noteInput, { marginTop: spacing.sm }]}
          placeholder="Add a note (optional)"
          placeholderTextColor={colors.textSecondary}
          value={note}
          onChangeText={(v) => setNote(v.slice(0, 200))}
          maxLength={200}
          multiline
        />
        <Text style={[type.caption, { marginTop: spacing.sm }]}>
          Your report is anonymous — only the number of reports is shown publicly.
        </Text>
        <Pressable
          style={[styles.button, (!kind || !score || reportCondition.isPending) && { opacity: 0.6 }]}
          disabled={!kind || !score || reportCondition.isPending}
          onPress={submit}
        >
          <Text style={styles.buttonText}>{reportCondition.isPending ? "Saving…" : "Submit"}</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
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
    flex: 1,
    flexDirection: "row",
    gap: spacing.xs,
    height: 48,
    borderRadius: radii.control,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: colors.primary,
    backgroundColor: colors.surface,
  },
  statusActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  statusActiveWant: { backgroundColor: colors.accentFill, borderColor: colors.accent },
  statusText: { fontSize: 15, fontWeight: "600", color: colors.primary },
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
    paddingVertical: spacing.sm,
    borderRadius: radii.control,
    backgroundColor: colors.background,
  },
  quickActionText: { fontSize: 12, fontWeight: "500", color: colors.textPrimary },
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
  estTag: { fontSize: 10, letterSpacing: 0.6, color: colors.textSecondary, textTransform: "uppercase", marginLeft: 6 },
  ratingRow: { flexDirection: "row", gap: 4, marginVertical: spacing.sm },
  noteInput: {
    marginTop: spacing.sm,
    minHeight: 60,
    borderWidth: 1,
    borderColor: "#DADAD6",
    borderRadius: radii.control,
    padding: spacing.sm,
    color: colors.textPrimary,
    backgroundColor: colors.background,
  },
  card: { backgroundColor: colors.surface, borderRadius: radii.card, padding: spacing.md, marginTop: spacing.md },
  addToList: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    marginTop: spacing.sm,
    alignSelf: "flex-start",
    paddingVertical: spacing.xs,
  },
  addToListText: { fontSize: 14, fontWeight: "600", color: colors.primary },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  similarRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#E7E7E3",
    marginTop: spacing.xs,
  },
  factRow: { flexDirection: "row", alignItems: "center", paddingVertical: spacing.xs },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: spacing.sm,
  },
  chip: {
    borderWidth: 1,
    borderColor: colors.hairline,
    borderRadius: radii.chip,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  instrumentRow: {
    flexDirection: "row",
    paddingVertical: spacing.xs,
    marginBottom: spacing.xs,
  },
  instrument: { flex: 1, alignItems: "center", gap: 3 },
  instrumentDivider: { borderRightWidth: 1, borderRightColor: colors.hairline },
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
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  sheetBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)" },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    padding: spacing.lg,
    paddingBottom: spacing.xl,
  },
});
