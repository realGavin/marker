/**
 * Add a tee photo (architecture §4.3): camera → hole picker → submit for
 * review. Photos never appear until approved; approval earns points.
 * Reached from the holes screen, the course's tee-photo prompt banner, and
 * the course page via the holes screen.
 */
import { useHeaderHeight } from "expo-router/react-navigation";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../ui/Typography";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as Haptics from "expo-haptics";
import { colors, radii, spacing, type } from "../ui/theme";
import { SectionHeader, golfStyles } from "../ui/golf";
import { usePlace } from "../lib/data";
import { useCourseHoles } from "../lib/holes";
import {
  captureTeePhoto,
  photoErrorMessage,
  readHeading,
  useSubmitCoursePhoto,
  type CapturedPhoto,
} from "../lib/photos";

export default function TeePhotoScreen() {
  const headerHeight = useHeaderHeight();
  const { slug, hole: holeParam } = useLocalSearchParams<{ slug?: string; hole?: string }>();
  const router = useRouter();
  const { data: place, isPending } = usePlace(slug ?? "");
  const { data: holes } = useCourseHoles(place?.id);
  const submit = useSubmitCoursePhoto();

  const [holeNumber, setHoleNumber] = useState<number | null>(holeParam ? Number(holeParam) || null : null);
  const [photo, setPhoto] = useState<CapturedPhoto | null>(null);
  const [heading, setHeading] = useState<number | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [done, setDone] = useState(false);

  // If the param names a hole the course doesn't have, fall back to "general".
  useEffect(() => {
    if (holes && holeNumber != null && !holes.some((h) => h.number === holeNumber)) setHoleNumber(null);
  }, [holes, holeNumber]);

  const take = async () => {
    if (capturing) return;
    setCapturing(true);
    try {
      const p = await captureTeePhoto();
      if (p) {
        setPhoto(p);
        // Read right after the shot, while the phone is most likely still
        // pointed down the hole. Null when unavailable — that's fine.
        setHeading(await readHeading());
      }
    } catch (e) {
      Alert.alert("Camera", photoErrorMessage((e as Error).message));
    } finally {
      setCapturing(false);
    }
  };

  const send = async () => {
    if (!place || !photo) return;
    const holeId = holeNumber != null ? (holes?.find((h) => h.number === holeNumber)?.id ?? null) : null;
    try {
      await submit.mutateAsync({ placeId: place.id, holeId, photo, headingDeg: heading });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setDone(true);
    } catch (e) {
      Alert.alert("Couldn't send", photoErrorMessage((e as Error).message));
    }
  };

  if (!slug) {
    return (
      <View style={styles.center}>
        <Stack.Screen options={{ title: "Tee photo" }} />
        <Text style={type.body}>Open a course and tap "Add a tee photo".</Text>
      </View>
    );
  }
  if (isPending) {
    return (
      <View style={styles.center}>
        <Stack.Screen options={{ title: "Tee photo" }} />
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }
  if (!place) {
    return (
      <View style={styles.center}>
        <Stack.Screen options={{ title: "Tee photo" }} />
        <Text style={type.body}>Couldn't load this course.</Text>
      </View>
    );
  }

  if (done) {
    return (
      <View style={styles.center}>
        <Stack.Screen options={{ title: "Tee photo" }} />
        <Ionicons name="checkmark-circle-outline" size={44} color={colors.primary} />
        <Text style={[type.heading, { marginTop: spacing.sm }]}>Thanks — it's in review</Text>
        <Text style={[type.caption, { textAlign: "center", marginTop: spacing.xs }]}>
          We check every photo before it appears on {place.name}. You'll earn 25 points when it's approved.
        </Text>
        <Pressable style={[golfStyles.primaryButton, { alignSelf: "stretch", marginTop: spacing.lg }]} onPress={() => router.back()}>
          <Text style={golfStyles.primaryButtonText}>Done</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: "Tee photo", headerBackTitle: "Back" }} />
      <ScrollView contentInsetAdjustmentBehavior="never" style={styles.container} contentContainerStyle={{ padding: spacing.md, paddingTop: headerHeight + spacing.md, paddingBottom: spacing.xl * 2 }}>
        <Text style={type.title}>{place.name}</Text>
        <Text style={[type.caption, { marginTop: spacing.xs }]}>
          Stand on the tee and shoot straight down the hole, the way you'd see it before you swing. Photos are reviewed
          before they appear, and each approved tee photo earns 25 points.
        </Text>

        <View style={golfStyles.card}>
          <SectionHeader title="Which hole?" />
          <View style={golfStyles.chipRow}>
            <Pressable
              style={[golfStyles.chip, holeNumber == null && golfStyles.chipActive]}
              onPress={() => setHoleNumber(null)}
            >
              <Text style={[type.label, { color: holeNumber == null ? "#FFF" : colors.textPrimary }]}>General</Text>
            </Pressable>
            {(holes ?? []).map((h) => {
              const on = holeNumber === h.number;
              return (
                <Pressable
                  key={h.id}
                  style={[golfStyles.chip, styles.holeChip, on && golfStyles.chipActive]}
                  onPress={() => setHoleNumber(h.number)}
                >
                  <Text style={[type.label, { color: on ? "#FFF" : colors.textPrimary }]}>{h.number}</Text>
                </Pressable>
              );
            })}
          </View>
          {(holes ?? []).length === 0 && (
            <Text style={[type.caption, { marginTop: spacing.xs }]}>
              This course's holes aren't mapped yet, so the photo will be filed as a general course photo.
            </Text>
          )}
        </View>

        <View style={golfStyles.card}>
          {photo ? (
            <>
              <Image source={{ uri: photo.uri }} style={styles.preview} contentFit="cover" />
              <Pressable style={[golfStyles.outlineButton, { marginTop: spacing.sm }]} onPress={take} disabled={capturing}>
                <Ionicons name="camera-reverse-outline" size={18} color={colors.primary} />
                <Text style={golfStyles.outlineButtonText}>Retake</Text>
              </Pressable>
            </>
          ) : (
            <Pressable style={styles.cameraBox} onPress={take} disabled={capturing}>
              {capturing ? (
                <ActivityIndicator color={colors.primary} />
              ) : (
                <>
                  <Ionicons name="camera-outline" size={34} color={colors.primary} />
                  <Text style={[type.heading, { marginTop: spacing.xs }]}>Take photo</Text>
                </>
              )}
            </Pressable>
          )}
          <Text style={golfStyles.footnote}>
            Please keep other golfers' faces out of the shot. Photos are stored privately until approved.
          </Text>
        </View>

        <Pressable
          style={[golfStyles.primaryButton, { marginTop: spacing.lg }, (!photo || submit.isPending) && { opacity: 0.5 }]}
          disabled={!photo || submit.isPending}
          onPress={send}
        >
          <Text style={golfStyles.primaryButtonText}>{submit.isPending ? "Sending…" : "Send for review"}</Text>
        </Pressable>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: spacing.lg,
    backgroundColor: colors.background,
  },
  holeChip: { minWidth: 40, alignItems: "center" },
  cameraBox: {
    height: 200,
    borderRadius: radii.card,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: colors.hairline,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.background,
  },
  preview: { width: "100%", aspectRatio: 4 / 3, borderRadius: radii.card, backgroundColor: "#E4E9E2" },
});
