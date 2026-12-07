import React, { useEffect, useRef, useState } from "react";
import {
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../../ui/Typography";
import {
  useIsFocused,
  useLocalSearchParams,
  useRouter,
} from "expo-router";
import { Image as PhotoImage } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Haptics from "expo-haptics";
import type { TripTemplate } from "@marker/core";
import { skin } from "../../skin";
import { colors, radii, spacing, tripColors, type } from "../../ui/theme";
import { localDateString, tripDateRange } from "../../lib/dates";
import { useAuth, useRequireSignIn } from "../../providers/auth";
import { SignInPrompt } from "../../ui/SignInPrompt";
import { editorialArtwork } from "../../ui/EditorialArtwork";
import { EditorialTripPhoto, editorialTripCovers, tripCoverImageNotes } from "../../ui/EditorialTripPhoto";
import { PhotoCredits } from "../../ui/PhotoCredits";
import {
  useAdoptTrip,
  useBlockUser,
  useCreateTrip,
  useJoinTrip,
  useJoinVisitTime,
  useMyLogs,
  usePublishedTrips,
  useReportContent,
  useTemplatePlaces,
  useTripPlans,
  useUnvoteTrip,
  useVisitTimes,
  useVoteTrip,
  visitErrorMessage,
  type PublishedTrip,
  type TripPlan,
} from "../../lib/data";
import { PostVisitSheet } from "../../ui/PostVisitSheet";
import { showTripMenu } from "../../ui/TripCourses";
import { CourseThumbnail, TripPhoto } from "../../ui/TripPhoto";
import { tripPins } from "../../ui/TripMap";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { EditorialGlass, EditorialHeader, EditorialHero, EditorialStatusBar, editorCharcoal, useEditorialScrollChrome, useTabContentPadding } from "../../ui/EditorialChrome";

import { TripShortlistSheet } from "../../ui/TripShortlistSheet";
import { VisitTimeRow } from "../../ui/VisitTimeRow";

const POST_VISIT_PROMPTED_KEY = "marker.postVisitPrompted";

/** Visit-time ids the user has already been prompted about (once-only, see persistPromptedIds). */
async function getPromptedVisitIds(): Promise<Set<string>> {
  try {
    const raw = await AsyncStorage.getItem(POST_VISIT_PROMPTED_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

// Serializes writes to POST_VISIT_PROMPTED_KEY behind a single in-flight
// promise chain, so two dismissals in quick succession can never race and
// clobber each other. Each write always carries the full set already
// merged in local component state (see dismissPrompt) rather than doing a
// read-modify-write against storage, which is what let one of two rapid
// dismissals get lost before.
let promptedWriteChain: Promise<void> = Promise.resolve();
function persistPromptedIds(ids: Set<string>): Promise<void> {
  promptedWriteChain = promptedWriteChain
    .catch(() => {})
    .then(() =>
      AsyncStorage.setItem(
        POST_VISIT_PROMPTED_KEY,
        JSON.stringify(Array.from(ids)),
      ),
    )
    .catch(() => {
      /* best-effort; worst case is one re-prompt, not a crash */
    });
  return promptedWriteChain;
}

/** A scheduled visit time is "done" once it's 2–48h in the past — long enough that
 * it likely happened, not so long that the prompt feels stale. */
const PAST_PROMPT_MIN_AGE_MS = 2 * 3600_000;
const PAST_PROMPT_MAX_AGE_MS = 48 * 3600_000;

export default function TripsScreen() {
  const router = useRouter();
  const { session, loading: authLoading } = useAuth();
  const requireSignIn = useRequireSignIn();
  const scrollRef = useRef<ScrollView>(null);
  const bottomPadding = useTabContentPadding();
  const { top } = useSafeAreaInsets();
  const { onCanvas, onHeroLayout, onScroll } = useEditorialScrollChrome();
  const focused = useIsFocused();
  const { template, ideas } = useLocalSearchParams<{
    template?: string;
    ideas?: string;
  }>();
  const target = template || (ideas ? "ideas" : null);
  const { data: savedPlans, isPending, isError, refetch } = useTripPlans();
  const ideaLayoutReady = !authLoading && (!session || !isPending);
  const positions = useRef<Record<string, number>>({});
  const [focusTemplate, setFocusTemplate] = useState<{ slug: string }>();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [shortlistOpen, setShortlistOpen] = useState(false);
  const scrollToIdea = (key: string) => {
    const y = positions.current[key];
    if (!ideaLayoutReady || y === undefined || !scrollRef.current) return;
    setFocusTemplate(template ? { slug: template } : undefined);
    scrollRef.current.scrollTo({
      y: Math.max(0, y - top - spacing.sm),
      animated: true,
    });
    router.setParams({ template: undefined, ideas: undefined });
  };
  useEffect(() => {
    if (!focused || !target || !ideaLayoutReady) return;
    const frame = requestAnimationFrame(() => scrollToIdea(target));
    return () => cancelAnimationFrame(frame);
  }, [focused, target, ideaLayoutReady]);
  const joinTrip = useJoinTrip();
  const { data: visitTimes } = useVisitTimes();
  const joinVisitTime = useJoinVisitTime();
  const upcoming = (visitTimes ?? []).filter(
    (v) => new Date(v.at).getTime() > Date.now(),
  );

  // Gentle "how did it go?" rail: visit times that already happened, whose
  // place has no rating yet, and that haven't been prompted (or dismissed)
  // before. `promptedIds` starts null until AsyncStorage resolves, and
  // `myLogs` starts undefined until its own fetch resolves — gating on both
  // keeps the rail hidden rather than flashing a row (for a place the user
  // already rated) and then disappearing once myLogs catches up.
  const { data: myLogs } = useMyLogs();
  // Mirrors `promptedIds` state but updated synchronously (not batched), so
  // two dismissals fired back-to-back both see the other's addition instead
  // of racing off the same stale snapshot.
  const promptedIdsRef = useRef<Set<string> | null>(null);
  const [promptedIds, setPromptedIds] = useState<Set<string> | null>(null);
  useEffect(() => {
    getPromptedVisitIds().then((ids) => {
      promptedIdsRef.current = ids;
      setPromptedIds(ids);
    });
  }, []);
  const [postVisitTarget, setPostVisitTarget] = useState<{
    id: string;
    placeId: string;
    courseName: string;
  } | null>(null);

  // Once both the prompted-ids set and visit times are loaded, drop any
  // prompted id whose visit has aged out of the prompt window — it can
  // never surface the rail again anyway, so there's no reason to keep it
  // (and the on-disk list) growing forever.
  useEffect(() => {
    if (!visitTimes || !promptedIdsRef.current) return;
    const byId = new Map(visitTimes.map((v) => [v.id, v]));
    let changed = false;
    const pruned = new Set<string>();
    for (const id of promptedIdsRef.current) {
      const v = byId.get(id);
      const age = v ? Date.now() - new Date(v.at).getTime() : null;
      if (age != null && age > PAST_PROMPT_MAX_AGE_MS) {
        changed = true;
        continue;
      }
      pruned.add(id);
    }
    if (changed) {
      promptedIdsRef.current = pruned;
      setPromptedIds(pruned);
      persistPromptedIds(pruned).catch(() => {});
    }
    // Re-runs once promptedIds first hydrates from storage (it and
    // visitTimes load independently/async, so whichever resolves second is
    // what actually lets this prune) and, harmlessly, after any dismissal —
    // `changed` is false on those re-checks, so it's a no-op past the first.
  }, [visitTimes, promptedIds]);

  const ratedPlaceIds = new Set(
    (myLogs ?? []).filter((l) => l.rating != null).map((l) => l.place_id),
  );
  const pastPrompts =
    promptedIds && myLogs !== undefined
      ? (visitTimes ?? []).filter((v) => {
          // Only the visit's owner actually went — someone who merely joined a
          // friend's visit and never showed up shouldn't be nudged into rating
          // a place they didn't play, which would write a real number into
          // its public average.
          if (!v.is_owner) return false;
          const age = Date.now() - new Date(v.at).getTime();
          if (age < PAST_PROMPT_MIN_AGE_MS || age > PAST_PROMPT_MAX_AGE_MS)
            return false;
          if (ratedPlaceIds.has(v.place_id)) return false;
          if (promptedIds.has(v.id)) return false;
          return true;
        })
      : [];

  const dismissPrompt = (id: string) => {
    const next = new Set(promptedIdsRef.current ?? promptedIds ?? []);
    next.add(id);
    promptedIdsRef.current = next;
    setPromptedIds(next);
    persistPromptedIds(next).catch(() => {});
  };

  const closePostVisit = () => {
    if (postVisitTarget) dismissPrompt(postVisitTarget.id);
    setPostVisitTarget(null);
  };

  const upcomingTrips: TripPlan[] = [];
  const drafts: TripPlan[] = [];
  const history: TripPlan[] = [];
  const today = localDateString(new Date());
  for (const plan of savedPlans ?? []) {
    if (plan.completed) history.push(plan);
    else if (
      !plan.start_date ||
      !plan.itinerary.days.some((day) => day.places.length)
    )
      drafts.push(plan);
    else {
      const end = new Date(plan.start_date + "T12:00:00");
      end.setDate(end.getDate() + Math.max(0, plan.itinerary.days.length - 1));
      (localDateString(end) >= today ? upcomingTrips : history).push(plan);
    }
  }
  upcomingTrips.sort((a, b) =>
    (a.start_date ?? "").localeCompare(b.start_date ?? ""),
  );
  history.sort((a, b) =>
    (b.start_date ?? b.created_at).localeCompare(a.start_date ?? a.created_at),
  );
  const joinTripByCode = () => {
    if (!requireSignIn("Sign in to join a friend’s trip.")) return;
    Alert.prompt(
      "Join a trip",
      "Enter the invite code your friend shared",
      async (code) => {
        if (!code?.trim()) return;
        try {
          const known = savedPlans?.find(
            (trip) => trip.invite_code === code.trim().toUpperCase(),
          );
          const id = known?.id ?? (await joinTrip.mutateAsync(code.trim()));
          Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success,
          ).catch(() => {});
          router.push({ pathname: "/trip/[id]", params: { id } });
        } catch (error) {
          const message = (error as Error).message;
          Alert.alert(
            "Couldn’t join",
            message.includes("too_many_attempts")
              ? "Too many tries. Wait a while and try again."
              : message.includes("invalid_code")
                ? "That code doesn’t match a trip. Check it with your friend."
                : "Check your connection and try again.",
          );
        }
      },
    );
  };
  const joinReminder = () => {
    if (!requireSignIn("Sign in to join a tee-time reminder.")) return;
    Alert.prompt(
      "Join a tee-time reminder",
      "Enter the invite code",
      async (code) => {
        if (!code?.trim()) return;
        try {
          await joinVisitTime.mutateAsync(code.trim());
          scrollRef.current?.scrollTo({ y: 0, animated: true });
          Alert.alert("You’re in", "The reminder is under upcoming tee times.");
        } catch (error) {
          Alert.alert(
            "Couldn’t join",
            visitErrorMessage((error as Error).message, "join"),
          );
        }
      },
    );
  };

  const placeIdea = (key: string, y: number) => {
    positions.current[key] = y;
    if (focused && target === key) scrollToIdea(key);
  };
  const tripSummary = (plan: TripPlan, showStatus = false) => {
    const stops = plan.itinerary.days.flatMap((day) => day.places);
    const title = plan.title || plan.request?.region || "Golf trip";
    const dateLabel = tripDateRange(
      plan.start_date,
      plan.itinerary.days.length,
      showStatus || plan.start_date?.slice(0, 4) !== today.slice(0, 4),
    );
    const meta = [
      dateLabel,
      stops.length
        ? `${stops.length} ${stops.length === 1 ? "round" : "rounds"}`
        : "",
      showStatus && plan.completed ? "Completed" : "",
      plan.user_id !== session?.user.id ? "Shared" : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return { title, meta, stops };
  };

  const openTrip = (plan: TripPlan) => {
    router.push({ pathname: "/trip/[id]", params: { id: plan.id } });
  };
  const tripRow = (plan: TripPlan, showStatus = false) => {
    const { stops, title, meta } = tripSummary(plan, showStatus);
    return (
      <Pressable
        key={plan.id}
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${meta}`}
        style={styles.savedRow}
        onPress={() => openTrip(plan)}
      >
        <View style={styles.thumbnail}>
          {stops[0] ? (
            <TripPhoto slug={stops[0].slug} height={60} cover placeholder />
          ) : (
            <Ionicons
              name="flag-outline"
              size={22}
              color={tripColors.secondary}
            />
          )}
        </View>
        <View style={styles.rowText}>
          <Text style={styles.rowTitle}>{title}</Text>
          <Text style={styles.meta}>{meta}</Text>
        </View>
        <Ionicons
          name="chevron-forward"
          size={17}
          color={tripColors.secondary}
        />
      </Pressable>
    );
  };
  const nextTrip = upcomingTrips[0];
  const featured = nextTrip ? tripSummary(nextTrip) : undefined;
  const showOptions = () => showTripMenu("Trips", [
    { label: "Join a trip", action: joinTripByCode },
    { label: "Join a tee-time reminder", action: joinReminder },
  ]);

  return (
    <SafeAreaView style={styles.page} edges={[]}>
      <ScrollView
        ref={scrollRef}
        style={styles.container}
        contentContainerStyle={[styles.content, { paddingBottom: bottomPadding }]}
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="never" onScroll={onScroll}
        scrollEventThrottle={32}
      >
        <EditorialHero
          onLayout={onHeroLayout}
          media={<PhotoImage source={editorialArtwork.memories} style={styles.heroPhoto} contentFit="cover"
            contentPosition={{ top: "34%" }} accessible={false} />}
          style={[styles.hero, { minHeight: top + (featured ? 305 : 184) }]}
        >
          <EditorialHeader title="Trips" actions={
            <Pressable accessibilityRole="button" accessibilityLabel="Trip options" style={styles.more} onPress={showOptions}>
              <Ionicons name="ellipsis-horizontal" size={20} color="#FFFFFF" />
            </Pressable>
          } />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Plan a trip"
            style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
            onPress={() => router.push("/plan-trip")}
          >
            <EditorialGlass radius={15} />
            <Ionicons name="add" size={22} color="#FFF" />
            <Text style={styles.generateText}>Plan a trip</Text>
          </Pressable>
          {nextTrip && featured && (
            <Pressable accessibilityRole="button"
              accessibilityLabel={`${featured.title}, ${featured.meta}`}
              style={styles.featuredTrip} onPress={() => openTrip(nextTrip)}>
              <Text style={styles.featuredTitle}>{featured.title}</Text>
              <Text style={styles.featuredMeta}>{featured.meta}</Text>
            </Pressable>
          )}
        </EditorialHero>

        <Pressable accessibilityRole="button" accessibilityLabel="Start from a shortlist" style={styles.shortlistEntry}
          onPress={() => {
            if (requireSignIn("Sign in to start a trip from your saved courses.")) setShortlistOpen(true);
          }}>
          <Ionicons name="bookmark-outline" size={20} color={tripColors.text} />
          <Text style={styles.shortlistText}>Start from a shortlist</Text>
          <Ionicons name="arrow-forward" size={20} color={tripColors.text} />
        </Pressable>

        {!!upcoming.length && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Upcoming tee times</Text>
            {upcoming.map((v) => (
              <VisitTimeRow
                key={v.id}
                visit={v}
                onPressPlace={() => router.push(`/place/${v.place_slug}`)}
              />
            ))}
          </View>
        )}
        {!!pastPrompts.length && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>How did it go?</Text>
            {pastPrompts.map((v) => (
              <View key={v.id} style={styles.placeRow}>
                <Pressable
                  style={styles.rowText}
                  onPress={() =>
                    setPostVisitTarget({ id: v.id, placeId: v.place_id, courseName: v.place_name })
                  }
                >
                  <Text style={styles.rowTitle}>{v.place_name}</Text>
                  <Text style={styles.meta}>
                    {new Date(v.at).toLocaleDateString()}
                  </Text>
                </Pressable>
                <Pressable
                  style={styles.more}
                  accessibilityLabel={`Dismiss reminder for ${v.place_name}`}
                  onPress={() => dismissPrompt(v.id)}
                >
                  <Ionicons
                    name="close"
                    size={18}
                    color={tripColors.secondary}
                  />
                </Pressable>
              </View>
            ))}
          </View>
        )}
        {!session ? (
          <SignInPrompt
            icon="flag-outline"
            title="Your trips"
            body="Sign in to save and revisit your golf trips."
          />
        ) : isError && !savedPlans ? (
          <Pressable
            accessibilityRole="button"
            style={styles.libraryRow}
            onPress={() => refetch()}
          >
            <Text style={styles.rowTitle}>Couldn’t load trips. Try again.</Text>
          </Pressable>
        ) : isPending ? (
          <Text style={styles.meta}>Loading trips…</Text>
        ) : !savedPlans?.length ? (
          <Text style={styles.meta}>
            Your trips will appear here when you create or join one.
          </Text>
        ) : null}
        {upcomingTrips.length > 1 && (
          <View style={styles.section}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>
              Upcoming
            </Text>
            {upcomingTrips.slice(1).map((plan) => tripRow(plan))}
          </View>
        )}
        {!!drafts.length && (
          <View style={styles.section}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>
              Drafts
            </Text>
            {drafts.map((plan) => tripRow(plan))}
          </View>
        )}
        {!!history.length && (
          <View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Trip history"
              accessibilityState={{ expanded: historyOpen }}
              style={styles.libraryRow}
              onPress={() => setHistoryOpen(!historyOpen)}
            >
              <Text style={styles.rowTitle}>Trip history</Text>
              <Ionicons
                name={historyOpen ? "chevron-down" : "chevron-forward"}
                size={17}
                color={tripColors.secondary}
              />
            </Pressable>
            {historyOpen && history.map((plan) => tripRow(plan, true))}
          </View>
        )}

        <View
          style={styles.section}
          onLayout={(event) => placeIdea("ideas", event.nativeEvent.layout.y)}
        >
          <Text accessibilityRole="header" style={styles.sectionTitle}>
            Trip ideas
          </Text>
        </View>
        {skin.tripTemplates.map((idea) => (
          <View
            key={idea.slug}
            onLayout={(event) =>
              placeIdea(idea.slug, event.nativeEvent.layout.y)
            }
          >
            <TemplateCard
              template={idea}
              focusRequest={focusTemplate?.slug === idea.slug ? focusTemplate : undefined}
              onTune={(region, days) =>
                router.push({
                  pathname: "/plan-trip",
                  params: { region, days: String(days) },
                })
              }
            />
          </View>
        ))}
        <PhotoCredits credits={[]} imageNotes={tripCoverImageNotes} />
        <CommunityTripsSection />
      </ScrollView>
      {session && shortlistOpen && (
        <TripShortlistSheet
          onClose={() => setShortlistOpen(false)}
          onOpenShortlists={() => {
            setShortlistOpen(false);
            router.push("/collection/lists");
          }}
          onDraftCreated={(id) => {
            setShortlistOpen(false);
            router.push({ pathname: "/trip/[id]", params: { id } });
          }}
        />
      )}
      <EditorialStatusBar onCanvas={onCanvas} />
      {postVisitTarget && (
        <PostVisitSheet
          placeId={postVisitTarget.placeId}
          courseName={postVisitTarget.courseName}
          logOnSave={!myLogs?.some((log) => log.place_id === postVisitTarget.placeId && log.status === "visited")}
          onClose={closePostVisit}
        />
      )}
    </SafeAreaView>
  );
}

/** Trips other users have published; renders nothing when the feed is empty. */
function CommunityTripsSection() {
  const { data: trips } = usePublishedTrips();
  if (!trips || trips.length === 0) return null;
  // already ordered server-side (editor_pick, then votes)
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>Community trips</Text>
      {trips.map((t) => (
        <CommunityTripCard key={t.id} trip={t} />
      ))}
    </View>
  );
}

function CommunityTripCard({ trip }: { trip: PublishedTrip }) {
  const router = useRouter();
  const { session } = useAuth();
  const voteTrip = useVoteTrip();
  const unvoteTrip = useUnvoteTrip();
  const adoptTrip = useAdoptTrip();
  const reportContent = useReportContent();
  const blockUser = useBlockUser();
  // Start from the server's record, so a second tap never removes a real
  // earlier vote; roll back if the server refuses (e.g. voting your own trip).
  const [voted, setVoted] = useState(!!trip.my_vote);
  useEffect(() => setVoted(!!trip.my_vote), [trip.my_vote]);
  const [adopted, setAdopted] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const toggleVote = () => {
    Haptics.selectionAsync().catch(() => {});
    const next = !voted;
    setVoted(next);
    const rollback = { onError: () => setVoted(!next) };
    if (next) voteTrip.mutate(trip.id, rollback);
    else unvoteTrip.mutate(trip.id, rollback);
  };

  const adopt = async () => {
    try {
      const id = await adoptTrip.mutateAsync(trip.id);
      setAdopted(true);
      router.push({ pathname: "/trip/[id]", params: { id } });
    } catch {
      Alert.alert("Couldn't add", "Please try again.");
    }
  };

  const report = () => {
    setMenuOpen(false);
    Alert.prompt(
      "Report this trip",
      "Briefly tell us what's wrong",
      async (reason) => {
        try {
          await reportContent.mutateAsync({
            targetType: "trip",
            targetId: trip.id,
            reason: reason?.trim() || "unspecified",
          });
          Alert.alert(
            "Reported",
            "Thanks — we review reports within 24 hours.",
          );
        } catch {
          Alert.alert("Couldn't report", "Please try again.");
        }
      },
      "plain-text",
    );
  };

  const block = () => {
    setMenuOpen(false);
    Alert.alert(
      `Block @${trip.author_handle ?? "this member"}?`,
      "You won't see their published trips anymore.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Block",
          style: "destructive",
          onPress: () => blockUser.mutate(trip.author_id),
        },
      ],
    );
  };

  return (
    <View style={styles.templateCard}>
      <View style={{ flexDirection: "row", alignItems: "flex-start" }}>
        <View style={{ flex: 1 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: spacing.xs,
            }}
          >
            <Text style={type.heading} numberOfLines={1}>
              {trip.title}
            </Text>
            {trip.editor_pick && (
              <View style={styles.editorPickPill}>
                <Text style={styles.editorPickText}>Editor's pick</Text>
              </View>
            )}
          </View>
          <Text style={type.caption}>@{trip.author_handle ?? "member"}</Text>
          <Text style={type.caption}>
            {trip.days} days · {trip.stops} stops
          </Text>
        </View>
        <Pressable hitSlop={8} onPress={() => setMenuOpen(!menuOpen)}>
          <Ionicons
            name="ellipsis-horizontal"
            size={18}
            color={colors.textSecondary}
          />
        </Pressable>
      </View>
      {menuOpen && (
        <View style={styles.tripActions}>
          <Pressable style={styles.tripAction} onPress={report}>
            <Ionicons
              name="flag-outline"
              size={15}
              color={colors.textSecondary}
            />
            <Text style={styles.tripActionText}>Report</Text>
          </Pressable>
          {trip.author_id !== session?.user.id && (
            <Pressable style={styles.tripAction} onPress={block}>
              <Ionicons
                name="person-remove-outline"
                size={15}
                color="#B4552D"
              />
              <Text style={[styles.tripActionText, { color: "#B4552D" }]}>
                Block author
              </Text>
            </Pressable>
          )}
        </View>
      )}
      {trip.summary ? (
        <Text style={[type.caption, { marginTop: spacing.xs }]}>
          {trip.summary}
        </Text>
      ) : null}
      <View
        style={{ flexDirection: "row", gap: spacing.sm, marginTop: spacing.sm }}
      >
        <Pressable
          style={[styles.voteButton, voted && styles.voteButtonActive]}
          onPress={toggleVote}
        >
          <Ionicons
            name="triangle"
            size={12}
            color={voted ? "#FFF" : colors.primary}
          />
          <Text style={[styles.voteText, voted && { color: "#FFF" }]}>
            {trip.votes}
          </Text>
        </Pressable>
        <Pressable
          style={[
            styles.generate,
            { flex: 1, height: 42 },
            (adopted || adoptTrip.isPending) && { opacity: 0.7 },
          ]}
          disabled={adopted || adoptTrip.isPending}
          onPress={adopt}
        >
          <Text style={[styles.generateText, { fontSize: 14 }]}>
            {adopted ? "Added to your trips ✓" : "Make it my trip"}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

function TemplateCard({
  template,
  focusRequest,
  onTune,
}: {
  template: TripTemplate;
  focusRequest?: { slug: string };
  onTune: (region: string, days: number) => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(!!focusRequest);
  useEffect(() => {
    if (focusRequest) setOpen(true);
  }, [focusRequest]);
  const {
    data: places,
    isPending,
    isError,
    refetch,
  } = useTemplatePlaces(template.placeSlugs);
  const createTrip = useCreateTrip();
  const requireSignIn = useRequireSignIn();
  const [adopted, setAdopted] = useState(false);
  const copying = useRef(false);
  const cover = editorialTripCovers[template.slug];
  const booking = template.booking;
  const firstPin = tripPins.get(template.placeSlugs[0] ?? "");
  const complete = places?.length === template.placeSlugs.length;
  const perDay = Math.max(1, Math.ceil(template.placeSlugs.length / template.days));

  const adopt = async () => {
    if (copying.current || !complete || !places?.length) return;
    if (!requireSignIn("Sign in to save this trip as your own.")) return;
    copying.current = true;
    const days = Array.from({ length: template.days }, (_x, i) => ({
      day: i + 1,
      note: "",
      places: places.slice(i * perDay, (i + 1) * perDay),
    }));
    try {
      const id = await createTrip.mutateAsync({
        title: template.title,
        itinerary: { summary: template.description, days },
      });
      setAdopted(true);
      router.push({ pathname: "/trip/[id]", params: { id } });
    } catch {
      Alert.alert("Couldn't save", "Please try again.");
    } finally {
      copying.current = false;
    }
  };

  return (
    <View style={styles.idea}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${template.title}, ${template.days} days, ${template.placeSlugs.length} rounds`}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
      >
        {cover ? (
          <EditorialTripPhoto cover={cover} style={styles.ideaImage} />
        ) : (
          <TripPhoto slug={template.placeSlugs[0]!} height={128} cover />
        )}
        <View style={styles.ideaTitle}>
          <View style={styles.rowText}>
            <Text style={styles.rowTitle}>{template.title}</Text>
            <Text style={styles.meta}>{template.days} days · {template.placeSlugs.length} rounds</Text>
          </View>
          <Ionicons
            name={open ? "chevron-up" : "chevron-forward"}
            size={18}
            color={tripColors.secondary}
          />
        </View>
        {open && <Text style={styles.meta}>{template.description}</Text>}
      </Pressable>
      {open && (
        <>
          <View
            style={{
              flexDirection: "row",
              gap: spacing.sm,
              marginTop: spacing.sm,
            }}
          >
            <Pressable
              accessibilityRole="button"
              style={[
                styles.generate,
                { flex: 1, height: 44 },
                (adopted || createTrip.isPending) && { opacity: 0.7 },
              ]}
              disabled={adopted || createTrip.isPending || !complete}
              onPress={adopt}
            >
              <Text style={[styles.generateText, { fontSize: 14 }]}>
                {adopted ? "Added to your trips ✓" : "Make it my trip"}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              style={styles.cancelButton}
              onPress={() =>
                onTune(
                  [firstPin?.city, firstPin?.region].filter(Boolean).join(", "),
                  template.days,
                )
              }
            >
              <Text style={[styles.tripActionText, { fontSize: 14 }]}>
                Use destination
              </Text>
            </Pressable>
          </View>
          {isPending ? (
            <Text style={styles.meta}>Loading courses…</Text>
          ) : isError ? (
            <Pressable
              accessibilityRole="button"
              style={styles.libraryRow}
              onPress={() => refetch()}
            >
              <Text style={styles.meta}>Couldn’t load courses. Try again.</Text>
            </Pressable>
          ) : (
            !complete && (
              <Text style={styles.meta}>
                Some courses couldn’t be loaded. The full itinerary is required to copy this trip.
              </Text>
            )
          )}
          {booking && (
            <Pressable
              accessibilityRole="link"
              style={styles.bookingSource}
              onPress={() => Linking.openURL(booking.url).catch(() => {})}
            >
              <Text style={styles.tripActionText}>{booking.label}</Text>
              <Ionicons name="open-outline" size={14} color={tripColors.accent} />
            </Pressable>
          )}
          {template.placeSlugs.map((slug, index) => {
            const p = places?.find((place) => place.slug === slug) ?? tripPins.get(slug);
            if (!p) return null;
            return (
              <Pressable
                key={slug}
                accessibilityRole="button"
                style={styles.placeRow}
                onPress={() => router.push(`/place/${slug}`)}
              >
                <CourseThumbnail slug={slug} />
                <View style={{ flex: 1 }}>
                  <Text style={[type.body, { fontWeight: "600" }]}>
                    {p.name}
                  </Text>
                  <Text style={type.caption}>
                    {`Day ${Math.floor(index / perDay) + 1} · ${[p.city, p.region].filter(Boolean).join(", ")}`}
                  </Text>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={14}
                  color={colors.textSecondary}
                />
              </Pressable>
            );
          })}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  shortlistEntry: { minHeight: 52, paddingVertical: 8, marginHorizontal: spacing.page, marginTop: 8, flexDirection: "row", alignItems: "center", gap: 10 },
  shortlistText: { flex: 1, fontSize: 16, fontWeight: "600", color: tripColors.text },
  page: { flex: 1, backgroundColor: editorCharcoal },
  container: { flex: 1, backgroundColor: tripColors.background },
  content: { paddingHorizontal: spacing.page, gap: spacing.md },
  hero: { marginHorizontal: -spacing.page },
  heroPhoto: { width: "100%", height: "100%" },
  featuredTrip: { marginTop: "auto", paddingHorizontal: spacing.page, paddingTop: 22, paddingBottom: 19, gap: 3 },
  featuredTitle: { ...type.editorialTitle, color: "#FFFFFF" },
  featuredMeta: { color: "#F0F2F1", fontSize: 15, fontWeight: "500" },
  pressed: { transform: [{ scale: 0.98 }] },
  more: {
    width: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  section: { gap: spacing.xs },
  sectionTitle: {
    color: tripColors.text,
    fontWeight: "700",
    fontSize: 21,
    letterSpacing: -0.45,
  },
  savedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: tripColors.divider,
  },
  thumbnail: {
    width: 108,
    height: 60,
    borderRadius: 10,
    backgroundColor: "#E8EAED",
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  },
  rowText: { flex: 1 },
  rowTitle: { color: tripColors.text, fontSize: 17, fontWeight: "600" },
  meta: { color: tripColors.secondary, fontSize: 14, marginTop: 3 },
  libraryRow: {
    minHeight: 48,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: tripColors.divider,
  },
  primary: {
    minHeight: 50,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    borderRadius: 15,
    marginHorizontal: spacing.page,
    padding: spacing.sm,
  },
  idea: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: tripColors.divider,
    paddingBottom: spacing.xs,
  },
  ideaTitle: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  ideaImage: { width: "100%", height: 128, borderRadius: radii.card },
  bookingSource: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: spacing.xs, minHeight: 44 },
  generate: {
    height: 50,
    borderRadius: radii.card,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primary,
  },
  generateText: { color: "#FFF", fontSize: 16, fontWeight: "700" },
  templateCard: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: tripColors.divider,
    paddingVertical: spacing.md,
  },
  placeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#E7E7E3",
  },
  editorPickPill: {
    backgroundColor: colors.accentFill,
    borderRadius: radii.chip,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  editorPickText: {
    fontSize: 10,
    fontWeight: "800",
    color: colors.primary,
    letterSpacing: 0.5,
  },
  voteButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: 1.5,
    borderColor: colors.primary,
    borderRadius: radii.control,
    paddingHorizontal: spacing.sm,
    height: 42,
    backgroundColor: colors.surface,
  },
  voteButtonActive: { backgroundColor: colors.primary },
  voteText: { fontSize: 14, fontWeight: "700", color: colors.primary },
  tripActions: {
    flexDirection: "row",
    gap: spacing.lg,
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#E7E7E3",
  },
  tripAction: { flexDirection: "row", alignItems: "center", gap: 4 },
  tripActionText: { fontSize: 13, fontWeight: "700", color: colors.primary },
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
