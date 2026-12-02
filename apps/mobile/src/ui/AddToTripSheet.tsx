import React, { useRef, useState } from "react";
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as Haptics from "expo-haptics";
import { skin } from "../skin";
import { BUTTON_H, colors, radii, spacing, type } from "./theme";
import { useCreateTrip, useTripPlans, useUpdateTrip, type TripPlan, type TripStop } from "../lib/data";

/**
 * Add a course to one of your trips, or start a new trip with it (V2,
 * decision 0005). A plain edit of the itinerary — no AI call, so it never uses
 * the monthly planner allowance. The course goes on the trip's last day; the
 * trip editor in Trips can move it. Callers gate on sign-in before opening.
 */
export function AddToTripSheet({
  visible,
  place,
  onClose,
}: {
  visible: boolean;
  place: { id: string; slug: string; name: string; city: string | null; region: string | null };
  onClose: () => void;
}) {
  const router = useRouter();
  const { data: trips, isPending } = useTripPlans();
  const updateTrip = useUpdateTrip();
  const createTrip = useCreateTrip();
  const [busyId, setBusyId] = useState<string | null>(null);
  // Synchronous guard: two quick taps used to create two trips.
  const busyRef = useRef(false);
  // AI-planned trips have no title; Trips shows their region, so do the same.
  const tripName = (t: TripPlan) => t.title ?? t.request?.region ?? "Untitled trip";

  const stop: TripStop = { id: place.id, slug: place.slug, name: place.name, city: place.city, region: place.region };
  const has = (t: TripPlan) => t.itinerary.days.some((d) => d.places.some((p) => p.slug === place.slug));

  const done = (title: string) => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    onClose();
    Alert.alert("Added to your trip", `${place.name} is on "${title}".`, [
      { text: "OK", style: "cancel" },
      { text: "View trips", onPress: () => router.navigate("/trips") },
    ]);
  };

  const addTo = async (t: TripPlan) => {
    if (has(t) || busyRef.current) return;
    busyRef.current = true;
    setBusyId(t.id);
    try {
      // Last day, unless it's full (the server keeps 8 stops a day): then a new day.
      const last = t.itinerary.days[t.itinerary.days.length - 1];
      const days = !last
        ? [{ day: 1, note: "", places: [stop] }]
        : last.places.length >= 8
          ? [...t.itinerary.days, { day: t.itinerary.days.length + 1, note: "", places: [stop] }]
          : t.itinerary.days.map((d, i, arr) => (i === arr.length - 1 ? { ...d, places: [...d.places, stop] } : d));
      await updateTrip.mutateAsync({ tripId: t.id, patch: { itinerary: { ...t.itinerary, days } } });
      done(tripName(t));
    } catch {
      Alert.alert("Couldn't add", "Please try again.");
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
      await createTrip.mutateAsync({ title, itinerary: { summary: "", days: [{ day: 1, note: "", places: [stop] }] } });
      done(title);
    } catch {
      Alert.alert("Couldn't create the trip", "Please try again.");
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={styles.sheet}>
        <View style={styles.grabber} />
        <Text style={type.heading}>Add to trip</Text>
        <Text style={[type.caption, { marginBottom: spacing.md }]} numberOfLines={1}>
          {place.name}
        </Text>
        <ScrollView style={{ maxHeight: 340 }}>
          {isPending && <ActivityIndicator color={colors.primary} style={{ marginVertical: spacing.md }} />}
          {(trips ?? []).map((t) => {
            const already = has(t);
            const stops = t.itinerary.days.reduce((n, d) => n + d.places.length, 0);
            return (
              <Pressable key={t.id} style={styles.row} onPress={() => addTo(t)} disabled={already || !!busyId}>
                <Ionicons name={already ? "checkmark-circle" : "trail-sign-outline"} size={20} color={colors.primary} />
                <View style={{ flex: 1 }}>
                  <Text style={type.body} numberOfLines={1}>
                    {tripName(t)}
                  </Text>
                  <Text style={type.caption}>
                    {already ? "Already on this trip" : `${t.itinerary.days.length} days · ${stops} ${skin.vocab.places}`}
                  </Text>
                </View>
                {busyId === t.id && <ActivityIndicator size="small" color={colors.primary} />}
              </Pressable>
            );
          })}
          <Pressable style={styles.row} onPress={startNew} disabled={!!busyId}>
            <Ionicons name="add" size={20} color={colors.accent} />
            <Text style={[type.body, { color: colors.accent, flex: 1 }]}>New trip with this course</Text>
            {busyId === "new" && <ActivityIndicator size="small" color={colors.primary} />}
          </Pressable>
        </ScrollView>
        <Text style={[type.caption, { marginTop: spacing.sm }]}>
          Adds it to the trip's last day. No AI involved — it doesn't use your monthly plans.
        </Text>
        <Pressable style={styles.done} onPress={onClose}>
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
