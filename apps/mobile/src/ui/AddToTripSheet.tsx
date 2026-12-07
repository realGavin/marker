import React, { useRef, useState } from "react";
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "./Typography";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as Haptics from "expo-haptics";
import { appendTripStop } from "../lib/trip-edits";
import { skin } from "../skin";
import { BUTTON_H, colors, radii, spacing, type } from "./theme";
import { useCreateTrip, useTripPlansWithShortlistAvailability, useTripSettings, useUpdateTrip, type TripPlan, type TripStop } from "../lib/data";

/**
 * Add a course to one of your trips, or start a new trip with it (V2,
 * decision 0005). A plain edit of the itinerary — no AI call, so it never uses
 * the monthly planner allowance. Discovery adds to an undated draft’s
 * shortlist when supported. The itinerary action remains available on older servers.
 */
export function AddToTripSheet({
  visible,
  place,
  onClose,
  unscheduled = false,
}: {
  visible: boolean;
  place: { id: string; slug: string; name: string; city: string | null; region: string | null };
  onClose: () => void;
  unscheduled?: boolean;
}) {
  const router = useRouter();
  const { data: tripList, isPending, isError, refetch } = useTripPlansWithShortlistAvailability();
  const updateTrip = useUpdateTrip();
  const createTrip = useCreateTrip();
  const settings = useTripSettings();
  const [busyId, setBusyId] = useState<string | null>(null);
  // Synchronous guard: two quick taps used to create two trips.
  const busyRef = useRef(false);
  // AI-planned trips have no title; Trips shows their region, so do the same.
  const tripName = (t: TripPlan) => t.title ?? t.request?.region ?? "Untitled trip";

  const stop: TripStop = { id: place.id, slug: place.slug, name: place.name, city: place.city, region: place.region };
  const addToShortlist = unscheduled && tripList?.shortlistsAvailable === true;
  const has = (t: TripPlan) => t.itinerary.days.some((d) => d.places.some((p) => p.slug === place.slug))
    || (addToShortlist && t.shortlisted?.includes(place.slug) === true);
  const showAddActions = !unscheduled || tripList !== undefined;
  const itineraryFallback = unscheduled && tripList?.shortlistsAvailable === false;
  const trips = tripList?.plans ?? [];
  const availableTrips = addToShortlist
    ? trips.filter((trip) => !trip.start_date && !trip.completed && trip.shortlisted !== undefined)
    : trips;

  const done = (title: string, tripId: string) => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    onClose();
    Alert.alert("Added to your trip", `${place.name} is on "${title}".`, [
      { text: "OK", style: "cancel" },
      { text: "Open trip", onPress: () => router.push({ pathname: "/trip/[id]", params: { id: tripId } }) },
    ]);
  };

  const addTo = async (t: TripPlan) => {
    if (has(t) || busyRef.current) return;
    busyRef.current = true;
    setBusyId(t.id);
    try {
      if (addToShortlist) {
        if (!t.shortlisted) throw new Error("This trip can’t store unscheduled courses.");
        if (t.shortlisted.length >= 100) throw new Error("This draft already has 100 courses to consider.");
        await settings.mutateAsync({ plan: t, patch: { shortlisted: [...t.shortlisted, place.slug] } });
        done(tripName(t), t.id);
        return;
      }
      const days = appendTripStop(t.itinerary.days, stop);
      if (!days) {
        Alert.alert("Last day is full", "Open the trip and choose an earlier day with room.");
        return;
      }
      await updateTrip.mutateAsync({ original: t, patch: { itinerary: { ...t.itinerary, days } } });
      done(tripName(t), t.id);
    } catch (e) {
      Alert.alert("Couldn't add course", (e as Error).message);
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  };

  const startNew = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyId("new");
    const title = `${place.name} trip`;
    try {
      const id = await createTrip.mutateAsync({
        title,
        itinerary: { summary: "", days: [{ day: 1, note: "", places: addToShortlist ? [] : [stop] }] },
        ...(addToShortlist && { shortlisted: [place.slug] }),
      });
      done(title, id);
    } catch (e) {
      Alert.alert("Couldn't create the trip", (e as Error).message);
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable accessible={false} style={styles.backdrop} onPress={onClose} />
      <View style={styles.sheet} accessibilityViewIsModal onAccessibilityEscape={onClose}>
        <View style={styles.grabber} />
        <Text accessibilityRole="header" style={type.heading}>{itineraryFallback ? "Add to itinerary" : "Add to trip"}</Text>
        <Text style={[type.caption, { marginBottom: spacing.md }]} numberOfLines={1}>
          {place.name}
        </Text>
        <ScrollView style={{ maxHeight: 340 }}>
          {isPending && <ActivityIndicator color={colors.primary} style={{ marginVertical: spacing.md }} />}
          {isError && <Pressable style={styles.row} onPress={() => refetch()}><Text style={type.body}>Couldn’t load trips. Try again</Text></Pressable>}
          {itineraryFallback && (
            <Text style={[type.body, { marginBottom: spacing.sm }]}>
              Trip shortlists are unavailable. Choose a trip to add this course to its last day, or start a new trip on Day 1.
            </Text>
          )}
          {availableTrips.map((t) => {
            const already = has(t);
            const stops = t.itinerary.days.reduce((n, d) => n + d.places.length, 0);
            return (
              <Pressable key={t.id} accessibilityRole="button" style={styles.row} onPress={() => addTo(t)} disabled={already || !!busyId}>
                <Ionicons name={already ? "checkmark-circle" : "trail-sign-outline"} size={20} color={colors.primary} />
                <View style={{ flex: 1 }}>
                  <Text style={type.body} numberOfLines={1}>
                    {tripName(t)}
                  </Text>
                  <Text style={type.caption}>
                    {already ? "Already on this trip" : addToShortlist ? "Trip draft" : `${t.itinerary.days.length} days · ${stops} ${skin.vocab.places}`}
                  </Text>
                </View>
                {busyId === t.id && <ActivityIndicator size="small" color={colors.primary} />}
              </Pressable>
            );
          })}
          {showAddActions && (
            <Pressable accessibilityRole="button" accessibilityLabel="New trip with this course" style={styles.row} onPress={startNew} disabled={!!busyId}>
              <Ionicons name="add" size={20} color={colors.accent} />
              <Text style={[type.body, { color: colors.accent, flex: 1 }]}>New trip with this course</Text>
              {busyId === "new" && <ActivityIndicator size="small" color={colors.primary} />}
            </Pressable>
          )}
        </ScrollView>
        {showAddActions && !itineraryFallback && (
          <Text style={[type.caption, { marginTop: spacing.sm }]}>
            {addToShortlist ? "The course goes into your shortlist until you pick a day." : "Adds it to the trip’s last day."}
          </Text>
        )}
        <Pressable accessibilityRole="button" style={styles.done} onPress={onClose}>
          <Text style={styles.doneText}>Done</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)" },
  sheet: {
    backgroundColor: colors.background,
    paddingHorizontal: spacing.page,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xl,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
  },
  grabber: {
    alignSelf: "center",
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.hairline,
    marginBottom: spacing.md,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.hairline,
  },
  done: {
    marginTop: spacing.md,
    height: BUTTON_H,
    borderRadius: radii.control,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primary,
  },
  doneText: { color: "#FFF", fontSize: 16, fontWeight: "700" },
});
