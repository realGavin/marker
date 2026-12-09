import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Typography";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { BUTTON_H, colors, radii, spacing, type } from "./theme";

/**
 * Full-screen "not found" / "couldn't load" state with a way forward, so no
 * screen ever dead-ends: an optional retry, then Back (or Explore when the
 * screen was opened from a link with nothing behind it).
 */
export function StatusScreen({
  icon = "alert-circle-outline",
  title,
  body,
  onRetry,
}: {
  icon?: string;
  title: string;
  body?: string;
  onRetry?: () => void;
}) {
  const router = useRouter();
  return (
    <View style={styles.wrap}>
      <Ionicons name={icon as never} size={34} color={colors.textSecondary} />
      <Text style={[type.heading, styles.center, { marginTop: spacing.sm }]}>{title}</Text>
      {body ? <Text style={[type.caption, styles.center, { marginTop: spacing.xs }]}>{body}</Text> : null}
      {onRetry && (
        <Pressable style={styles.primary} onPress={onRetry}>
          <Text style={styles.primaryText}>Try again</Text>
        </Pressable>
      )}
      <Pressable
        style={{ marginTop: spacing.md }}
        hitSlop={8}
        onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}
      >
        <Text style={styles.link}>{router.canGoBack() ? "Go back" : "Explore courses"}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: spacing.lg, backgroundColor: colors.background },
  center: { textAlign: "center" },
  primary: {
    marginTop: spacing.lg,
    alignSelf: "stretch",
    height: BUTTON_H,
    borderRadius: radii.control,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryText: { color: "#FFF", fontSize: 16, fontWeight: "700" },
  link: { color: colors.primary, fontSize: 15, fontWeight: "600" },
});
