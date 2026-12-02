/**
 * In-app banner for the tee-photo prompt (see lib/tee-photo-prompt.ts):
 * either the one-time opt-in ask, or "On the 7th tee at X?" when the golfer
 * is standing near a tee box. Never shows a distance.
 */
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { colors, radii, spacing, type } from "./theme";
import { setTeePhotoPromptOptIn, useTeePhotoPrompt } from "../lib/tee-photo-prompt";
import { useMyLogs } from "../lib/data";
import { useAuth } from "../providers/auth";

const TAB_BAR_H = 49;

const ordinal = (n: number) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
};

export function TeePhotoBanner() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { data: logs } = useMyLogs();
  // holes_near is for signed-in golfers only, and a guest has no photos to add.
  const { session } = useAuth();
  const { optIn, prompt, dismiss } = useTeePhotoPrompt(!!session);
  const bottom = insets.bottom + TAB_BAR_H + spacing.sm;

  // Ask once, and only once the golfer has logged at least one course — an
  // engaged golfer, not someone on their first minute in the app.
  if (optIn === "unasked" && (logs?.length ?? 0) > 0) {
    return (
      <View style={[styles.banner, { bottom }]}>
        <Ionicons name="camera-outline" size={20} color={colors.accentFill} />
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Tee photo nudges?</Text>
          <Text style={styles.body}>
            While the app is open, Marker can notice when you're on a tee and offer to add a photo of the hole. Uses
            your location only while the app is open; never shows distances. You can change this in Profile (top right).
          </Text>
          <View style={styles.actions}>
            <Pressable style={styles.secondary} onPress={() => setTeePhotoPromptOptIn(false)}>
              <Text style={styles.secondaryText}>No thanks</Text>
            </Pressable>
            <Pressable style={styles.primary} onPress={() => setTeePhotoPromptOptIn(true)}>
              <Text style={styles.primaryText}>Turn on</Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  }

  if (!prompt) return null;
  return (
    <View style={[styles.banner, { bottom }]}>
      <Ionicons name="camera-outline" size={20} color={colors.accentFill} />
      <Pressable
        style={{ flex: 1 }}
        onPress={() => {
          dismiss();
          router.push(`/tee-photo?slug=${encodeURIComponent(prompt.slug)}&hole=${prompt.number}`);
        }}
      >
        <Text style={styles.title}>
          On the {ordinal(prompt.number)} tee at {prompt.placeName}?
        </Text>
        <Text style={styles.body}>Add a tee photo — approved photos earn 25 points.</Text>
      </Pressable>
      <Pressable onPress={dismiss} hitSlop={10}>
        <Ionicons name="close" size={18} color="#BDBDB8" />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    position: "absolute",
    left: spacing.md,
    right: spacing.md,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    backgroundColor: colors.primary,
    borderRadius: radii.card,
    padding: spacing.md,
  },
  title: { color: "#FFF", fontSize: 14, fontWeight: "600" },
  body: { ...type.caption, color: "#CFCFCA", marginTop: 2 },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: spacing.sm, marginTop: spacing.sm },
  secondary: { paddingHorizontal: spacing.sm, height: 32, justifyContent: "center" },
  secondaryText: { color: "#CFCFCA", fontSize: 13, fontWeight: "600" },
  primary: {
    paddingHorizontal: spacing.md,
    height: 32,
    borderRadius: radii.control,
    backgroundColor: colors.surface,
    justifyContent: "center",
  },
  primaryText: { color: colors.primary, fontSize: 13, fontWeight: "700" },
});
