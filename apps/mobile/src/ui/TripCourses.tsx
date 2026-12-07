import React, { useMemo, useRef, useState } from "react";
import {
  ActionSheetIOS,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text, TextInput } from "./Typography";
import {
  fetchPlaceBySlug,
  useUpdateTrip,
  useTripSettings,
  type TripPlan,
  type TripStop,
  type TripDay,
  type TripItinerary,
} from "../lib/data";
import { nearest as nearestPins, pins, searchPins } from "../lib/pins";
import { haversineKm } from "../lib/decide";
import { shorterItinerary } from "../lib/trip-edits";
import { isTripVisitorCourse } from "../lib/trip-search";
import { isTripCourseEligible } from "../../../../supabase/functions/_shared/trip-course-access";
import { tripPins } from "./TripMap";
import { TripPhoto } from "./TripPhoto";
import { spacing, tripColors, type } from "./theme";

import { useRouter, type Href } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { dayDate } from "../lib/dates";
import { MAX_DAY_STOPS } from "../lib/trip-edits";

type Choice = {
  label: string;
  action: () => void;
  destructive?: boolean;
  disabled?: boolean;
};
export function showTripMenu(title: string, choices: Choice[]) {
  const destructive = choices.findIndex((choice) => choice.destructive);
  ActionSheetIOS.showActionSheetWithOptions(
    {
      title,
      options: [...choices.map((c) => c.label), "Cancel"],
      cancelButtonIndex: choices.length,
      disabledButtonIndices: choices.flatMap((c, i) => (c.disabled ? [i] : [])),
      destructiveButtonIndex: destructive < 0 ? undefined : destructive,
    },
    (i) => choices[i]?.action(),
  );
}

export function compareOrder(
  plan: TripPlan,
  save: (itinerary: TripItinerary) => void,
) {
  const swap = shorterItinerary(
    plan.itinerary,
    plan.locked_courses ?? [],
    (a, b) => {
      const start = tripPins.get(a.slug),
        end = tripPins.get(b.slug);
      return start && end
        ? haversineKm(start.lat, start.lng, end.lat, end.lng)
        : NaN;
    },
  );
  if (!swap) {
    Alert.alert(
      "Keep the current order",
      "No single swap reduces the known straight-line distance by more than 1 km with these locks.",
    );
    return;
  }
  Alert.alert(
    "Compare itinerary order",
    `Swap ${swap.first.name} and ${swap.second.name}. Consecutive courses would be ${Math.round(swap.saving)} km closer in total, measured in straight lines. Driving times are unknown.`,
    [
      { text: "Keep current", style: "cancel" },
      {
        text: "Use alternative",
        onPress: () => save(swap.itinerary),
      },
    ],
  );
}

type Slot = { day: number; index: number; id: string; version: number };
export function TripCourses({
  plan,
  nearbyFrom,
  clearNearby,
}: {
  plan: TripPlan;
  nearbyFrom?: string;
  clearNearby: () => void;
}) {
  const router = useRouter();
  const update = useUpdateTrip();
  const settings = useTripSettings();
  const [sheet, setSheet] = useState<"add" | Slot | null>(null);
  const [query, setQuery] = useState("");
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const days = plan.itinerary.days;
  const locks = plan.locked_courses ?? [];
  const shortlist = plan.shortlisted ?? [];
  const scheduled = new Set(days.flatMap((day) => day.places.map((course) => course.slug)));
  const unscheduled = shortlist.filter((slug) => !scheduled.has(slug));
  const close = () => {
    setSheet(null);
    setQuery("");
    if (nearbyFrom) clearNearby();
  };
  const run = async (action: () => Promise<unknown>, dismiss = true) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      await action();
      if (dismiss) close();
    } catch (e) {
      Alert.alert("Couldn’t update trip", (e as Error).message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const saveDays = (next: TripDay[], extra?: string[]) =>
    update.mutateAsync({
      original: plan,
      patch: {
        ...(extra ? { shortlisted: extra } : {}),
        itinerary: {
          summary: "",
          days: next.map((d) => ({
            ...d,
            places: d.places.map(({ nextHopKm: _, ...p }) => p),
          })),
        },
      },
    });
  const dayLabel = (i: number) =>
    dayDate(plan.start_date, i + 1) ?? `Day ${i + 1}`;
  const chooseDay = (
    slug: string,
    action: (i: number) => void,
    exclude?: number,
  ) => {
    const choices = days.map((d, i) => ({
      label:
        dayLabel(i) +
        (d.places.some((p) => p.slug === slug)
          ? " · Already scheduled"
          : d.places.length >= MAX_DAY_STOPS
            ? " · Full"
            : ""),
      disabled:
        i === exclude ||
        d.places.some((p) => p.slug === slug) ||
        d.places.length >= MAX_DAY_STOPS,
      action: () => action(i),
    }));
    showTripMenu("Choose a day", choices);
  };
  const actions = (d: number, i: number) => {
    const stop = days[d]!.places[i]!;
    const locked = locks.includes(stop.id);
    const remove = () =>
      days.map((v, j) =>
        j === d ? { ...v, places: v.places.filter((_, k) => k !== i) } : v,
      );
    const options: Choice[] = [
      {
        label: "Move to another day",
        disabled: days.length < 2,
        action: () =>
          chooseDay(
            stop.slug,
            (to) =>
              run(() =>
                saveDays(
                  remove().map((v, j) =>
                    j === to ? { ...v, places: [...v.places, stop] } : v,
                  ),
                ),
              ),
            d,
          ),
      },
      {
        label: "Replace course",
        disabled: locked,
        action: () => {
          setQuery("");
          setSheet({ day: d, index: i, id: stop.id, version: plan.version });
        },
      },
    ];
    if (plan.locked_courses)
      options.unshift({
        label: locked ? "Unlock course" : "Lock course",
        action: () =>
          run(() =>
            settings.mutateAsync({
              plan,
              patch: {
                locked_courses: locked
                  ? locks.filter((id) => id !== stop.id)
                  : [...locks, stop.id],
              },
            }),
          ),
      });
    if (plan.shortlisted)
      options.push({
        label: "Move to courses to consider",
        disabled: locked,
        action: () =>
          run(() =>
            saveDays(remove(), [...new Set([...shortlist, stop.slug])]),
          ),
      });
    options.push({
      label: "Remove from itinerary",
      disabled: locked,
      destructive: true,
      action: () =>
        Alert.alert("Remove this round?", stop.name, [
          { text: "Cancel", style: "cancel" },
          {
            text: "Remove",
            style: "destructive",
            onPress: () => run(() => saveDays(remove())),
          },
        ]),
    });
    showTripMenu(stop.name, options);
  };
  const target = sheet && sheet !== "add" ? sheet : null;
  const replaced = target ? days[target.day]?.places[target.index] : undefined;
  const nearbyPin = nearbyFrom ? tripPins.get(nearbyFrom) : undefined;
  const nearbyCandidates = useMemo(
    () =>
      nearbyPin
        ? nearestPins(nearbyPin.lat, nearbyPin.lng, 16)
            .filter(
              (pin) =>
                pin.slug !== nearbyPin.slug &&
                isTripVisitorCourse(pin) &&
                haversineKm(nearbyPin.lat, nearbyPin.lng, pin.lat, pin.lng) <=
                  60,
            )
            .map((pin) => pin.slug)
        : [],
    [nearbyPin],
  );
  const anchor = replaced && tripPins.get(replaced.slug);
  const nearby = anchor
    ? pins
        .filter(
          (p) =>
            !scheduled.has(p.slug) &&
            isTripVisitorCourse(p) &&
            Math.abs(p.lat - anchor.lat) < 0.65 &&
            Math.abs(p.lng - anchor.lng) < 1,
        )
        .map((p) => ({
          p,
          km: haversineKm(anchor.lat, anchor.lng, p.lat, p.lng),
        }))
        .sort((a, b) => a.km - b.km)
    : [];
  const nearest = nearby[0];
  const different = nearby.find(
    ({ p }) =>
      p.slug !== nearest?.p.slug &&
      p.tags.some(
        (tag) =>
          ["wooded", "near-coast", "arid", "hilly", "short", "long"].includes(
            tag,
          ) && !anchor?.tags.includes(tag),
      ),
  );

  const select = (slug: string) => {
    if (
      target &&
      (target.version !== plan.version || replaced?.id !== target.id)
    ) {
      close();
      Alert.alert(
        "Trip changed",
        "Open the course actions again to choose a replacement.",
      );
      return;
    }
    const apply = (day: number) =>
      run(async () => {
        if (days[day]!.places.some((p) => p.slug === slug))
          throw new Error("This course is already scheduled on that day.");
        const course = await fetchPlaceBySlug(slug);
        return saveDays(
          days.map((d, j) =>
            day !== j
              ? d
              : {
                  ...d,
                  places: target
                    ? d.places.map((p, k) => (k === target.index ? course : p))
                    : [...d.places, course],
                },
          ),
          shortlist.includes(slug) ? shortlist.filter((saved) => saved !== slug) : undefined,
        );
      });
    if (target)
      Alert.alert(
        "Replace course?",
        `${replaced?.name} → ${tripPins.get(slug)?.name}`,
        [
          { text: "Cancel", style: "cancel" },
          { text: "Replace", onPress: () => apply(target.day) },
        ],
      );
    else chooseDay(slug, apply);
  };
  const results =
    query.trim().length >= 2
      ? searchPins(query.trim(), 20)
          .filter(isTripCourseEligible)
          .slice(0, 12)
          .map((p) => p.slug)
      : [];
  const suggestions =
    target && !query
      ? [nearest?.p.slug, different?.p.slug].filter((s): s is string => !!s)
      : [];
  const choices = [
    ...new Set(
      query.trim().length >= 2
        ? results
        : nearbyPin
          ? nearbyCandidates.filter((slug) => !scheduled.has(slug))
          : [...suggestions, ...shortlist],
    ),
  ];
  return (
    <View>
      {plan.shortlisted && !plan.completed && (
        <View style={styles.consider}>
          <View style={styles.considerHeader}>
            <Text accessibilityRole="header" style={styles.considerTitle}>Courses to consider</Text>
            <Pressable accessibilityRole="button" style={styles.find} onPress={() =>
              router.push(`/trip-course-recommendations?id=${encodeURIComponent(plan.id)}` as Href)
            }>
              <Text style={styles.findText}>Find courses</Text>
              <Ionicons name="chevron-forward" size={16} color={tripColors.text} />
            </Pressable>
          </View>
          {unscheduled.map((slug) => {
            const pin = tripPins.get(slug);
            const name = pin?.name ?? slug;
            return (
              <View key={slug} style={styles.considerRow}>
                <Pressable accessibilityRole="button" style={styles.considerCourse} onPress={() => router.push(`/place/${slug}`)}>
                  <View style={styles.thumbnail}><TripPhoto slug={slug} height={50} placeholder /></View>
                  <Text style={[styles.courseName, { flex: 1 }]}>{name}</Text>
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel={`Actions for ${name}`} disabled={busy}
                  style={styles.icon}
                  onPress={() => showTripMenu(name, [
                    { label: "Assign to a day", action: () => select(slug), disabled: !!pin && !isTripCourseEligible(pin) },
                    { label: "Remove from trip", destructive: true, action: () => void run(() => settings.mutateAsync({
                      plan, patch: { shortlisted: shortlist.filter((saved) => saved !== slug) },
                    }), false) },
                  ])}>
                  <Ionicons name="ellipsis-horizontal" size={20} color={tripColors.secondary} />
                </Pressable>
              </View>
            );
          })}
        </View>
      )}
      {days.map((day, d) => (
        <View key={day.day} style={styles.day}>
          <View style={styles.timeline} />
          <View style={styles.timelineDot} />
          <Text accessibilityRole="header" style={styles.dayHeading}>
            {dayLabel(d)}
          </Text>
          {!day.places.length && (
            <Text style={[type.caption, { paddingVertical: 8 }]}>
              No courses planned
            </Text>
          )}
          {day.places.map((p, i) => (
            <View key={p.id + ":" + i} style={styles.row}>
              <Pressable
                accessibilityRole="button"
                style={styles.course}
                onPress={() => router.push(`/place/${p.slug}`)}
              >
                <View style={styles.thumbnail}>
                  <TripPhoto slug={p.slug} height={50} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.courseName}>{p.name}</Text>
                  {!plan.completed && (
                    <Text style={styles.roundStatus}>
                      Tee time not recorded
                    </Text>
                  )}
                </View>
                {locks.includes(p.id) && (
                  <Ionicons
                    name="lock-closed-outline"
                    size={15}
                    accessibilityLabel="Locked"
                  />
                )}
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Actions for ${p.name} on day ${d + 1}`}
                disabled={busy}
                style={styles.icon}
                onPress={() => actions(d, i)}
              >
                <Ionicons
                  name="ellipsis-horizontal"
                  size={20}
                  color={tripColors.secondary}
                />
              </Pressable>
            </View>
          ))}
          {!!day.note && <Text style={type.caption}>{day.note}</Text>}
          {!!day.seasonNote && (
            <Text style={type.caption}>{day.seasonNote}</Text>
          )}
        </View>
      ))}
      <Pressable
        style={styles.link}
        accessibilityRole="button"
        accessibilityLabel="Add a round"
        onPress={() => setSheet("add")}
      >
        <Ionicons name="add" size={22} color={tripColors.text} />
        <Text style={styles.linkText}>Add a round</Text>
      </Pressable>
      <Modal
        visible={!!sheet || !!nearbyPin}
        presentationStyle="pageSheet"
        animationType="slide"
        allowSwipeDismissal
        onRequestClose={close}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: spacing.page, gap: spacing.sm }}
          style={{ backgroundColor: tripColors.surface }}
        >
          <View style={styles.row}>
            <Text style={[type.title, { flex: 1 }]}>
              {target
                ? "Replace course"
                : nearbyPin
                  ? "Nearby courses"
                  : "Add a course"}
            </Text>
            <Pressable
              style={styles.icon}
              accessibilityLabel="Close course picker"
              onPress={close}
            >
              <Ionicons name="close" size={22} />
            </Pressable>
          </View>
          <TextInput
            style={styles.search}
            placeholder="Search courses or cities"
            accessibilityLabel="Search courses"
            value={query}
            onChangeText={setQuery}
            placeholderTextColor={tripColors.secondary}
          />
          {!query && (
            <Text style={type.heading}>
              {target
                ? "Alternatives"
                : nearbyPin
                  ? `Near ${nearbyPin.name}`
                  : "Courses to consider"}
            </Text>
          )}
          {!choices.length && (
            <Text style={type.caption}>
              {query.trim().length >= 2
                ? "No matching courses."
                : nearbyPin
                  ? "No unscheduled courses found nearby. Search for another course."
                  : "Search for a course to add."}
            </Text>
          )}
          {choices.map((slug) => {
            const pin = tripPins.get(slug);
            const scheduledDays = days.flatMap((d, i) =>
              d.places.some((p) => p.slug === slug) ? [i] : [],
            );
            const reason =
              slug === nearest?.p.slug
                ? "Nearest other course"
                : slug === different?.p.slug
                  ? "Different course setting"
                  : null;
            return (
              <View key={slug} style={styles.row}>
                <Pressable
                  disabled={
                    busy ||
                    (pin != null && !isTripCourseEligible(pin)) ||
                    (!!target && scheduledDays.includes(target.day))
                  }
                  style={{ flex: 1, paddingVertical: 10 }}
                  onPress={() => select(slug)}
                >
                  <Text style={type.body}>{pin?.name ?? slug}</Text>
                  <Text style={type.caption}>
                    {scheduledDays.length
                      ? `Scheduled · ${scheduledDays.map(dayLabel).join(", ")}`
                      : (reason ??
                        [pin?.city, pin?.region].filter(Boolean).join(", "))}
                  </Text>
                </Pressable>
                {plan.shortlisted && (
                  <Pressable
                    style={styles.icon}
                    disabled={busy}
                    accessibilityLabel={`${shortlist.includes(slug) ? "Remove from trip" : "Save to trip"}: ${pin?.name ?? slug}`}
                    onPress={() =>
                      run(
                        () =>
                          settings.mutateAsync({
                            plan,
                            patch: {
                              shortlisted: shortlist.includes(slug)
                                ? shortlist.filter((s) => s !== slug)
                                : [...shortlist, slug],
                            },
                          }),
                        false,
                      )
                    }
                  >
                    <Ionicons
                      name={
                        shortlist.includes(slug)
                          ? "bookmark"
                          : "bookmark-outline"
                      }
                      size={20}
                      color={tripColors.accent}
                    />
                  </Pressable>
                )}
              </View>
            );
          })}
        </ScrollView>
      </Modal>
    </View>
  );
}
const styles = StyleSheet.create({
  consider: { marginBottom: spacing.sm },
  considerHeader: { minHeight: 47, gap: spacing.sm, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  considerTitle: { color: tripColors.text, flexShrink: 1, fontSize: 20, fontWeight: "700", letterSpacing: -0.35 },
  find: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 4 },
  findText: { color: "#76591F", fontSize: 14, fontWeight: "600" },
  considerRow: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: tripColors.divider, flexDirection: "row", alignItems: "center" },
  considerCourse: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: spacing.sm },
  day: { paddingLeft: 18, paddingTop: 12, position: "relative" },
  timeline: {
    position: "absolute",
    top: 23,
    bottom: -23,
    left: 4.5,
    width: StyleSheet.hairlineWidth,
    backgroundColor: tripColors.divider,
  },
  timelineDot: {
    position: "absolute",
    top: 18,
    left: 0,
    width: 10,
    height: 10,
    borderWidth: 1.5,
    borderRadius: 5,
    borderColor: tripColors.accent,
    backgroundColor: tripColors.background,
  },
  dayHeading: {
    fontSize: 17,
    fontWeight: "700",
    color: tripColors.text,
    marginBottom: 2,
  },
  thumbnail: { width: 88 },
  courseName: { fontSize: 15, fontWeight: "600", color: tripColors.text },
  roundStatus: { fontSize: 13, marginTop: 2, color: tripColors.secondary },
  row: {
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: tripColors.divider,
  },
  course: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 6,
  },
  icon: {
    minHeight: 44,
    minWidth: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  link: {
    minHeight: 50,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 6,
    backgroundColor: tripColors.background,
  },
  linkText: { color: tripColors.text, fontSize: 16, fontWeight: "600" },
  search: {
    minHeight: 46,
    backgroundColor: tripColors.background,
    borderRadius: 8,
    paddingHorizontal: 12,
    fontSize: 16,
    color: tripColors.text,
  },
});
