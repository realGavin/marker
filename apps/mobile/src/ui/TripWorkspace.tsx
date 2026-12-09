import React, { useEffect, useRef, useState } from "react";
import {
  Alert,
  Linking,
  Modal,
  Platform,
  ScrollView,
  Pressable,
  Share,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Text, TextInput } from "./Typography";
import { Image } from "expo-image";
import { Stack, useIsFocused, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import DateTimePicker from "@react-native-community/datetimepicker";
import { skin } from "../skin";
import { useAuth } from "../providers/auth";
import {
  fetchPlaceBySlug,
  friendErrorMessage,
  TripSaveConflict,
  useDeleteTrip,
  useInviteFriendToTrip,
  useLeaveTrip,
  useMyLogs,
  usePublishedTrips,
  usePublishTrip,
  useRotateInviteCode,
  useSaveTripCourses,
  useUnpublishTrip,
  useUpdateTrip,
  useTripSettings,
  type Friend,
  type TripItinerary,
  type TripPlan,
} from "../lib/data";
import { MAX_TRIP_DAYS, MAX_DAY_STOPS, moveTripStop } from "../lib/trip-edits";
import { dayDate, localDateString } from "../lib/dates";
import { searchPins } from "../lib/pins";
import { haversineKm } from "../lib/decide";
import { editorialArtwork, isBandonTrip } from "./EditorialArtwork";
import { FriendPickerSheet } from "./FriendPickerSheet";
import { TripCourses, compareOrder, showTripMenu } from "./TripCourses";
import { TripMap, tripPins } from "./TripMap";
import { pebbleCoastCover, TripPhoto, tripCoverSource } from "./TripPhoto";
import { TripConversation } from "./TripConversation";
import { colors, radii, spacing, tripColors, type } from "./theme";

const COVER_HEIGHT = 184;
const SONORAN_COVER_KEY = "sonoran-desert-illustration";
const BANDON_COVER_KEY = "bandon-coast-illustration";
const SCOTTSDALE_COVER_RADIUS_KM = 65;

const COMMUNITY_TERMS_KEY = "marker.communityTermsAcceptedAt";
/** Shown once before a user's first publish; agreement is then persisted. */
async function ensureCommunityTermsAccepted(): Promise<boolean> {
  const accepted = await AsyncStorage.getItem(COMMUNITY_TERMS_KEY);
  if (accepted) return true;
  return new Promise((resolve) => {
    Alert.alert(
      "Community guidelines",
      "Publishing shares a trip with everyone. Keep it useful and respectful — no objectionable content. Reports are reviewed within 24 hours, and accounts that abuse the community are removed.",
      [
        { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
        {
          text: "I agree",
          onPress: async () => {
            await AsyncStorage.setItem(
              COMMUNITY_TERMS_KEY,
              new Date().toISOString(),
            );
            resolve(true);
          },
        },
      ],
    );
  });
}

/** Day-by-day plain-text version of a plan for the native share sheet. */
function shareTrip(itinerary: TripItinerary, title?: string) {
  const lines: string[] = [];
  lines.push(title ? `${title} — ${skin.vocab.appName}` : skin.vocab.appName);
  if (itinerary.summary) lines.push(itinerary.summary);
  for (const d of itinerary.days) {
    lines.push("", `Day ${d.day}`);
    for (const p of d.places) {
      const where = [p.city, p.region].filter(Boolean).join(", ");
      lines.push(`• ${p.name}${where ? ` (${where})` : ""}`);
    }
    if (d.note) lines.push(d.note);
  }
  Share.share({ message: lines.join("\n") }).catch(() => {});
}

/** A saved trip: viewable, editable, and shareable with friends by code or by picking one. */
export function TripWorkspace({
  plan,
  remaining,
  startEditing,
}: {
  plan: TripPlan;
  remaining?: number;
  startEditing: boolean;
}) {
  const router = useRouter();
  const focused = useIsFocused();
  const headerHeight = useHeaderHeight();
  const { top } = useSafeAreaInsets();
  const scrollView = useRef<ScrollView>(null);
  const { session } = useAuth();
  const deleteTrip = useDeleteTrip();
  const publishTrip = usePublishTrip();
  const unpublishTrip = useUnpublishTrip();
  const inviteFriendToTrip = useInviteFriendToTrip();
  const rotateCode = useRotateInviteCode();
  const leaveTrip = useLeaveTrip();
  const { data: publishedTrips } = usePublishedTrips();
  const [editing, setEditing] = useState(startEditing);
  const [scrolledPastCover, setScrolledPastCover] = useState(false);
  const [missingCovers, setMissingCovers] = useState<string[]>([]);
  const [mapOpen, setMapOpen] = useState(false);
  const [mapSelection, setMapSelection] = useState<string>();
  const [nearbyFrom, setNearbyFrom] = useState<string>();
  const afterMapDismiss = useRef<() => void>(undefined);
  const { height: screenHeight } = useWindowDimensions();
  const [refining, setRefining] = useState(false);
  const settings = useTripSettings();
  const [friendPickerOpen, setFriendPickerOpen] = useState(false);
  const [invitingFriendId, setInvitingFriendId] = useState<string | null>(null);
  const [invitedFriendIds, setInvitedFriendIds] = useState<Set<string>>(
    new Set(),
  );
  const renameTrip = useUpdateTrip();
  const isOwner = plan.user_id === session?.user.id;
  const title = plan.title ?? plan.request?.region ?? "";
  // From the trip row itself, not the top-50 feed (a published trip outside
  // the feed used to show "Publish" and could never be unpublished).
  const isPublished =
    plan.published_at != null ||
    (publishedTrips ?? []).some((t) => t.id === plan.id);

  // The conversation can replace this trip's itinerary in place, ahead of
  // the ["trips"] query refetching. `appliedJson` keeps a server refresh
  // from clobbering a change made moments ago via this exact card, without
  // latching forever the way a plain "dirty" boolean would: a refetch that
  // just confirms our own edit is a no-op, but a genuinely different server
  // value (a refine from another device or trip member) still gets through
  // and re-syncs.
  const [itinerary, setItinerary] = useState(plan.itinerary);
  const appliedJson = useRef(JSON.stringify(plan.itinerary));
  useEffect(() => {
    const incoming = JSON.stringify(plan.itinerary);
    if (incoming === appliedJson.current) return;
    appliedJson.current = incoming;
    setItinerary(plan.itinerary);
  }, [plan.itinerary]);
  const applyItinerary = (next: TripItinerary) => {
    appliedJson.current = JSON.stringify(next);
    setItinerary(next);
  };

  const inviteFriend = async (friend: Friend) => {
    setInvitingFriendId(friend.friend_id);
    try {
      await inviteFriendToTrip.mutateAsync({
        tripId: plan.id,
        friendId: friend.friend_id,
      });
      setInvitedFriendIds((prev) => new Set(prev).add(friend.friend_id));
    } catch (e) {
      Alert.alert("Couldn't invite", friendErrorMessage((e as Error).message));
    } finally {
      setInvitingFriendId(null);
    }
  };

  const publish = async () => {
    const ok = await ensureCommunityTermsAccepted();
    if (!ok) return;
    Alert.prompt(
      "Publish this trip",
      "Give it a title",
      (t) => {
        const publishTitle = t?.trim() || title;
        Alert.prompt(
          "One-line summary",
          "What makes this trip worth trying?",
          async (s) => {
            try {
              await publishTrip.mutateAsync({
                tripId: plan.id,
                title: publishTitle,
                summary: s?.trim() ?? "",
              });
            } catch (e) {
              const code = (e as Error).message;
              if (code === "invalid_title") {
                Alert.alert("Couldn't publish", "Give the trip a title first.");
              } else {
                Alert.alert("Couldn't publish", "Please try again.");
              }
            }
          },
          "plain-text",
        );
      },
      "plain-text",
      title,
    );
  };

  const invite = () => {
    Alert.alert(
      "Invite friends to this trip",
      `Code: ${plan.invite_code}\n\nAnyone with the code can view and edit this trip.`,
      [
        // The code share stays exactly as it was, for people who aren't
        // friends yet. Picking a friend is an additional door next to it.
        ...(isOwner
          ? [
              {
                text: "Invite a friend",
                onPress: () => setFriendPickerOpen(true),
              },
            ]
          : []),
        ...(isOwner
          ? [
              {
                text: "Reset code",
                style: "destructive" as const,
                onPress: () =>
                  rotateCode.mutate(plan.id, {
                    onSuccess: (fresh) =>
                      Alert.alert(
                        "New code",
                        `${fresh}\n\nThe old code no longer works. People already on the trip stay on it.`,
                      ),
                    onError: () =>
                      Alert.alert(
                        "Couldn't reset the code",
                        "Please try again.",
                      ),
                  }),
              },
            ]
          : []),
        {
          text: "Share code",
          onPress: () =>
            Share.share({
              message: `Help me plan "${title}" in ${skin.vocab.appName}: open the app, go to Trips → Join a trip, and enter code ${plan.invite_code}.`,
            }).catch(() => {}),
        },
        { text: "Done", style: "cancel" as const },
      ],
    );
  };

  const { data: logs } = useMyLogs();
  const saveCourses = useSaveTripCourses();

  const stopIds = new Set(
    itinerary.days.flatMap((day) => day.places.map((place) => place.id)),
  );
  const loggedIds = new Set((logs ?? []).map((log) => log.place_id));
  const unlogged = [...stopIds].filter((id) => !loggedIds.has(id));

  const saveAll = async () => {
    try {
      await saveCourses.mutateAsync(unlogged);
      Alert.alert("Courses saved", "Your collection is up to date.");
    } catch {
      Alert.alert("Couldn't save courses", "Try again when connected.");
    }
  };

  const stopCount = itinerary.days.reduce(
    (total, day) => total + day.places.length,
    0,
  );
  const stops = itinerary.days.flatMap((day) => day.places);
  const scheduledSlugs = stops.map((place) => place.slug);
  const mapSlugs = [...scheduledSlugs, ...(plan.shortlisted ?? [])];
  const mapCourses = [...new Set(mapSlugs)].flatMap(
    (slug) => tripPins.get(slug) ?? [],
  );
  const selectedCourse =
    mapCourses.find((course) => course.slug === mapSelection) ?? mapCourses[0];
  const scottsdale = tripPins.get("tpc-scottsdale-stadium-course-az");
  const sonoranCover = scottsdale && scheduledSlugs.length > 0 && !missingCovers.includes(SONORAN_COVER_KEY) &&
    scheduledSlugs.every((slug) => {
      const pin = tripPins.get(slug);
      return pin?.region === "AZ" &&
        haversineKm(pin.lat, pin.lng, scottsdale.lat, scottsdale.lng) <= SCOTTSDALE_COVER_RADIUS_KM;
    });
  const bandonCover = !missingCovers.includes(BANDON_COVER_KEY) && isBandonTrip(stops);
  const cover = sonoranCover ? SONORAN_COVER_KEY : bandonCover ? BANDON_COVER_KEY : [...new Set(scheduledSlugs)].find(
    (slug) => !missingCovers.includes(slug) && tripCoverSource(slug),
  );
  const showCover = !editing && !!cover;
  const overPhoto = showCover && !scrolledPastCover;

  const finishMapDismissal = () => {
    const action = afterMapDismiss.current;
    afterMapDismiss.current = undefined;
    action?.();
  };
  const dismissMap = (action?: () => void) => {
    afterMapDismiss.current = action;
    setMapOpen(false);
    if (Platform.OS !== "ios") requestAnimationFrame(finishMapDismissal);
  };

  const dates = (() => {
    if (!plan.start_date)
      return `Flexible dates · ${itinerary.days.length} ${itinerary.days.length === 1 ? "day" : "days"}`;
    const start = new Date(plan.start_date + "T12:00:00"),
      end = new Date(start);
    end.setDate(start.getDate() + Math.max(0, itinerary.days.length - 1));
    const format = (date: Date) =>
      date.toLocaleDateString([], { month: "short", day: "numeric" });
    return itinerary.days.length < 2
      ? format(start)
      : `${format(start)}–${start.getMonth() === end.getMonth() ? end.getDate() : format(end)}`;
  })();
  const mutationError = (e: Error) =>
    Alert.alert("Couldn’t update trip", e.message);
  const menu = () =>
    showTripMenu(title || "Golf trip", [
      {
        label: "Edit itinerary and dates",
        action: () => {
          scrollView.current?.scrollTo({ y: 0, animated: false });
          setScrolledPastCover(false);
          setEditing(true);
        },
      },
      { label: "Invite people", action: invite },
      ...(isOwner
        ? [{ label: "Ask the planner", action: () => setRefining(true) }]
        : []),
      ...(sonoranCover || bandonCover ? [{
        label: "Trip cover credit",
        action: () => Alert.alert("Trip cover", bandonCover ? "AI-rendered Bandon coast." : "Editorial illustration of the Sonoran Desert."),
      }] : []),
      ...(cover === pebbleCoastCover.slug
        ? [
            {
              label: "Trip cover credit",
              action: () =>
                Alert.alert(
                  "Trip cover",
                  `Pebble Beach coast by ${pebbleCoastCover.author}, CC BY 3.0. Resized and cropped for Marker.`,
                  [
                    { text: "Done", style: "cancel" },
                    {
                      text: "Source",
                      onPress: () =>
                        Linking.openURL(pebbleCoastCover.page).catch(() => {}),
                    },
                    {
                      text: "License",
                      onPress: () =>
                        Linking.openURL(pebbleCoastCover.license).catch(
                          () => {},
                        ),
                    },
                  ],
                ),
            },
          ]
        : []),
      {
        label: "Trip details",
        action: () =>
          Alert.alert(
            "Trip details",
            [
              isOwner ? "Your trip" : "Shared trip",
              typeof plan.request?.feeTargetUsd === "number"
                ? `Green-fee target: $${plan.request.feeTargetUsd} per golfer`
                : "Green-fee target unset",
              itinerary.summary,
              ...itinerary.days.flatMap((d) =>
                d.places.flatMap((p) => [
                  p.why ? `${p.name}: ${p.why}` : "",
                  p.nextHopKm != null
                    ? `${p.name} to next course: ${Math.round(p.nextHopKm)} km straight-line`
                    : "",
                ]),
              ),
            ]
              .filter(Boolean)
              .join("\n\n"),
          ),
      },
      ...(stopCount > 2
        ? [
            {
              label: "Compare itinerary order",
              action: () =>
                compareOrder(plan, (next) =>
                  renameTrip.mutate(
                    { original: plan, patch: { itinerary: next } },
                    { onError: mutationError },
                  ),
                ),
            },
          ]
        : []),
      ...(logs && unlogged.length
        ? [
            {
              label: `Save ${unlogged.length} to ${skin.vocab.wantTo.toLowerCase()}`,
              action: saveAll,
            },
          ]
        : []),
      ...(plan.completed !== undefined
        ? [
            {
              label: plan.completed ? "Reopen trip" : "Mark completed",
              action: () =>
                settings.mutate(
                  { plan, patch: { completed: !plan.completed } },
                  { onError: mutationError },
                ),
            },
          ]
        : []),
      ...(isOwner
        ? [
            {
              label: isPublished ? "Unpublish trip" : "Publish trip",
              action: () =>
                isPublished
                  ? unpublishTrip.mutate(plan.id, { onError: mutationError })
                  : publish(),
            },
          ]
        : []),
      {
        label: isOwner ? "Delete trip" : "Leave trip",
        destructive: true,
        action: () =>
          Alert.alert(
            isOwner ? "Delete trip?" : "Leave trip?",
            isOwner
              ? `“${title}” will be removed for everyone on it.`
              : `“${title}” will disappear from your trips.`,
            [
              { text: "Cancel", style: "cancel" },
              {
                text: isOwner ? "Delete" : "Leave",
                style: "destructive",
                onPress: () => {
                  const opts = {
                    onSuccess: () => router.dismissTo("/trips"),
                    onError: mutationError,
                  };
                  if (isOwner) deleteTrip.mutate(plan.id, opts);
                  else leaveTrip.mutate(plan.id, opts);
                },
              },
            ],
          ),
      },
    ]);
  return (
    <>
      {focused && <StatusBar style={overPhoto ? "light" : "dark"} />}
      <Stack.Screen
        options={{
          title: "",
          headerBackTitle: "Trips",
          headerBackButtonDisplayMode: showCover ? "minimal" : "default",
          headerTintColor: tripColors.text,
          headerRight: () =>
            editing ? null : (
              <View style={{ flexDirection: "row" }}>
                <Pressable
                  style={styles.headerIcon}
                  accessibilityRole="button"
                  accessibilityLabel="Share trip"
                  onPress={() => shareTrip(itinerary, title)}
                >
                  <Ionicons
                    name="share-outline"
                    size={22}
                    color={tripColors.text}
                  />
                </Pressable>
                <Pressable
                  style={styles.headerIcon}
                  accessibilityRole="button"
                  accessibilityLabel="Trip actions"
                  onPress={menu}
                >
                  <Ionicons
                    name="ellipsis-horizontal"
                    size={22}
                    color={tripColors.text}
                  />
                </Pressable>
              </View>
            ),
        }}
      />
      <ScrollView
        ref={scrollView}
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="never"
        style={styles.workspace}
        contentContainerStyle={[styles.workspaceContent, !showCover && { paddingTop: headerHeight }]}
        scrollEventThrottle={32}
        onScroll={
          showCover
            ? (event) =>
                setScrolledPastCover(
                  event.nativeEvent.contentOffset.y + top / 2 >= COVER_HEIGHT,
                )
            : undefined
        }
      >
        {showCover && (
          <Image
            key={cover}
            source={sonoranCover ? editorialArtwork.sonoran : bandonCover ? editorialArtwork.bandon : tripCoverSource(cover)}
            style={styles.cover}
            contentFit="cover"
            contentPosition={sonoranCover ? { left: "20%" } : { top: "44%" }}
            accessible={false}
            onError={() => setMissingCovers((current) => [...current, cover])}
          />
        )}
        <View style={styles.workspaceBody}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Rename trip, ${title || "Golf trip"}`}
            disabled={editing || renameTrip.isPending}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: spacing.sm,
              minHeight: 44,
            }}
            onPress={() =>
              Alert.prompt(
                "Rename trip",
                undefined,
                [
                  { text: "Cancel", style: "cancel" },
                  {
                    text: "Save",
                    onPress: (value?: string) => {
                      const name = value?.trim();
                      if (!name) return Alert.alert("Enter a trip name");
                      if (name === title) return;
                      renameTrip.mutate(
                        { original: plan, patch: { title: name } },
                        {
                          onError: (error) =>
                            Alert.alert("Couldn’t rename trip", error.message),
                        },
                      );
                    },
                  },
                ],
                "plain-text",
                title,
              )
            }
          >
            <Text style={styles.tripTitle}>{title || "Golf trip"}</Text>
            {!editing && (
              <Ionicons
                name="pencil-outline"
                size={17}
                color={tripColors.secondary}
              />
            )}
          </Pressable>
          <Text style={styles.tripMetadata}>
            {dates}
            {typeof plan.request?.golfers === "number"
              ? ` · ${plan.request.golfers} ${plan.request.golfers === 1 ? "golfer" : "golfers"}`
              : ""}
            {" · "}
            {stopCount} {stopCount === 1 ? "round" : "rounds"}
          </Text>
          {!editing && (
            <>
              {mapCourses.length > 0 && (
                <View style={styles.mapPreview}>
                  <TripMap
                    slugs={mapSlugs}
                    neutral
                    height={122}
                    onExpand={() => setMapOpen(true)}
                  />
                </View>
              )}
              <TripCourses
                plan={{ ...plan, itinerary }}
                nearbyFrom={nearbyFrom}
                clearNearby={() => setNearbyFrom(undefined)}
              />
            </>
          )}
          {editing && (
            <TripEditor plan={plan} onDone={() => setEditing(false)} />
          )}
        </View>
      </ScrollView>
      {selectedCourse && (
        <Modal
          visible={mapOpen}
          presentationStyle="pageSheet"
          animationType="slide"
          allowSwipeDismissal
          onRequestClose={() => dismissMap()}
          onDismiss={finishMapDismissal}
        >
          <ScrollView
            style={styles.mapSheet}
            contentContainerStyle={styles.mapSheetContent}
          >
            <View style={styles.mapSheetHeading}>
              <Text accessibilityRole="header" style={styles.mapTitle}>
                Trip map
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close trip map"
                style={styles.mapClose}
                onPress={() => dismissMap()}
              >
                <Ionicons name="close" size={22} color={tripColors.text} />
              </Pressable>
            </View>
            <View style={styles.mapPreview}>
              <TripMap
                slugs={mapSlugs}
                neutral
                height={Math.max(230, Math.min(550, screenHeight * 0.57))}
                selectedSlug={selectedCourse.slug}
                onSelect={setMapSelection}
              />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={selectedCourse.name}
              style={styles.mapCourse}
              onPress={() =>
                dismissMap(() =>
                  router.push({
                    pathname: "/place/[slug]",
                    params: { slug: selectedCourse.slug },
                  }),
                )
              }
            >
              <View style={styles.mapThumbnail}>
                <TripPhoto slug={selectedCourse.slug} height={50} />
              </View>
              <Text style={styles.mapCourseName}>{selectedCourse.name}</Text>
              <Ionicons
                name="chevron-forward"
                size={17}
                color={tripColors.secondary}
              />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Find nearby courses"
              style={styles.mapCourse}
              onPress={() =>
                dismissMap(() => setNearbyFrom(selectedCourse.slug))
              }
            >
              <Ionicons
                name="compass-outline"
                size={23}
                color={tripColors.text}
              />
              <Text style={styles.mapCourseName}>Find nearby courses</Text>
              <Ionicons
                name="chevron-forward"
                size={17}
                color={tripColors.secondary}
              />
            </Pressable>
          </ScrollView>
        </Modal>
      )}
      {isOwner && (
        <Modal
          visible={refining}
          animationType="slide"
          presentationStyle="pageSheet"
          onRequestClose={() => setRefining(false)}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            style={{ backgroundColor: tripColors.surface }}
            contentContainerStyle={{ padding: spacing.page }}
          >
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <Text style={[type.title, { flex: 1 }]}>Adjust itinerary</Text>
              <Pressable
                accessibilityLabel="Close planner"
                style={styles.headerIcon}
                onPress={() => setRefining(false)}
              >
                <Ionicons name="close" size={22} />
              </Pressable>
            </View>
            <TripConversation
              tripId={plan.id}
              itinerary={itinerary}
              initialRefinementsRemaining={remaining}
              initialRevisionCount={plan.revision_count ?? 0}
              onApply={applyItinerary}
            />
          </ScrollView>
        </Modal>
      )}
      {isOwner && (
        <FriendPickerSheet
          visible={friendPickerOpen}
          onClose={() => setFriendPickerOpen(false)}
          onPick={inviteFriend}
          busyId={invitingFriendId}
          doneIds={invitedFriendIds}
          title="Invite a friend to this trip"
        />
      )}
    </>
  );
}

/** In-place itinerary editor: title, start date, stops and days. */
function TripEditor({ plan, onDone }: { plan: TripPlan; onDone: () => void }) {
  const updateTrip = useUpdateTrip();
  const [title, setTitle] = useState(plan.title ?? plan.request?.region ?? "");
  const [startDate, setStartDate] = useState<string | null>(plan.start_date);
  const [dateOpen, setDateOpen] = useState(false);
  const [days, setDays] = useState<TripItinerary["days"]>(() =>
    JSON.parse(JSON.stringify(plan.itinerary.days)),
  );
  const [addingTo, setAddingTo] = useState<number | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [stopQuery, setStopQuery] = useState("");

  // Once the user edits anything, stop clobbering their changes with fresh
  // server data; re-seed only while the editor is still untouched.
  const original = useRef(plan);
  const dirty = useRef(false);
  const markDirty = () => {
    dirty.current = true;
  };
  useEffect(() => {
    if (dirty.current) return;
    original.current = plan;
    setTitle(plan.title ?? plan.request?.region ?? "");
    setStartDate(plan.start_date);
    setDays(JSON.parse(JSON.stringify(plan.itinerary.days)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan]);

  const renumber = (list: TripItinerary["days"]) =>
    list.map((d, i) => ({ ...d, day: i + 1 }));

  // Any change to which stops are where makes the planner's "N km apart" hops
  // and (when a stop is removed) its summary wrong, so save drops them.
  const stopsChanged = useRef(false);

  /** Up/down within a day; past either end it moves to the next/previous day. */
  const moveStop = (dayIdx: number, idx: number, dir: -1 | 1) => {
    const moved = moveTripStop(days, dayIdx, idx, dir);
    if (moved === days) {
      Alert.alert(
        "That day is full",
        "Move or remove a course from the destination day first.",
      );
      return;
    }
    markDirty();
    stopsChanged.current = true;
    setDays(moved);
  };

  const removeStop = (dayIdx: number, stopIndex: number) => {
    markDirty();
    stopsChanged.current = true;
    setDays((prev) =>
      prev.map((d, i) =>
        i === dayIdx
          ? { ...d, places: d.places.filter((_, j) => j !== stopIndex) }
          : d,
      ),
    );
  };

  const addStop = async (dayIdx: number, slug: string) => {
    try {
      if ((days[dayIdx]?.places.length ?? 0) >= MAX_DAY_STOPS) {
        Alert.alert(
          "That day is full",
          `A day can hold ${MAX_DAY_STOPS} stops. Add a day for more.`,
        );
        return;
      }
      if (lookingUp) return;
      markDirty();
      setLookingUp(true);
      const place = await fetchPlaceBySlug(slug);
      stopsChanged.current = true;
      setDays((prev) =>
        prev.map((d, i) =>
          i === dayIdx &&
          d.places.length < MAX_DAY_STOPS &&
          !d.places.some((p) => p.id === place.id)
            ? { ...d, places: [...d.places, place] }
            : d,
        ),
      );
      setStopQuery("");
      setAddingTo(null);
    } catch {
      Alert.alert("Couldn't add", "Please try again.");
    } finally {
      setLookingUp(false);
    }
  };

  const save = async () => {
    const before = new Set(
      original.current.itinerary.days.flatMap((d) => d.places.map((p) => p.id)),
    );
    const after = new Set(days.flatMap((d) => d.places.map((p) => p.id)));
    const removedAny = [...before].some((id) => !after.has(id));
    const outDays = stopsChanged.current
      ? days.map((d) => ({
          ...d,
          places: d.places.map(({ nextHopKm: _hop, ...rest }) => rest),
        }))
      : days;
    try {
      await updateTrip.mutateAsync({
        original: original.current,
        patch: {
          title: title.trim() || null,
          start_date: startDate,
          itinerary: {
            ...original.current.itinerary,
            // the planner's summary names its picks; it's wrong once one is gone
            summary: removedAny ? "" : original.current.itinerary.summary,
            days: renumber(outDays),
          },
        },
      });
      onDone();
    } catch (e) {
      if (e instanceof TripSaveConflict) {
        Alert.alert(
          "Trip changed",
          "Your edits are still here. To start from the latest trip, discard this draft.",
          [
            { text: "Keep editing", style: "cancel" },
            { text: "Discard draft", style: "destructive", onPress: onDone },
          ],
        );
      } else {
        Alert.alert("Couldn't save", (e as Error).message);
      }
    }
  };

  const results = stopQuery.length >= 2 ? searchPins(stopQuery, 5) : [];

  return (
    <View style={styles.resultCard}>
      <TextInput
        style={styles.input}
        value={title}
        onChangeText={(v) => {
          markDirty();
          setTitle(v);
        }}
        placeholder="Trip name"
        placeholderTextColor={colors.textSecondary}
      />
      <Pressable style={styles.dateRow} onPress={() => setDateOpen(!dateOpen)}>
        <Ionicons name="calendar-outline" size={17} color={colors.primary} />
        <Text style={[type.body, { flex: 1 }]}>
          {startDate ? `Starts ${dayDate(startDate, 1)}` : "Set a start date"}
        </Text>
        {startDate && (
          <Pressable
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Clear start date"
            onPress={() => {
              markDirty();
              setStartDate(null);
            }}
          >
            <Ionicons
              name="close-circle-outline"
              size={17}
              color={colors.textSecondary}
            />
          </Pressable>
        )}
      </Pressable>
      {dateOpen && (
        <DateTimePicker
          value={startDate ? new Date(startDate + "T12:00:00") : new Date()}
          mode="date"
          display="inline"
          onChange={(_e, d) => {
            if (d) {
              markDirty();
              setStartDate(localDateString(d));
            }
            setDateOpen(false);
          }}
        />
      )}

      {days.map((d, dayIdx) => (
        <View key={dayIdx} style={{ marginTop: spacing.md }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Text
              style={[
                type.caption,
                { fontWeight: "700", color: colors.primary, flex: 1 },
              ]}
            >
              DAY {dayIdx + 1}
              {dayDate(startDate, dayIdx + 1)
                ? ` · ${dayDate(startDate, dayIdx + 1)}`
                : ""}
            </Text>
            {days.length > 1 && (
              <Pressable
                hitSlop={8}
                disabled={lookingUp}
                accessibilityRole="button"
                accessibilityLabel={`Remove day ${dayIdx + 1}`}
                onPress={() => {
                  setAddingTo(null);
                  markDirty();
                  stopsChanged.current = true;
                  setDays((prev) =>
                    renumber(prev.filter((_x, i) => i !== dayIdx)),
                  );
                }}
              >
                <Ionicons
                  name="trash-outline"
                  size={15}
                  color={colors.textSecondary}
                />
              </Pressable>
            )}
          </View>
          {d.places.map((p, idx) => (
            <View key={`${p.id}-${idx}`} style={styles.placeRow}>
              <Ionicons name="flag" size={14} color={colors.accent} />
              <View style={{ flex: 1 }}>
                <Text style={type.body} numberOfLines={1}>
                  {p.name}
                </Text>
                <Text style={type.caption}>
                  {[p.city, p.region].filter(Boolean).join(", ")}
                </Text>
              </View>
              <Pressable
                hitSlop={6}
                disabled={dayIdx === 0 && idx === 0}
                onPress={() => moveStop(dayIdx, idx, -1)}
                accessibilityLabel={`Move ${p.name} earlier`}
              >
                <Ionicons
                  name="chevron-up"
                  size={18}
                  color={
                    dayIdx === 0 && idx === 0 ? colors.hairline : colors.primary
                  }
                />
              </Pressable>
              <Pressable
                hitSlop={6}
                disabled={
                  dayIdx === days.length - 1 && idx === d.places.length - 1
                }
                onPress={() => moveStop(dayIdx, idx, 1)}
                accessibilityLabel={`Move ${p.name} later`}
              >
                <Ionicons
                  name="chevron-down"
                  size={18}
                  color={
                    dayIdx === days.length - 1 && idx === d.places.length - 1
                      ? colors.hairline
                      : colors.primary
                  }
                />
              </Pressable>
              <Pressable
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${p.name} from day ${dayIdx + 1}`}
                onPress={() => removeStop(dayIdx, idx)}
              >
                <Ionicons
                  name="close-circle-outline"
                  size={18}
                  color={colors.textSecondary}
                />
              </Pressable>
            </View>
          ))}
          {addingTo === dayIdx ? (
            <View>
              <TextInput
                style={[styles.input, { marginTop: spacing.xs }]}
                value={stopQuery}
                onChangeText={setStopQuery}
                placeholder={`Search ${skin.vocab.places}…`}
                placeholderTextColor={colors.textSecondary}
                autoFocus
              />
              {lookingUp && <Text style={type.caption}>Adding course…</Text>}
              {results.map((r) => (
                <Pressable
                  key={r.slug}
                  style={styles.placeRow}
                  disabled={lookingUp}
                  onPress={() => addStop(dayIdx, r.slug)}
                >
                  <Ionicons name="add" size={15} color={colors.primary} />
                  <View style={{ flex: 1 }}>
                    <Text style={type.body} numberOfLines={1}>
                      {r.name}
                    </Text>
                    <Text style={type.caption}>
                      {[r.city, r.region].filter(Boolean).join(", ")}
                    </Text>
                  </View>
                </Pressable>
              ))}
            </View>
          ) : (
            <Pressable
              style={styles.addStop}
              disabled={lookingUp || d.places.length >= MAX_DAY_STOPS}
              onPress={() => {
                setAddingTo(dayIdx);
                setStopQuery("");
              }}
            >
              <Ionicons name="add" size={15} color={colors.primary} />
              <Text style={styles.tripActionText}>
                {d.places.length >= MAX_DAY_STOPS
                  ? "Day is full"
                  : "Add a stop"}
              </Text>
            </Pressable>
          )}
        </View>
      ))}

      <Pressable
        style={styles.addStop}
        disabled={days.length >= MAX_TRIP_DAYS}
        onPress={() => {
          markDirty();
          setDays((prev) =>
            prev.length >= MAX_TRIP_DAYS
              ? prev
              : renumber([
                  ...prev,
                  { day: prev.length + 1, note: "", places: [] },
                ]),
          );
        }}
      >
        <Ionicons name="add-circle-outline" size={16} color={colors.primary} />
        <Text style={styles.tripActionText}>
          {days.length >= MAX_TRIP_DAYS ? "14-day limit reached" : "Add a day"}
        </Text>
      </Pressable>

      <View
        style={{ flexDirection: "row", gap: spacing.sm, marginTop: spacing.md }}
      >
        <Pressable
          style={[styles.generate, { flex: 1, height: 44 }]}
          onPress={save}
          disabled={lookingUp || updateTrip.isPending}
        >
          <Text style={styles.generateText}>
            {updateTrip.isPending ? "Saving…" : "Save trip"}
          </Text>
        </Pressable>
        <Pressable style={styles.cancelButton} onPress={onDone}>
          <Text style={[styles.tripActionText, { fontSize: 15 }]}>Cancel</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  workspace: { flex: 1, backgroundColor: tripColors.background },
  workspaceContent: { paddingBottom: spacing.xl * 2 },
  workspaceBody: { paddingHorizontal: spacing.page, paddingTop: 12 },
  cover: { width: "100%", height: COVER_HEIGHT, backgroundColor: "#37434A" },
  tripTitle: {
    ...type.editorialTitle,
    fontSize: 32,
    flexShrink: 1,
  },
  tripMetadata: {
    color: tripColors.secondary,
    fontSize: 15,
    marginTop: 2,
    marginBottom: 14,
  },
  mapPreview: { borderRadius: 16, overflow: "hidden" },
  mapSheet: { flex: 1, backgroundColor: tripColors.surface },
  mapSheetContent: { padding: spacing.page, paddingBottom: spacing.xl },
  mapSheetHeading: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 12,
  },
  mapTitle: {
    flex: 1,
    fontSize: 28,
    fontWeight: "700",
    letterSpacing: -0.6,
    color: tripColors.text,
  },
  mapClose: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: tripColors.background,
  },
  mapCourse: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: tripColors.divider,
  },
  mapThumbnail: { width: 78 },
  mapCourseName: {
    flex: 1,
    fontSize: 16,
    fontWeight: "600",
    color: tripColors.text,
  },
  headerIcon: {
    width: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  input: {
    borderWidth: 1,
    borderColor: "#DADAD6",
    borderRadius: radii.control,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    backgroundColor: tripColors.surface,
    color: tripColors.text,
    fontSize: 15,
  },
  generate: {
    height: 50,
    borderRadius: radii.card,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primary,
  },
  generateText: { color: "#FFF", fontSize: 16, fontWeight: "700" },
  resultCard: {
    backgroundColor: tripColors.surface,
    borderRadius: radii.card,
    padding: spacing.md,
    marginTop: spacing.md,
  },
  saveAll: {
    flexDirection: "row",
    gap: spacing.xs,
    height: 42,
    borderRadius: radii.control,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.accentFill,
    marginTop: spacing.md,
  },
  saveAllText: { color: colors.primary, fontSize: 14, fontWeight: "700" },
  tripCover: {
    backgroundColor: colors.primary,
    borderRadius: radii.card,
    overflow: "hidden",
  },
  dayCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  placeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#E7E7E3",
  },
  tripActions: {
    flexDirection: "row",
    gap: spacing.md,
    flexWrap: "wrap",
    marginVertical: spacing.xs,
    alignItems: "center",
    justifyContent: "space-between",
  },
  tripAction: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  tripActionText: { fontSize: 13, fontWeight: "700", color: colors.primary },
  dateRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    marginTop: spacing.xs,
  },
  addStop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingVertical: spacing.sm,
  },
  cancelButton: {
    paddingHorizontal: spacing.md,
    borderRadius: radii.card,
    borderWidth: 1.5,
    borderColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surface,
  },
});
